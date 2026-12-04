// Only the account membership read can attach a policy. Symbols stay outside
// published JSON, including profile responses and native sync payloads.
const shareKey = Symbol('team usage share');
const full = { percent: 100, tokens: count => count };
export const usageShare = team => team?.[shareKey] ?? full;
export const hasCustomShare = team => Boolean(team?.[shareKey]);

export function copyUsageShare(source, target) {
  if (hasCustomShare(source)) target[shareKey] = source[shareKey];
}

export function accountAllocation(record, ids) {
  if (record?.allocation?.mode !== 'split') return { mode: 'all' };
  const saved = record.allocation.percentages || {};
  return { mode: 'split', percentages: Object.fromEntries(ids.map(id => [id, saved[id] ?? 0])) };
}

export function teamUsageMemberships(teams, allocation) {
  const memberships = teams.map(({ id, name }) => ({ id, name }));
  if (allocation.mode !== 'split') return memberships;

  // A repeating 100-token weighted schedule makes every prefix monotonic.
  // Taking differences at consecutive model boundaries conserves both the
  // team total and each model's total, including single-token publications.
  const weights = Object.entries(allocation.percentages).filter(([, n]) => n > 0)
    .sort(([a], [b]) => a < b ? -1 : 1);
  const remainder = 100 - weights.reduce((sum, [, percent]) => sum + percent, 0);
  if (remainder > 0) weights.push(['', remainder]);
  const slots = weights.map(([id, percent]) => ({ id, percent, balance: 0, positions: [] }));
  for (let position = 1; position <= 100; position++) {
    let winner = slots[0];
    for (const slot of slots) {
      slot.balance += slot.percent;
      if (slot.balance > winner.balance) winner = slot;
    }
    winner.balance -= 100;
    winner.positions.push(position);
  }
  const byId = new Map(slots.map(slot => [slot.id, slot]));
  for (const team of memberships) {
    const { percent = 0, positions = [] } = byId.get(team.id) || {};
    const prefix = new Uint8Array(100);
    let seen = 0;
    for (let i = 0; i < prefix.length; i++) {
      if (positions[seen] === i) seen++;
      prefix[i] = seen;
    }
    team[shareKey] = { percent, tokens: count => Math.floor(count / 100) * percent + prefix[count % 100] };
  }
  return memberships;
}
