// Storage rows also contain ownership and sync state. Only the fields in these
// wire contracts may cross the public or authenticated account boundary.
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const string = value => typeof value === 'string' ? value : undefined;
// Some older publishers encoded counts and epoch keys as numeric strings.
function number(value) {
  if (typeof value === 'string' && value.trim()) value = Number(value);
  return Number.isFinite(value) ? value : undefined;
}
const boolean = value => typeof value === 'boolean' ? value : undefined;
const timestamp = value => number(value) ?? string(value);

function fields(names, read) {
  return Object.fromEntries(names.split(' ').map(name => [name, read]));
}

function record(shape) {
  const fields = Object.entries(shape);
  return value => {
    if (!isRecord(value)) return undefined;
    const out = {};
    for (const [key, read] of fields) {
      if (!Object.hasOwn(value, key)) continue;
      const projected = value[key] === null ? null : read(value[key]);
      if (projected !== undefined) out[key] = projected;
    }
    return out;
  };
}

const list = read => value => Array.isArray(value)
  ? value.map(read).filter(item => item !== undefined) : undefined;
const daily = record({ day: number, date: string, dayLabel: string, tokens: number, cost: number });
const usage = fields('tokensToday tokens7d tokensAll costToday cost7d costAll inputTokens outputTokens requests', number);
const breakdown = record({
  activeDays: number, totalSessions: number,
  models: list(record({ model: string, provider: string, ...usage, sharePercent: number, cacheReadAll: number, free: boolean })),
  tools: list(record({ tool: string, ...usage })),
  projects: list(record({ project: string, ...fields('tokens cost sessions inputTokens outputTokens', number) })),
  history: list(daily), daily: list(daily),
  hourly: list(row => Array.isArray(row) ? row.map(value => number(value) ?? null) : undefined),
  hourlyHistory: list(record({ hour: number, tokens: number, cost: number })),
  modelHistory: list(record({ model: string, provider: string, points: list(daily) })),
  sessions: list(record({ title: string, provider: string, model: string, ...fields('tokens cost requests at', number) })),
});

function providerTotals(value) {
  if (!isRecord(value)) return undefined;
  return Object.fromEntries(Object.entries(value).filter(([, count]) => Number.isFinite(count)));
}

export const publicEntry = record({
  ...fields('id handle displayName team teamId topModel hardware avatarUrl avatarStyle league seasonId', string),
  ...fields('tokensToday tokens7d tokensAll costToday cost7d costAll streakDays mmr division efficiency inputTokensToday outputTokensToday inputTokens7d outputTokens7d inputTokensAll outputTokensAll requestsToday requests7d requestsAll seasonTokens', number),
  isLocal: boolean, claimed: boolean, claimedAt: timestamp, collectedAt: timestamp, updatedAt: timestamp,
  teams: list(record({ id: string, name: string })),
  achievements: list(record({ ...fields('id title detail icon', string), unlockedAt: timestamp })),
  snapshots: list(record({ ...fields('day tokensAll tokens7d costAll mmr rank', number), league: string, providers: providerTotals })),
  breakdown,
});

const shareOptions = record(fields('fullTokenCounts providerBreakdown anonymizeNames hideCost includeLeagueRank allowDownload', boolean));
export const recipientShare = record({
  ...fields('id handle scope', string), ...fields('createdAt expiresAt', number), options: shareOptions,
});

const recipient = record(fields('id handle name email avatarUrl', string));
const recipients = list(value => string(value) ?? recipient(value));

export const ownerShare = record({
  ...fields('id handle scope', string), ...fields('createdAt expiresAt revokedAt', number),
  publicLink: boolean, revoked: boolean, options: shareOptions, audience: recipients, groups: recipients,
});
export const ownerGroups = list(record({ id: string, name: string, members: recipients }));
export const ownerActivity = list(record({ at: number, ...fields('action handle shareId scope', string), audience: recipients }));
