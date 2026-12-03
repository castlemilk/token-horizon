import { browserIdentity, identityOwnerId, sameOrigin } from './browser-auth.js';
import { boundedText } from './request-body.js';
import { workspacePage } from './workspace-report-page.js';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const isId = value => typeof value === 'string' && uuidPattern.test(value);
const DAY = 86400000;
const MAX_BYTES = 256 * 1024;
const revision = n => Number.isSafeInteger(n) && n > 0;
const count = n => Number.isSafeInteger(n) && n >= 0;
const record = value => value && typeof value === 'object' && !Array.isArray(value);
const label = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 120;
const headers = {
  'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  'X-Robots-Tag': 'noindex, nofollow'
};

function currentReader(state, actor, audience) {
  const grant = state.grants[actor];
  return grant?.active !== false && grant?.readAggregate === true && revision(grant.revision) &&
    revision(audience?.revision) && record(audience.members) && audience.members[actor] === grant.revision;
}

function currentSnapshot(s, now) {
  return record(s) && revision(s.revision) && label(s.label) && count(s.fromHour) && count(s.untilHour) &&
    s.fromHour % 3600 === 0 && s.untilHour % 3600 === 0 && s.fromHour < s.untilHour && s.untilHour <= now / 1000 &&
    count(s.expiresAt) && s.expiresAt > now && count(s.inputTokens) && count(s.outputTokens) &&
    Number.isSafeInteger(s.inputTokens + s.outputTokens);
}

function resolveReport(state, report, actor, now) {
  if (!report || report.revoked || !count(report.expiresAt) || report.expiresAt <= now) return null;
  const audience = state.audiences[report.audienceId], snapshot = state.snapshots[report.snapshotId];
  if (!label(audience?.label) || audience.revision !== report.audienceRevision || !currentReader(state, actor, audience)) return null;
  if (state.grants[report.publisher]?.publishReports !== true || !currentReader(state, report.publisher, audience) ||
      state.grants[report.publisher].revision !== report.publisherRevision) return null;
  if (!currentSnapshot(snapshot, now) || snapshot.revision !== report.snapshotRevision) return null;
  return { audience: audience.label, fromHour: snapshot.fromHour, untilHour: snapshot.untilHour,
    inputTokens: snapshot.inputTokens, outputTokens: snapshot.outputTokens, expiresAt: Math.min(snapshot.expiresAt, report.expiresAt) };
}

function options(state, actor, now) {
  const audiences = Object.entries(state.audiences).filter(([id, a]) => isId(id) && label(a?.label) && currentReader(state, actor, a))
    .map(([id, a]) => ({ id, label: a.label, revision: a.revision }));
  const snapshots = Object.entries(state.snapshots).filter(([id, s]) => isId(id) && currentSnapshot(s, now))
    .map(([id, s]) => ({ id, label: s.label, revision: s.revision }));
  const reports = Object.entries(state.reports).filter(([id, r]) => isId(id) && r?.publisher === actor && resolveReport(state, r, actor, now))
    .map(([id, r]) => ({ id, audience: state.audiences[r.audienceId].label, expiresAt: r.expiresAt }));
  return { audiences, snapshots, reports };
}

async function selection(request, html) {
  const type = (request.headers.get('Content-Type') || '').split(';')[0].trim();
  if (type !== (html ? 'application/x-www-form-urlencoded' : 'application/json')) return null;
  const raw = await boundedText(request, 2048, { timeoutMs: 5000 });
  let input;
  if (html) {
    const form = new URLSearchParams(raw);
    const [audienceId, ar] = (form.get('audience') || '').split('/');
    const [snapshotId, sr] = (form.get('snapshot') || '').split('/');
    input = { audienceId, audienceRevision: Number(ar), snapshotId, snapshotRevision: Number(sr), requestId: form.get('requestId') };
  } else input = JSON.parse(raw);
  if (!record(input) || Object.keys(input).some(k => !['audienceId','audienceRevision','snapshotId','snapshotRevision','requestId'].includes(k)) ||
      !isId(input.audienceId) || !isId(input.snapshotId) || !isId(input.requestId) ||
      !revision(input.audienceRevision) || !revision(input.snapshotRevision)) return null;
  return input;
}

const messages = {
  400: 'Invalid report request.', 401: 'Sign in to open this private workspace.', 403: 'This request must come from the workspace site.',
  404: 'Workspace report unavailable.', 409: 'The selection changed. Refresh the workspace and try again.',
  413: 'Report request too large.', 429: 'This workspace has reached its active report limit.', 503: 'Private workspace storage is unavailable.'
};

export async function handleWorkspaceReports(request, env) {
  const path = new URL(request.url).pathname;
  const route = path.match(/^\/(api\/)?private-workspaces(?:\/|$)/);
  if (!route) return null;
  const html = !route[1], parts = path.slice(route[0].length).split('/');
  const [workspaceId, section, reportId, action] = parts;
  const base = '/private-workspaces/' + workspaceId + '/reports';
  function reply(status, data = {}) {
    const body = status >= 400 ? { error: data.error ?? messages[status] } : data;
    return new Response(html ? workspacePage(base, body, status) : JSON.stringify(body), {
      status, headers: { ...headers, 'Content-Type': html ? 'text/html; charset=utf-8' : 'application/json' }
    });
  }
  const bucket = env.PRIVATE_WORKSPACES;
  if (!bucket || !isId(workspaceId)) return reply(404);
  const leave = !html && parts.length === 2 && section === 'membership' && request.method === 'DELETE';
  if (!leave && section !== 'reports') return reply(404);
  const collection = parts.length === 2, item = parts.length === 3 && isId(reportId);
  const list = collection && section === 'reports' && request.method === 'GET', read = item && request.method === 'GET';
  const create = collection && request.method === 'POST';
  const revoke = (item && !html && request.method === 'DELETE') ||
    (html && parts.length === 4 && isId(reportId) && action === 'revoke' && request.method === 'POST');
  if (!list && !read && !create && !revoke && !leave) return reply(404);
  if ((create || revoke || leave) && !sameOrigin(request)) return reply(403);

  try {
    const identity = await browserIdentity(request, env);
    if (!identity) return reply(401);
    const actor = identityOwnerId(identity);
    let choice;
    if (create) {
      try { choice = await selection(request, html); }
      catch (error) { return reply(error instanceof RangeError ? 413 : 400); }
      if (!choice) return reply(400);
    }
    const key = 'workspaces/' + workspaceId + '.json';
    for (let attempt = 0; attempt < 4; attempt++) {
      const object = await bucket.get(key);
      if (!object) return reply(404);
      if (!object.etag || object.size > MAX_BYTES) return reply(503);
      const state = await object.json();
      if (state?.version !== 1 || state.id !== workspaceId || ![state.grants, state.audiences, state.snapshots, state.reports].every(record)) return reply(503);
      const now = Date.now(), grant = state.grants[actor];
      if (read) {
        const report = resolveReport(state, state.reports[reportId], actor, now);
        return report ? reply(200, { report }) : reply(404);
      }
      if (!revision(grant?.revision) || grant.active === false) return reply(404);
      if (!leave && (grant.readAggregate !== true || grant.publishReports !== true)) return reply(404);
      if (list) return reply(200, options(state, actor, now));
      let id = reportId;
      if (leave) {
        const otherOwner = Object.entries(state.grants).some(([key,g]) =>
          key !== actor && g?.owner === true && g.active !== false && revision(g.revision));
        if (grant.owner === true && !otherOwner) return reply(409, { error: 'Assign another workspace owner before leaving.' });
        if (!revision(grant.revision + 1)) return reply(503);
        state.grants[actor] = { active: false, revision: grant.revision + 1 };
      } else if (revoke) {
        if (state.reports[id]?.publisher !== actor) return reply(404);
        const prior = state.reports[id];
        // Keep a bounded idempotency tombstone so a delayed create cannot undo a revocation.
        state.reports[id] = { revoked: true, publisher: actor, requestId: prior.requestId, expiresAt: prior.expiresAt };
      } else {
        const audience = state.audiences[choice.audienceId], snapshot = state.snapshots[choice.snapshotId];
        if (!label(audience?.label) || !currentReader(state, actor, audience) || !currentSnapshot(snapshot, now)) return reply(404);
        if (audience.revision !== choice.audienceRevision || snapshot.revision !== choice.snapshotRevision) return reply(409);
        const binding = { requestId: choice.requestId, publisher: actor, publisherRevision: grant.revision, audienceId: choice.audienceId,
          audienceRevision: audience.revision, snapshotId: choice.snapshotId, snapshotRevision: snapshot.revision };
        const replay = Object.entries(state.reports).find(([, r]) => r.publisher === actor && r.requestId === choice.requestId);
        if (replay) {
          const [priorId, existing] = replay;
          if (Object.entries(binding).some(([k,v]) => existing[k] !== v) || !resolveReport(state, existing, actor, now)) return reply(409);
          return created(priorId, 200);
        }
        for (const [rid, r] of Object.entries(state.reports)) if (r.expiresAt <= now) delete state.reports[rid];
        if (Object.keys(state.reports).length >= 128) return reply(429);
        id = crypto.randomUUID();
        state.reports[id] = { ...binding, expiresAt: Math.min(snapshot.expiresAt, now + 7 * DAY) };
      }
      const payload = JSON.stringify(state);
      if (new TextEncoder().encode(payload).length > MAX_BYTES) return reply(429);
      const saved = await bucket.put(key, payload, { onlyIf: { etagMatches: object.etag } });
      if (saved === null) continue;
      if (!saved?.etag) return reply(503);
      if (leave) return reply(200, { left: true });
      if (create) return created(id, 201);
      return html ? redirect(base) : reply(200, { revoked: true });
    }
    return reply(409);
  } catch { return reply(503); }

  function redirect(location) { return new Response(null, { status: 303, headers: { ...headers, Location: location } }); }
  function created(id, status) {
    const url = base + '/' + id;
    return html ? redirect(url) : reply(status, { id, url });
  }
}
