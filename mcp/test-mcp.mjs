import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resetCatalogCache } from './catalog.mjs';
import {
  runClaimProfile, runCompareUsers, runGetDaemonMetrics, runGetLeaderboard,
  runGetPlans, runGetUserProfile, runPublishTelemetry, runSearchModels,
} from './src/tools.js';

const api = 'https://api.example.invalid';
const daemon = 'https://daemon.example.invalid';
process.env.TOKEN_HORIZON_API_BASE = api;
process.env.TOKEN_HORIZON_DAEMON_BASE = daemon;
const entry = { handle: 'fixture', tokensToday: 5, tokensAll: 10, claimed: true };

// Each test owns an ordered set of expected requests. Even an unexpected
// request caught by a tool (e.g. daemon offline) must fail the test.
function transport(t, exchanges) {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const index = requests.push(new Request(url, init)) - 1;
    const exchange = exchanges[index];
    if (!exchange) throw new Error('Unexpected fixture request');
    return Response.json(exchange.body, { status: exchange.status ?? 200 });
  });
  t.after(() => assert.deepEqual(requests.map(r => [r.method, r.url]),
    exchanges.map(x => [x.method ?? 'GET', x.url])));
  return requests;
}

test('rankings, profile lookup and comparison preserve the requested identity and period', async t => {
  transport(t, [
    { url: api + '/api/leaderboard?period=week&team=Crew', body: { period: 'week', leaderboard: [{ rank: 1, score: 10, entry }] } },
    { url: api + '/api/user/fixture', body: { entry } },
    { url: api + '/api/user/peer', body: { entry: { handle: 'peer', tokensAll: 4 } } },
    { url: api + '/api/user/missing', status: 404, body: {} },
  ]);
  assert.match((await runGetLeaderboard({ period: 'week', team: 'Crew', limit: 1 })).text, /WEEK[\s\S]*@fixture/);
  const compared = await runCompareUsers({ user1: '@Fixture', user2: 'peer' });
  assert.deepEqual([compared.user1.handle, compared.user2.handle], ['fixture', 'peer']);
  assert.equal((await runGetUserProfile({ handle: 'missing' })).found, false);
});

test('malformed results, mismatched identities and denied publishes cannot report success', async t => {
  transport(t, [
    { url: api + '/api/leaderboard?period=today', body: {} },
    { url: api + '/api/user/fixture', body: { entry: { handle: 'other' } } },
    { url: daemon + '/leaderboard', body: {} },
    { url: daemon + '/leaderboard', body: { userRank: {} } },
    { url: api + '/api/leaderboard', method: 'POST', status: 403, body: { error: 'Denied' } },
    { url: api + '/api/leaderboard', method: 'POST', body: { ok: true, handle: 'other' } },
  ]);
  await assert.rejects(runGetLeaderboard({}), /Invalid leaderboard/);
  await assert.rejects(runGetUserProfile({ handle: 'fixture' }), /requested handle/);
  assert.equal((await runGetDaemonMetrics()).online, false);
  await assert.rejects(runPublishTelemetry({ from_daemon: true }), /valid user entry/);
  await assert.rejects(runPublishTelemetry({ from_daemon: false, entry }), /403.*Denied/);
  await assert.rejects(runPublishTelemetry({ from_daemon: false, entry }), /submitted handle/);
});

test('daemon publishing sends exactly the selected entry and credentials only to the API', async t => {
  const body = { userRank: { entry }, privateLocalField: 'fixture-only' };
  const requests = transport(t, [
    { url: daemon + '/leaderboard', body }, { url: daemon + '/leaderboard', body },
    { url: api + '/api/leaderboard', method: 'POST', body: { ok: true, handle: 'fixture', action: 'updated' } },
    { url: api + '/api/claim', method: 'POST', body: { ok: true } },
  ]);
  assert.deepEqual((await runGetDaemonMetrics()).entry, entry);
  assert.equal((await runPublishTelemetry({ from_daemon: true, claim_token: 'sample-claim', google_token: 'sample-login' })).success, true);
  assert.deepEqual(await requests[2].json(), entry);
  assert.equal(requests[1].headers.get('X-Google-Token'), null);
  assert.equal(requests[1].headers.get('X-Claim-Token'), null);
  assert.equal(requests[2].headers.get('X-Claim-Token'), 'sample-claim');
  assert.equal(requests[2].headers.get('X-Google-Token'), 'sample-login');
  await runClaimProfile({ handle: '@Fixture', claim_token: 'sample-claim', google_token: 'sample-login' });
  assert.deepEqual(await requests[3].json(), { handle: 'fixture', claimToken: 'sample-claim', googleToken: 'sample-login' });
});

test('model search and plans use the configured catalog fallback', async t => {
  resetCatalogCache();
  t.after(resetCatalogCache);
  const catalog = { models: [{ id: 'fixture-model', name: 'Fixture model', provider: 'example', plans: ['sample'] }],
    plans: [{ id: 'sample', name: 'Sample plan', modelCount: 1, tiers: [] }] };
  transport(t, [{ url: api + '/models/catalog', status: 404, body: {} }, { url: api + '/api/models/catalog', body: catalog }]);
  assert.match((await runSearchModels({ query: 'fixture' })).text, /fixture-model/);
  assert.match((await runGetPlans({ plan: 'sample' })).text, /Sample plan/);
});
