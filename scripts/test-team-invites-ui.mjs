import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs/promises';
import worker from '../cloudflare/src/index.js';
import { resolveChromium } from './playwright.mjs';

// Hermetic: the actual worker serves nested invite HTML and every browser
// request is fulfilled from repository assets or fixtures. Never uses a real
// Google session, production API, clipboard, or recipient.
const ORIGIN = 'https://token-horizon.dev';
const TOKEN = 'a'.repeat(48);
const TEAM = { id: 'b'.repeat(32), name: 'Moonshot Club', memberCount: 3, role: 'member' };
const invite = { token: TOKEN, url: `${ORIGIN}/invite/${TOKEN}`, createdAt: Date.now(), expiresAt: Date.now() + 30 * 86400000, revoked: false };
const expires = Math.floor(Date.now() / 1000) + 3600;
const credential = subject => `header.${Buffer.from(JSON.stringify({ sub: subject, email: `${subject}@example.com`, name: subject, exp: expires })).toString('base64url')}.signature`;
const session = subject => ({ sub: subject, email: `${subject}@example.com`, name: subject, credential: credential(subject) });
const assetsRoot = path.resolve('docs');
const browser = await (await resolveChromium()).launch({ channel: 'chrome', headless: true });
const errors = [];
const mime = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.webp': 'image/webp' };

async function assetResponse(request) {
  const { pathname } = new URL(request.url);
  const relative = ['/leaderboard', '/teams'].includes(pathname) ? 'leaderboard.html' : pathname.slice(1);
  const target = path.resolve(assetsRoot, relative);
  if (!target.startsWith(assetsRoot + path.sep)) return new Response('', { status: 404 });
  try { return new Response(await fs.readFile(target), { headers: { 'Content-Type': mime[path.extname(target)] || 'application/octet-stream' } }); }
  catch { return new Response('', { status: 404 }); }
}

async function setup({ signedIn = '', existingTeams = [], rejectedInvite = false, stallConfig = false, holdJoin = false } = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await context.addInitScript(saved => {
    if (saved) localStorage.setItem('th_google_session', JSON.stringify(saved));
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async value => { window.testCopiedInvite = value; } } });
    Object.defineProperty(navigator, 'share', { configurable: true, value: async value => { window.testSharedInvite = value; } });
  }, signedIn ? session(signedIn) : null);
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  const requests = [];
  const uiState = { team: existingTeams[0] || null, teams: [...existingTeams], allocation: { mode: 'all', revision: 'fixture-1' }, invites: [], joins: [], pendingJoin: null };
  const fulfill = (route, value, status = 200) => route.fulfill({ status, contentType: 'application/json', headers: { 'Cache-Control': 'no-store' }, body: JSON.stringify(value) });
  await page.route('https://accounts.google.com/**', route => route.fulfill({ status: 200, contentType: 'application/javascript', body: `window.google={accounts:{id:{initialize(options){window.testGoogleCallback=options.callback},renderButton(host){const button=document.createElement('button');button.textContent='Continue with test Google';button.onclick=()=>window.testGoogleCallback({credential:${JSON.stringify(credential('friend'))}});host.append(button)},prompt(){},disableAutoSelect(){}}}};` }));
  await page.route(`${ORIGIN}/**`, async route => {
    const req = route.request(), url = new URL(req.url());
    const item = { path: url.pathname, method: req.method(), token: req.headers()['x-google-token'], body: req.postDataJSON() };
    requests.push(item);
    if (url.pathname === '/api/config') return stallConfig ? new Promise(() => {}) : fulfill(route, { googleClientId: 'test-invite.apps.googleusercontent.com' });
    if (url.pathname === `/api/team/invites/${TOKEN}`) return rejectedInvite
      ? fulfill(route, { error: 'This invite has been retired. Ask your friend for a fresh link.', code: 'invite_revoked' }, 410)
      : fulfill(route, { ok: true, team: TEAM, expiresAt: invite.expiresAt });
    if (url.pathname === '/api/account/team') {
      const team = uiState.teams.find(team => team.id === url.searchParams.get('teamId')) || uiState.team;
      return fulfill(route, { ok: true, teams: uiState.teams, team, ...(team && { allocation: uiState.allocation }), invites: team?.role === 'owner' ? uiState.invites : [] });
    }
    if (url.pathname === '/api/team/allocation' && req.method() === 'POST') {
      if (item.body.revision !== uiState.allocation.revision) return fulfill(route, { error: 'Your teams or allocation changed.' }, 409);
      uiState.allocation = { mode: item.body.mode, ...(item.body.percentages && { percentages: item.body.percentages }),
        revision: 'fixture-' + requests.length };
      return fulfill(route, { ok: true, team: uiState.team, teams: uiState.teams, allocation: uiState.allocation, invites: [] });
    }
    if (url.pathname === '/api/team/invites' && req.method() === 'POST') {
      uiState.team = { ...TEAM, id: uiState.teams.length ? 'c'.repeat(32) : TEAM.id, name: item.body.name || TEAM.name, role: 'owner', memberCount: 1 };
      uiState.teams.push(uiState.team);
      uiState.invites = [{ ...invite }];
      return fulfill(route, { ok: true, team: uiState.team, invites: uiState.invites });
    }
    if (url.pathname === '/api/team/invites/revoke') {
      uiState.invites = uiState.invites.map(row => ({ ...row, revoked: true }));
      return fulfill(route, { ok: true, team: uiState.team, invites: uiState.invites });
    }
    if (url.pathname === '/api/team/leave') {
      uiState.teams = uiState.teams.filter(team => team.id !== item.body.teamId);
      uiState.team = uiState.teams[0] || null;
      return fulfill(route, { ok: true, teams: uiState.teams, team: uiState.team, invites: [] });
    }
    if (url.pathname === '/api/team/join') {
      uiState.joins.push(item);
      if (holdJoin) { uiState.pendingJoin = route; return; }

      const alreadyMember = uiState.teams.some(team => team.id === TEAM.id);
      uiState.team = { ...TEAM };
      if (!alreadyMember) uiState.teams.push(uiState.team);
      return fulfill(route, { ok: true, team: uiState.team, allocation: uiState.allocation, invites: [], alreadyMember });
    }
    if (url.pathname === '/api/account/profiles') return fulfill(route, { profiles: [] });
    if (url.pathname === '/api/providers') return fulfill(route, { providers: [], teams: [], total: 0, history: { providers: [], points: [] }, insights: {} });
    if (url.pathname === '/api/models/catalog') return fulfill(route, { models: [{ id: 'openai/fixture-model', name: 'Fixture model', provider: 'openai', providerName: 'OpenAI', inputPerM: 1, outputPerM: 3, category: 'balanced' }], providers: [], count: 1 });
    if (url.pathname === '/api/models/usage') return fulfill(route, { ok: true, models: [] });
    if (url.pathname === '/api/leaderboard') return fulfill(route, { ok: true, leaderboard: [], total: 0, kpis: { totalTokens: 0, totalCost: 0, activeDevs: 0, maxStreakDays: 0 }, movers: { gains: [], improved: [] }, usageHistory: { providers: [], points: [] } });
    if (url.pathname.startsWith('/api/')) return fulfill(route, { error: 'Fixture endpoint not found' }, 404);
    const response = await worker.fetch(new Request(req.url(), { headers: { accept: req.headers().accept || 'text/html' } }), { ASSETS: { fetch: assetResponse } });
    return route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) });
  });
  // Keep unanticipated third-party traffic out of a regression run.
  await page.route(/https?:\/\/(?!token-horizon\.dev\/|accounts\.google\.com\/).*/, route => route.abort());
  return { page, context, requests, uiState, fulfill };
}

async function openInvite(page) {
  await page.goto(`${ORIGIN}/invite/${TOKEN}`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-ti-join]');
}

try {
  console.log('Allocation: validate a partial split, recover a stale draft and restore full sharing...');
  {
    const earth = { ...TEAM, id: 'e'.repeat(32), name: 'Earth Crew' };
    const { page, context, uiState, requests } = await setup({ signedIn: 'friend', existingTeams: [TEAM, earth] });
    await page.goto(ORIGIN + '/teams');
    await page.getByRole('button', { name: 'Usage allocation', exact: true }).click();
    const full = page.getByLabel('Full usage for every team');
    await full.waitFor();
    assert.equal(await full.evaluate(el => el === document.activeElement), true);
    assert.match(await page.locator('[data-ti-full-note]').innerText(), /Moonshot Club/);
    assert.match(await page.locator('[data-ti-full-note]').innerText(), /Earth Crew/);
    await page.getByLabel('Custom split').check();
    const percent = id => page.locator(`[data-ti-percent="${id}"]`);
    const save = page.getByRole('button', { name: 'Save allocation' });
    await percent(TEAM.id).fill('70');
    await percent(earth.id).fill('');
    assert.equal(await percent(earth.id).getAttribute('aria-invalid'), 'true');
    assert.match(await percent(earth.id).evaluate(el => document.getElementById(el.getAttribute('aria-describedby')).textContent), /whole percentage/);
    assert.equal(await page.locator('[data-ti-track]').isVisible(), false);
    assert.equal(await page.locator('[data-ti-remainder-label]').isVisible(), false);
    await percent(earth.id).fill('40');
    assert.equal(await save.isDisabled(), true);
    assert.match(await page.locator('[data-ti-balance]').innerText(), /Reduce.*10%/);
    await percent(earth.id).fill('20');
    assert.match(await page.locator('[data-ti-balance]').innerText(), /10% outside team totals/);
    const proportions = await page.locator('[data-ti-track]').evaluate(track =>
      Array.from(track.children, segment => 100 * segment.getBoundingClientRect().width / track.getBoundingClientRect().width));
    [70, 20, 10].forEach((value, i) => assert.ok(Math.abs(proportions[i] - value) < 0.1));
    // A second tab saved after this dialog opened.
    uiState.allocation.revision = 'other-tab';
    await save.click();
    await page.getByRole('button', { name: 'Reload allocation' }).waitFor();
    assert.equal(await page.locator('[data-ti-reload]').evaluate(el => el === document.activeElement), true);
    assert.equal(await percent(TEAM.id).inputValue(), '70');
    assert.equal(await save.isDisabled(), true);
    await page.getByRole('button', { name: 'Reload allocation' }).click();
    await page.getByText('Latest allocation loaded.', { exact: true }).waitFor();
    await page.getByLabel('Custom split').check();
    await percent(TEAM.id).fill('70');
    await percent(earth.id).fill('20');
    await save.click();
    await page.getByText('Allocation saved.', { exact: true }).waitFor();
    assert.deepEqual(uiState.allocation.percentages, { [TEAM.id]: 70, [earth.id]: 20 });
    assert.equal(requests.filter(r => r.path === '/api/team/allocation').at(-1).body.revision, 'other-tab');
    assert.equal(await page.locator('[data-ti-draft-status]').evaluate(el => el === document.activeElement), true);
    await page.getByRole('button', { name: 'Split evenly' }).click();
    assert.equal(await page.locator('[data-ti-draft-status]').innerText(), 'Unsaved changes');
    assert.equal(await save.isEnabled(), true);
    assert.equal(await percent(TEAM.id).inputValue(), '50');
    await page.getByLabel('Full usage for every team').check();
    await save.click();
    await page.getByText('Allocation saved.', { exact: true }).waitFor();
    assert.equal(uiState.allocation.mode, 'all');
    await context.close();
  }

  console.log('Allocation: fit long team names, numeric fields and actions on narrow screens in both themes...');
  {
    const longName = 'FieldNotes'.repeat(12);
    const { page, context } = await setup({ signedIn: 'friend', existingTeams: [TEAM, { ...TEAM, id: 'e'.repeat(32), name: longName }] });
    await page.goto(ORIGIN + '/teams');
    await page.getByRole('button', { name: 'Usage allocation', exact: true }).click();
    await page.getByLabel('Custom split').check();
    for (const [width, height, theme] of [[390, 844, 'light'], [320, 640, 'dark']]) {
      await page.setViewportSize({ width, height });
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
      await page.evaluate(() => document.fonts.ready);
      const layout = await page.locator('dialog').evaluate(async dialog => {
        // The entrance scales the dialog, including its touch targets.
        await Promise.all(dialog.getAnimations().map(animation => animation.finished));
        const percent = dialog.querySelector('[data-ti-percent]');
        const targets = dialog.querySelectorAll('.ti-mode-options label, [data-ti-percent], [data-ti-even], [data-ti-save], [data-ti-close]');
        return {
          horizontallyFits: dialog.scrollWidth <= dialog.clientWidth + 1,
          touchHeight: Math.min(...Array.from(targets, node => node.getBoundingClientRect().height)),
          fontSize: parseFloat(getComputedStyle(percent).fontSize)
        };
      });
      assert.equal(layout.horizontallyFits, true);
      assert.ok(layout.touchHeight >= 44);
      assert.ok(layout.fontSize >= 16);
      await page.getByRole('spinbutton', { name: longName + ' share in percent' }).fill('23');
      assert.equal(await page.locator('[data-ti-remainder]').innerText(), '27%');
    }
    await context.close();
  }

  console.log('Invites: public nested route loads independently; no membership mutation on arrival...');
  {
    const { page, context, requests } = await setup({ stallConfig: true });
    await openInvite(page);
    assert.match(await page.locator('#view').innerText(), /Moonshot Club/);
    assert.equal(requests.some(row => row.path === '/api/leaderboard'), false);
    assert.equal(requests.some(row => row.path === '/api/team/join'), false);
    assert.equal(await page.locator('base').getAttribute('href'), '/');
    assert.equal(requests.some(row => row.path === '/team-invites.js'), true);
    assert.equal(requests.some(row => row.path.startsWith('/invite/') && row.path.endsWith('.js')), false);
    await context.close();
  }

  console.log('Invites: cancelled sign-in cannot join; signing in resumes the intended invite once...');
  {
    const { page, context, uiState } = await setup();
    await openInvite(page);
    await page.locator('[data-ti-join]').click();
    await page.waitForSelector('.signin-modal');
    await page.getByRole('button', { name: 'Not now', exact: true }).click();
    assert.equal(uiState.joins.length, 0);
    await page.evaluate(saved => { setGoogleSession(saved); completeSignIn(); }, session('friend'));
    await page.waitForSelector('[data-ti-join]');
    assert.equal(uiState.joins.length, 0, 'cancelled pending invite survived sign-in');
    await page.evaluate(() => { setGoogleSession(null); });
    await page.waitForSelector('[data-ti-join]');
    await page.locator('[data-ti-join]').click();
    await page.getByRole('button', { name: 'Continue with test Google', exact: true }).click();
    await page.waitForSelector('[data-ti-continue]');
    assert.equal(uiState.joins.length, 1);
    assert.equal(uiState.joins[0].body.token, TOKEN);
    assert.equal(uiState.joins[0].token, credential('friend'));
    assert.match(await page.locator('#view').innerText(), /Moonshot Club/);
    await page.locator('[data-ti-continue]').click();
    await page.waitForSelector('[data-invite-friends]');
    await page.waitForFunction(() => document.querySelector('.team-invite-banner strong')?.textContent === 'Moonshot Club');
    assert.match(page.url(), /\/teams(?:\?|$)/);
    assert.equal(new URL(page.url()).pathname, '/teams', 'continuing did not use the canonical team URL');
    await page.reload();
    await page.waitForSelector('[data-invite-friends]');
    assert.equal(await page.locator('[data-ti-join]').count(), 0);
    await context.close();
  }

  console.log('Invites: a pending join cannot repaint the model explorer after navigation...');
  {
    const { page, context, uiState, fulfill } = await setup({ signedIn: 'friend', holdJoin: true });
    await openInvite(page);
    const pending = page.waitForRequest(req => new URL(req.url()).pathname === '/api/team/join');
    await page.locator('[data-ti-join]').click();
    await pending;
    await page.evaluate(() => navigate('models'));
    await page.waitForSelector('.mx-row');
    await fulfill(uiState.pendingJoin, { ok: true, team: TEAM, invites: [] });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await page.locator('.mx-row').count(), 1);
    assert.equal(await page.locator('.ti-invite-page').count(), 0);
    assert.equal(await page.evaluate(() => state.view), 'models');
    await context.close();
  }

  console.log('Invites: owners create, copy and retire a team link without publishing a profile...');
  {
    const { page, context, uiState } = await setup({ signedIn: 'alice' });
    await page.goto(`${ORIGIN}/teams`);
    await page.waitForSelector('[data-team-empty-invite]');
    await page.locator('[data-team-empty-invite]').click();
    await page.waitForSelector('[name="teamName"]');
    await page.locator('[name="teamName"]').fill('Moonshot Club');
    await page.locator('[data-ti-create] button[type="submit"]').click();
    await page.waitForSelector('[data-ti-copy]');
    assert.equal(uiState.team.role, 'owner');
    await page.locator('[data-ti-copy]').first().click();
    assert.equal(await page.evaluate(() => window.testCopiedInvite), invite.url);
    await page.locator('[data-ti-revoke]').first().click();
    await page.waitForSelector('[data-ti-new-link]');
    assert.equal(uiState.invites[0].revoked, true);
    await context.close();
  }

  console.log('Invites: joining multiple teams preserves memberships; the manager selects, leaves and creates teams...');
  {
    const earth = { id: 'e'.repeat(32), name: 'Earth Crew', memberCount: 2, role: 'owner' };
    const { page, context, uiState, requests } = await setup({ signedIn: 'friend', existingTeams: [earth] });
    await openInvite(page);
    assert.match(await page.locator('#view').innerText(), /Joining keeps your existing memberships/);
    await page.locator('[data-ti-join]').click();
    await page.waitForSelector('[data-ti-continue]');
    assert.equal(uiState.joins.length, 1);
    assert.equal('confirmSwitch' in uiState.joins[0].body, false);
    assert.deepEqual(uiState.teams.map(team => team.name), ['Earth Crew', 'Moonshot Club']);
    await page.locator('[data-ti-continue]').click();
    await page.waitForFunction(() => document.querySelector('.team-invite-banner strong')?.textContent === '2 teams');
    await page.locator('[data-invite-friends]').click();
    await page.waitForSelector('[data-ti-select]');
    await page.locator('[data-ti-select]').selectOption(earth.id);
    await page.getByRole('heading', { name: 'Earth Crew', exact: true }).waitFor();
    assert.equal(await page.locator('[data-ti-leave]').count(), 0, 'owner can leave an owned team');
    await page.locator('[data-ti-select]').selectOption(TEAM.id);
    await page.waitForSelector('[data-ti-leave]');
    if (process.env.TEAM_INVITE_SCREENSHOTS === '1') {
      for (const [width, scheme] of [[1440, 'light'], [390, 'dark']]) {
        await page.setViewportSize({ width, height: width < 600 ? 844 : 1000 });
        await page.emulateMedia({ colorScheme: scheme });
        await page.screenshot({ path: `/tmp/th-multi-team-manager-${width}-${scheme}.png` });
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1));
      }
    }
    await page.locator('[data-ti-leave]').click();
    await page.locator('[data-ti-confirm-leave]').click();
    await page.getByRole('heading', { name: 'Earth Crew', exact: true }).waitFor();
    assert.deepEqual(uiState.teams.map(team => team.id), [earth.id]);
    assert.equal(requests.find(row => row.path === '/api/team/leave').body.teamId, TEAM.id);
    await page.locator('[data-ti-add-team]').click();
    await page.locator('[name="teamName"]').fill('New orbit');
    await page.locator('[data-ti-create] button[type="submit"]').click();
    await page.getByRole('heading', { name: 'New orbit', exact: true }).waitFor();
    assert.equal(uiState.teams.length, 2);
    assert.equal(requests.filter(row => row.path === '/api/team/invites' && row.method === 'POST').at(-1).body.create, true);
    await context.close();
  }

  console.log('Manager: failed team switches retry the requested membership and isolate clipboard feedback...');
  {
    const owner = { id: 'e'.repeat(32), name: 'Earth Crew', memberCount: 2, role: 'owner' };
    const { page, context, uiState, fulfill } = await setup({ signedIn: 'friend', existingTeams: [owner, TEAM] });
    uiState.invites = [invite];
    uiState.allocation = { mode: 'split', revision: 'fixture-2', percentages: { [owner.id]: 70, [TEAM.id]: 20 } };
    await page.goto(`${ORIGIN}/teams`);
    await page.locator('[data-invite-friends]').click();
    const dialog = page.getByRole('dialog');
    const picker = dialog.getByRole('combobox', { name: 'Your teams' });
    await dialog.getByRole('heading', { name: owner.name, exact: true }).waitFor();
    await page.evaluate(() => {
      navigator.clipboard.writeText = () => new Promise(resolve => { window.completeManagerCopy = resolve; });
    });
    await dialog.getByRole('button', { name: 'Copy invite link' }).click();
    const requestsForMember = [];
    await page.route(`**/api/account/team?teamId=${TEAM.id}`, route => {
      requestsForMember.push(route.request().method());
      return requestsForMember.length === 1 ? fulfill(route, { error: 'Fixture read failed.' }, 400) : route.fallback();
    });
    await picker.focus();
    await picker.selectOption(TEAM.id);
    await dialog.getByRole('alert').waitFor();
    assert.match(await dialog.getByRole('alert').innerText(), /Moonshot Club.*Still showing Earth Crew/);
    await dialog.getByRole('heading', { name: owner.name, exact: true }).waitFor();
    await dialog.getByRole('button', { name: 'Try again' }).click();
    await dialog.getByRole('heading', { name: TEAM.name, exact: true }).waitFor();
    await page.evaluate(() => window.completeManagerCopy());
    assert.deepEqual(requestsForMember, ['GET', 'GET']);
    assert.equal(await dialog.locator('[data-ti-copy], [data-ti-logo]').count(), 0);
    assert.match(await dialog.locator('[data-ti-allocation]').innerText(), /20% to this team/);
    assert.equal(await dialog.locator('[data-ti-feedback]').textContent(), '');
    await dialog.locator('[data-ti-allocation]').click();
    await dialog.locator(`[data-ti-percent="${TEAM.id}"]`).fill('25');
    uiState.allocation.revision = 'another-tab';
    await dialog.getByRole('button', { name: 'Save allocation' }).click();
    await dialog.getByRole('button', { name: 'Reload allocation' }).click();
    await page.waitForFunction(() => document.querySelector('[data-ti-draft-status]')?.textContent === 'Latest allocation loaded.');
    await dialog.locator('[data-ti-back-teams]').click();
    await dialog.getByRole('heading', { name: TEAM.name, exact: true }).waitFor();
    assert.deepEqual(requestsForMember, ['GET', 'GET', 'GET']);
    await picker.focus();
    await picker.selectOption(owner.id);
    await dialog.getByRole('button', { name: 'Copy invite link' }).waitFor();
    await page.waitForFunction(() => document.activeElement?.hasAttribute('data-ti-select'));
    assert.match(await dialog.locator('[data-ti-allocation]').innerText(), /70% to this team/);
    await context.close();
  }

  console.log('Invites: errors are actionable; successful profileless join is responsive and respects reduced motion...');
  {
    const { page, context, uiState } = await setup({ signedIn: 'friend' });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openInvite(page);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1));
    await page.locator('[data-ti-join]').click();
    await page.waitForSelector('[data-ti-continue]');
    assert.equal(uiState.joins.length, 1);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1));
    assert.equal(await page.evaluate(() => [...document.querySelectorAll('#view *')].some(el => getComputedStyle(el).animationName !== 'none')), false);
    await context.close();
    const rejected = await setup({ rejectedInvite: true });
    await rejected.page.goto(`${ORIGIN}/invite/${TOKEN}`);
    await rejected.page.getByRole('heading', { name: 'Invitation revoked' }).waitFor();
    assert.match(await rejected.page.locator('#view').innerText(), /fresh invitation link/);
    assert.equal(await rejected.page.locator('[data-ti-retry]').count(), 0);
    assert.equal(await rejected.page.locator('[data-ti-join]').count(), 0);
    assert.equal(rejected.uiState.joins.length, 0);
    await rejected.context.close();
  }

  console.log('Invites: retry a temporary read, retain the scene and confirm an existing membership with its real allocation...');
  {
    const f = await setup({ signedIn: 'friend', existingTeams: [TEAM] });
    f.uiState.allocation = { mode: 'split', revision: 'split-2', percentages: { [TEAM.id]: 0 } };
    let unavailable = true;
    await f.page.route(`${ORIGIN}/api/team/invites/${TOKEN}`, route =>
      unavailable ? f.fulfill(route, { error: 'Temporarily unavailable' }, 503) : route.fallback());
    await f.page.goto(`${ORIGIN}/invite/${TOKEN}`);
    const retry = f.page.getByRole('button', { name: 'Try again' });
    await retry.waitFor();
    assert.match(await f.page.getByRole('alert').innerText(), /Temporarily unavailable/);
    unavailable = false;
    await retry.click();
    const join = f.page.getByRole('button', { name: 'Join team', exact: true });
    await join.waitFor();
    assert.match(await f.page.locator('.ti-arrival-facts time').getAttribute('datetime'), /^\d{4}-/);
    await f.page.evaluate(() => { window.retainedScene = document.querySelector('[data-team-blackhole]'); });
    await join.focus();
    await join.press('Enter');
    await f.page.getByText('Already a member', { exact: true }).waitFor();
    assert.match(await f.page.locator('.ti-arrival-facts').innerText(), /0%/);
    assert.equal(await f.page.evaluate(() => window.retainedScene === document.querySelector('[data-team-blackhole]')), true);
    assert.equal(await f.page.evaluate(() => document.activeElement?.hasAttribute('data-ti-invite-heading')), true);
    const profile = f.page.getByRole('link', { name: 'View team profile' });
    assert.equal(await profile.evaluate(node => new URL(node.href).pathname), '/t/' + TEAM.id);
    assert.equal(f.uiState.joins.length, 1);
    await f.context.close();
  }

  console.log('Invites: refreshing the same identity cannot leave a successful join spinning...');
  {
    const { page, context, uiState, fulfill } = await setup({ signedIn: 'friend', holdJoin: true });
    await openInvite(page);
    const pending = page.waitForRequest(req => new URL(req.url()).pathname === '/api/team/join');
    await page.locator('[data-ti-join]').click();
    await pending;
    await page.evaluate(() => setGoogleSession({ ...state.googleSession }));
    await fulfill(uiState.pendingJoin, { ok: true, team: TEAM, invites: [] });
    await page.waitForSelector('[data-ti-continue]');
    assert.equal(uiState.joins.length, 1);
    assert.equal(await page.locator('[data-ti-join]').count(), 0);
    await context.close();
  }

  console.log('Invites: a pending join cannot paint success for a different signed-in account...');
  {
    const { page, context, uiState, fulfill } = await setup({ signedIn: 'alice', holdJoin: true });
    await openInvite(page);
    const pending = page.waitForRequest(req => new URL(req.url()).pathname === '/api/team/join');
    await page.locator('[data-ti-join]').click();
    await pending;
    assert.equal(uiState.joins.length, 1);
    await page.evaluate(saved => { setGoogleSession(saved); completeSignIn(); }, session('bob'));
    await page.waitForSelector('[data-ti-join]');
    await fulfill(uiState.pendingJoin, { ok: true, team: TEAM, invites: [] });
    await page.waitForFunction(() => state.googleSession?.sub === 'bob');
    assert.equal(await page.locator('[data-ti-continue]').count(), 0);
    assert.equal(await page.evaluate(() => teamInviteResult), null);
    assert.equal(uiState.joins.length, 1, 'identity switch silently joined the new account');
    await context.close();
  }

  assert.deepEqual(errors, []);
  console.log('✅ TEAM INVITE ROUTING, SIGN-IN, OWNERSHIP AND RESPONSIVE TESTS PASSED');
} finally { await browser.close(); }
