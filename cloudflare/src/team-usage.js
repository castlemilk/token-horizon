import { entryTeams } from './team-invites.js';
import { hasCustomShare, usageShare } from './team-allocation.js';

export function publishedCount(value) {
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

export function teamLifetimeCoverage(stats) {
  const profiles = stats.publishedProfiles ?? stats.members;
  if (publishedCount(stats.tokens) === null || (profiles > 0 && stats.allTimeProfiles === 0)) return 'unreported';
  return stats.completeAllTimeProfiles != null && stats.completeAllTimeProfiles < profiles ? 'partial' : 'complete';
}

export function allocatedCount(entry, team, field) {
  let count = publishedCount(entry[field]);
  if (entry.reportedWindows?.[field] === false || count === null) {
    if (field !== 'tokensAll') return null;
    // A model-only publication provides a measured lower bound for lifetime
    // usage. A daily or weekly count cannot stand in for that lifetime value.
    count = null;
    const models = Array.isArray(entry.breakdown?.models) ? entry.breakdown.models : [];
    for (const model of models) {
      const value = publishedCount(model?.tokensAll);
      if (value !== null && typeof model.model === 'string' && model.model.trim()) count = (count ?? 0) + value;
    }
    if (!Number.isSafeInteger(count)) return null;
  }
  const share = usageShare(team);
  const lifetime = entry.reportedWindows?.tokensAll === false ? null : publishedCount(entry.tokensAll);
  if (field !== 'tokensAll' && lifetime !== null && count <= lifetime) {
    return share.tokens(lifetime) - share.tokens(lifetime - count);
  }
  return share.tokens(count);
}

function compareKeys(a, b) { return a < b ? -1 : a > b ? 1 : 0; }
function orderedModels(entry, normalizeProvider) {
  const map = new Map();
  for (const row of Array.isArray(entry.breakdown?.models) ? entry.breakdown.models : []) {
    const tokens = publishedCount(row?.tokensAll);
    if (!tokens || typeof row.model !== 'string' || !row.model.trim()) continue;
    const provider = normalizeProvider(row.provider), model = row.model.trim();
    const key = JSON.stringify([provider, model]);
    const item = map.get(key) || { key, provider, model, tokens: 0 };
    item.tokens += tokens;
    map.set(key, item);
  }
  const rows = [...map.values()].sort((a, b) => compareKeys(a.key, b.key));
  const sum = rows.reduce((n, row) => n + row.tokens, 0);
  // Conflicting model counts cannot identify which portion overlaps.
  return sum <= (allocatedCount(entry, null, 'tokensAll') ?? 0) ? rows : [];
}

function dailyCounts(entry, lastDay) {
  const firstDay = lastDay - 118;
  const result = new Map();
  for (const point of Array.isArray(entry.breakdown?.daily) ? entry.breakdown.daily : []) {
    const stamp = publishedCount(point?.day), count = publishedCount(point?.tokens);
    if (stamp === null || count === null) continue;
    const day = Math.floor(stamp / 86400);
    if (day >= firstDay && day <= lastDay) result.set(day, count);
  }
  const ordered = [...result].sort(([a], [b]) => a - b);
  const covered = ordered.reduce((sum, [, count]) => sum + count, 0);
  const lifetime = entry.reportedWindows?.tokensAll === false ? null : publishedCount(entry.tokensAll);
  let offset = Math.max(0, (lifetime ?? 0) - covered);
  // Continue the rounding sequence between dates. Repeated one-token days
  // then distribute across members' teams even when individual dates tie.
  return ordered.map(([day, count]) => {
    const start = offset;
    offset += count;
    return { day, start, end: offset };
  });
}

export function allocatedDailyTokens(entry, team, lastDay) {
  const { tokens } = usageShare(team);
  return new Map(dailyCounts(entry, lastDay).map(({ day, start, end }) =>
    [day * 86400, tokens(end) - tokens(start)]));
}

function newTotals() {
  return { tokens: 0, tokensToday: 0, tokens7d: 0, recentWindowProfiles: { today: 0, week: 0 },
    members: 0, allTimeProfiles: 0, completeAllTimeProfiles: 0, cost: 0, providers: Object.create(null), daily: new Map() };
}

function contribution(entry, team, models, daily) {
  const share = usageShare(team);
  const measured = allocatedCount(entry, team, 'tokensAll');
  const total = measured ?? 0;
  let offset = 0;
  const parts = models.map(row => {
    const before = share.tokens(offset);
    offset += row.tokens;
    return { ...row, tokens: share.tokens(offset) - before };
  }).filter(row => row.tokens > 0);
  const amount = Number(entry.costAll);
  return { total, hasAllTime: measured !== null,
    completeAllTime: entry.reportedWindows?.tokensAll !== false && publishedCount(entry.tokensAll) !== null, today: allocatedCount(entry, team, 'tokensToday'), week: allocatedCount(entry, team, 'tokens7d'),
    cost: Number.isFinite(amount) && amount > 0 ? amount * (share.percent / 100) : 0, models: parts,
    unattributed: total - share.tokens(offset),
    daily: daily.map(({ day, start, end }) => [day, share.tokens(end) - share.tokens(start)]) };
}

function addTotals(row, part, countProfile = true) {
  row.tokens += part.total;
  row.tokensToday += part.today ?? 0;
  row.tokens7d += part.week ?? 0;
  row.cost += part.cost;
  if (countProfile) {
    row.members++;
    if (part.hasAllTime) row.allTimeProfiles++;
    if (part.completeAllTime) row.completeAllTimeProfiles++;
    if (part.today !== null) row.recentWindowProfiles.today++;
    if (part.week !== null) row.recentWindowProfiles.week++;
  }
  for (const [day, tokens] of part.daily) row.daily.set(day, (row.daily.get(day) || 0) + tokens);
  for (const model of part.models) row.providers[model.provider] = (row.providers[model.provider] || 0) + model.tokens;
}

function modelList(rows) {
  const sorted = [...rows].sort((a, b) => b.tokens - a.tokens || compareKeys(a.key, b.key));
  return { models: sorted.slice(0, 12).map(({ model, provider, tokens }) => ({ model, provider, tokens })),
    otherModelTokens: sorted.slice(12).reduce((sum, row) => sum + row.tokens, 0) };
}

const dailyList = daily => [...daily].sort(([a], [b]) => a - b).map(([day, tokens]) => ({ day: day * 86400, tokens }));

export function teamReport(entries, { normalizeProvider, formatTokens, formatCurrency, detailId, profilePage = 0 }) {
  const teams = new Map(), unique = newTotals(), lastDay = Math.floor(Date.now() / 86400000);
  for (const entry of entries) {
    const memberships = entryTeams(entry);
    if (detailId && !memberships.some(team => team.id === detailId)) continue;
    const models = orderedModels(entry, normalizeProvider), daily = dailyCounts(entry, lastDay);
    for (const [index, team] of (memberships.length ? memberships : [null]).entries()) {
      if (detailId && team?.id !== detailId) continue;
      const name = team?.name || (entry.team || '').trim() || 'Unassigned';
      const key = team ? 'id:' + team.id : 'label:' + name;
      if (!teams.has(key)) teams.set(key, { ...newTotals(), team: name, ...(team && { teamId: team.id }),
        users: [], modelCounts: new Map(), unattributedTokens: 0 });
      const row = teams.get(key), part = contribution(entry, team, models, daily);
      addTotals(row, part);
      if (!detailId && (team || name !== 'Unassigned') && (index === 0 || hasCustomShare(team))) {
        // A mirrored profile contributes once here. Custom portions are disjoint.
        addTotals(unique, part, index === 0);
      }
      const user = { handle: entry.handle, tokensAll: part.total, ...(!part.hasAllTime && { allTimeReported: false }), ...(!part.completeAllTime && part.hasAllTime && { partialAllTime: true }), avatarUrl: entry.avatarUrl || '', avatarStyle: entry.avatarStyle || '' };
      if (detailId) {
        Object.assign(user, { daily: part.daily, models: part.models, unattributedTokens: part.unattributed });
        row.unattributedTokens += part.unattributed;
        for (const model of part.models) {
          const previous = row.modelCounts.get(model.key);
          if (previous) previous.tokens += model.tokens;
          else row.modelCounts.set(model.key, { ...model });
        }
      }
      row.users.push(user);
    }
  }
  const rows = [...teams.values()].sort((a, b) => b.tokens - a.tokens).map(({ modelCounts, unattributedTokens, users, ...row }) => {
    users.sort((a, b) => b.tokensAll - a.tokensAll || compareKeys(a.handle, b.handle));
    const page = Math.min(profilePage, Math.max(0, Math.ceil(users.length / 50) - 1));
    return { ...row, daily: dailyList(row.daily), tokensFormatted: teamLifetimeCoverage(row) === 'unreported' ? '—' : formatTokens(row.tokens), costFormatted: formatCurrency(row.cost),
      users: detailId ? users.slice(page * 50, (page + 1) * 50).map(({ daily, models, ...user }) => ({ ...user, daily: dailyList(daily), ...modelList(models) })) : users.slice(0, 6),
      ...(detailId && { ...modelList(modelCounts.values()), unattributedTokens, profilePage: page, profilePageSize: 50 }) };
  });
  return { rows, unique: { ...unique, daily: dailyList(unique.daily) } };
}

// Model histories have already been reconciled to the published daily total.
// Slice adjacent model intervals on each date so provider history uses the same
// whole-token rounding as the team's daily total.
export function teamHistoryEntry(entry, teamId) {
  const membership = entryTeams(entry).find(team => team.id === teamId);
  const share = usageShare(membership);
  if (share.percent === 100) return entry;
  const today = Math.floor(Date.now() / 86400000);
  const offsets = new Map(dailyCounts(entry, today).map(bucket => [bucket.day * 86400, bucket.start]));
  const models = [...(entry.breakdown?.modelHistory || [])].sort((a, b) =>
    compareKeys(JSON.stringify([a.provider, a.model]), JSON.stringify([b.provider, b.model])));
  const modelHistory = models.map(model => ({ ...model, points: model.points.map(point => {
    const offset = offsets.get(point.day) || 0, next = offset + (publishedCount(point.tokens) ?? 0);
    offsets.set(point.day, next);
    return { day: point.day, tokens: share.tokens(next) - share.tokens(offset) };
  }) }));
  return { breakdown: { modelHistory } };
}
