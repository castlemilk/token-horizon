import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

// Run the actual chart adapters with no DOM, accounts, or network requests.
const source = readFileSync(new URL('../docs/leaderboard.html', import.meta.url), 'utf8');
function extract(name) {
  const start = source.indexOf(`\nfunction ${name}(`);
  assert.notEqual(start, -1, `Missing dashboard function ${name}`);
  const end = source.indexOf('\nfunction ', start + 1);
  assert.notEqual(end, -1, `Missing function boundary after ${name}`);
  return source.slice(start, end);
}
const names = ['reportedTeamCount', 'aggregateHistory', 'profileProvider', 'profileNumber', 'profileDay', 'profileAnchor', 'profileDaily', 'profileUsageData'];
const palettes = source.match(/^const (?:PROVIDER|PROFILE)_COLORS = \{[^}]*\};$/gm);
assert.equal(palettes?.length, 2, 'Expected shared provider and profile chart palettes');
const colors = palettes.join('\n');
const helpers = runInNewContext(`${colors}\n${names.map(extract).join('\n')}\n({${names.join(',')}})`, {
  providerKey: value => value,
  providerLabel: value => value,
});
const plain = value => JSON.parse(JSON.stringify(value));
const day = date => Date.parse(date + 'T00:00:00Z') / 1000;
const label = timestamp => new Date(timestamp * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
const row = history => ({ entry: { breakdown: { history } } });

test('community history aligns sparse, overlapping profiles by date rather than array position', () => {
  const first = day('2026-01-01'), second = day('2026-01-02'), third = day('2026-01-03');
  const points = plain(helpers.aggregateHistory([
    row([{ day: third, tokens: 30, cost: 3 }, { day: first, tokens: 10, cost: 1 }]),
    row([{ day: second, tokens: 20, cost: 2 }, { day: third, tokens: 7, cost: .7 }]),
  ]));
  assert.deepEqual(points, [
    { day: first, label: label(first), value: 10, cost: 1 },
    { day: second, label: label(second), value: 20, cost: 2 },
    { day: third, label: label(third), value: 37, cost: 3.7 },
  ]);
  assert.equal(points.reduce((sum, point) => sum + point.value, 0), 67);
});

test('community dates normalize epoch seconds, milliseconds, day keys, and offset ISO timestamps to UTC', () => {
  const first = day('2026-01-01');
  const points = plain(helpers.aggregateHistory([
    row([{ day: first + 22 * 3600, tokens: 1, dayLabel: 'Wrong local day' }]),
    row([{ day: first * 1000, tokens: 10 }]),
    row([{ day: first / 86400, tokens: 100 }]),
    row([{ day: '2026-01-02T01:30:00+02:00', tokens: 1000 }]),
  ]));
  assert.deepEqual(points, [{ day: first, label: label(first), value: 1111, cost: 0 }]);
});

test('undated history and cumulative totals cannot become a dated community spike', () => {
  const first = day('2026-01-01');
  const points = plain(helpers.aggregateHistory([
    { entry: { tokensAll: 999999, updatedAt: day('2026-04-01'), breakdown: { history: [
      { dayLabel: 'Today', tokens: 999999 },
      { day: 'invalid', tokens: 999999 },
      { day: 0, tokens: 999999 },
      { day: first, tokens: 12, cost: .5 },
    ] } } },
  ]));
  assert.deepEqual(points, [{ day: first, label: label(first), value: 12, cost: .5 }]);
});

test('empty community history remains empty', () => {
  assert.deepEqual(plain(helpers.aggregateHistory([])), []);
  assert.deepEqual(plain(helpers.aggregateHistory([{ entry: { tokensAll: 9000 } }])), []);
});

test('fresh publication preserves the dates and amounts of historical profile buckets', () => {
  const first = day('2026-01-01'), synced = day('2026-01-10');
  const entry = {
    updatedAt: synced + 12 * 3600,
    tokensAll: 999999,
    breakdown: {
      daily: [{ day: first, tokens: 30 }],
      modelHistory: [{ provider: 'openai', model: 'model', points: [{ day: first, tokens: 30 }] }],
    },
  };
  assert.deepEqual(plain(helpers.profileDaily(entry)), [{ day: first, tokens: 30 }]);
  const chart = plain(helpers.profileUsageData(entry, 14));
  assert.equal(chart.total, 30);
  assert.equal(chart.series[0].values[chart.days.indexOf(first)], 30);
  assert.equal(chart.series[0].values[chart.days.indexOf(synced)], null, 'Sync day must not receive historical usage');
});

test('history outside the publication window is excluded rather than moved onto sync day', () => {
  const first = day('2026-01-01'), synced = day('2026-04-01');
  const entry = { updatedAt: synced, tokensAll: 999999, breakdown: { daily: [{ day: first, tokens: 30 }] } };
  const chart = plain(helpers.profileUsageData(entry, 7));
  assert.equal(chart.days.at(-1), synced, 'Trailing empty days still end at the publication date');
  assert.equal(chart.total, null);
  assert.deepEqual(chart.series, []);
  assert.deepEqual(plain(helpers.profileDaily(entry)), [{ day: first, tokens: 30 }]);
});

test('a legacy leaderboard and individual team show gaps, explicit zero, and a UTC boundary', () => {
  const now = Date.parse('2026-10-05T00:30:00+11:00');
  const fns = ['reportedTeamCount', 'teamDailyWindow', 'teamDayLabel', 'communityTrend',
    'aggregateHistory', 'profileDay', 'profileNumber', 'aggregateUsageChartData', 'communityHistoryChartData'];
  const view = runInNewContext(fns.map(extract).join('\n') + '\n({' + fns.join(',') + '})', {
    Date: class extends Date { static now() { return now; } }, fmtTokens: String,
  });
  const first = day('2026-09-28'), last = day('2026-10-04');
  const history = [{ day: first - 1, tokens: 100 }, { day: first, tokens: 0 },
    { day: first + 86400, tokens: null }, { day: last, tokens: 12 }, { day: last + 86400, tokens: 50 }];
  const expected = [0, null, null, null, null, null, 12];
  assert.deepEqual(plain(view.teamDailyWindow({daily: history}, 7).map(p => p.tokens)), expected);
  assert.deepEqual(plain(view.communityHistoryChartData({leaderboard: [row(history)]}, 7).totals), expected);
  assert.match(view.communityTrend(expected), /0 tokens, Not reported/);
});

test('chart distinguishes a measured zero week and an unpublished week', () => {
  const chart = runInNewContext(extract('stackedUsageChart') + '\nstackedUsageChart');
  assert.match(chart({ totals: [null, 0, null, 0], series: [] }), /Zero tokens across 2 reported days/);
  assert.match(chart({ totals: Array(7).fill(null), series: [] }), /No usage reported/);
});

test('late success and failure from a previous history range leave the active response intact', async () => {
  const start = source.indexOf('async function loadLeaderboard(');
  assert.notEqual(start, -1);
  const loadSource = source.slice(start, source.indexOf('\nfunction e0total', start));
  const state = {period: 'week', range: 7};
  const pending = [];
  const load = runInNewContext(loadSource + '\nloadLeaderboard', {
    state, perf: {apiRequests: 0, dataRefreshes: 0, dataChanges: 0}, URLSearchParams, fnv1a: s => s,
    api: path => new Promise((resolve, reject) => pending.push({path, resolve, reject})),
  });
  const oldSuccess = load(), oldFailure = load();
  state.range = 30;
  const current = load();
  assert.match(pending[2].path, /historyDays=30/);
  pending[2].resolve({period: 'week', days: 30});
  assert.equal(await current, true);
  pending[0].resolve({period: 'week', days: 7});
  pending[1].reject(new Error('stale request'));
  assert.equal(await oldSuccess, false);
  assert.equal(await oldFailure, false);
  assert.equal(state.data.days, 30);
});

test('stacked chart keeps unknown measurements distinct from zero in bars and tooltips', () => {
  let rows, tooltip;
  const charts = {
    barY: data => { rows = data; }, stack: () => ({}),
    defineChart: (_, options) => { tooltip = options.tooltip.content; return {}; },
  };
  const chart = runInNewContext(extract('stackedUsageChart') + '\nstackedUsageChart', {
    window: { TanStackCharts: charts }, chartDefs: new Map(), registerChart: () => '',
    fmtTokens: String, esc: String, fmtPct: String, providerDisplay: String,
    providerLogo: () => '', modelLink: String,
  });
  chart({labels: ['A', 'B', 'C'], totals: [9, 0, null],
    series: [{name: 'M', provider: 'test', color: '#fff', values: [9, 0, null]}]
  }, {preserveColors: true});
  assert.deepEqual(plain(rows.map(r => r.value)), [9, 0, null]);
  // Renderers may coerce a missing mark to a zero height at focus time.
  const values = xValue => plain(tooltip([{xValue, yValue: 0, group: '0'}]).rows.map(row => row.value));
  assert.deepEqual(values('B'), ['0', '0']);
  assert.deepEqual(values('C'), ['Not reported', 'Not reported']);
});

test('team history counts publications in the selected UTC window, including measured zeroes', () => {
  const daySeconds = 86400;
  const today = day('2026-05-20');
  const state = { providers: {} };
  const view = { historyDays: 7 };
  const lookup = runInNewContext(
    ['reportedTeamCount', 'teamHasDailyHistory', 'teamDailyWindow', 'teamCommunityHistoryData'].map(extract).join('\n') + '\nteamCommunityHistoryData',
    { state, teamAnalyticsView: view, document: { documentElement: {} },
      getComputedStyle: () => ({ getPropertyValue: () => '' }),
      Date: class extends Date { static now() { return today * 1000; } } }
  );
  const old = { team: 'Earlier', daily: [{ day: today - 7 * daySeconds, tokens: 17 }] };
  const zero = { team: 'Zero', daily: [{ day: today - 6 * daySeconds, tokens: 0 }] };
  const invalid = { team: 'Missing', daily: [null, { day: today, tokens: null }, { day: today, tokens: '' }, { day: today + daySeconds, tokens: 90 }] };

  assert.equal(lookup([invalid]).hasHistory, false);
  const outside = lookup([old, invalid]);
  assert.equal(outside.hasHistory, true);
  assert.equal(outside.hasReports, false);
  assert.equal(outside.reportingTeams, 0);
  assert(outside.totals.every(value => value === null));

  state.providers.teamUsage = { daily: [...old.daily, ...zero.daily] };
  const mixed = lookup([old, zero, invalid]);
  assert.equal(mixed.reportingTeams, 1);
  assert.equal(mixed.hasReports, true);
  assert.deepEqual(plain(mixed.totals), [0, null, null, null, null, null, null]);

  view.historyDays = 30;
  const longer = lookup([old, zero, invalid]);
  assert.equal(longer.reportingTeams, 2);
  assert.equal(longer.total, 17);
});
