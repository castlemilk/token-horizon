import { createHash, randomBytes, randomUUID } from 'node:crypto';

// Isolated storage fixtures only. Neither the public leaderboard nor provider logs supply tenant data.
export function workspaceFixture(now = Date.now()) {
  const id = randomUUID(), aud = randomUUID(), snapshot = randomUUID();
  const hour = Math.floor(now / 3600000) * 3600;
  const state = { version: 1, id, grants: {
    'google:publisher': { revision: 1, readAggregate: true, publishReports: true },
    'github:reader': { revision: 1, readAggregate: true },
    'google:operator': { revision: 1, admin: true }
  }, audiences: { [aud]: { label: 'Finance', revision: 2, members: { 'google:publisher': 1, 'github:reader': 1 } } },
  snapshots: { [snapshot]: { label: 'Last complete hour', revision: 3, fromHour: hour - 3600, untilHour: hour,
    expiresAt: now + 86400000, inputTokens: 800, outputTokens: 0, unprojected: 'PRIVATE-SENTINEL' } }, reports: {} };
  const body = { requestId: randomUUID(), audienceId: aud, audienceRevision: 2, snapshotId: snapshot, snapshotRevision: 3 };
  const key = 'workspaces/' + id + '.json', route = '/api/private-workspaces/' + id + '/reports';
  return { state, key, route, body, aud, snapshot };
}

export async function sessionCookie(kv, provider, sub) {
  const token = randomBytes(32).toString('hex');
  await kv.put('browser-session:' + createHash('sha256').update(token).digest('hex'),
    JSON.stringify({ identity: { provider, sub }, expiresAt: Date.now() + 60000 }));
  return '__Host-th-session=' + token;
}
