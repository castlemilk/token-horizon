const escape = value => String(value).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[c]);
const date = millis => new Date(millis).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
const tokens = new Intl.NumberFormat('en').format;

function picker(name, title, items) {
  return '<label>' + title + '<select name="' + name + '" required><option value="">Choose ' + title.toLowerCase() + '</option>' +
    items.map(item => '<option value="' + escape(item.id + '/' + item.revision) + '">' + escape(item.label) + '</option>').join('') +
    '</select></label>';
}

function publisherPage(base, data) {
  const form = data.snapshots.length && data.audiences.length
    ? '<form method="post" action="' + base + '"><input type="hidden" name="requestId" value="' + crypto.randomUUID() + '">' +
      picker('snapshot', 'Usage period', data.snapshots) + picker('audience', 'Audience', data.audiences) +
      '<button>Create report link</button></form>'
    : '<p>' + (!data.snapshots.length ? 'No eligible usage periods are available. ' : '') +
      (!data.audiences.length ? 'No report audiences are available.' : '') + '</p>';
  const reports = data.reports.map(r => '<li><div><a href="' + base + '/' + escape(r.id) + '">' + escape(r.audience) +
    '</a><small>Expires ' + date(r.expiresAt) + '</small></div><form method="post" action="' + base + '/' +
    escape(r.id) + '/revoke"><button>Revoke</button></form></li>').join('');
  return form + (reports ? '<h2>Your active links</h2><ul>' + reports + '</ul>' : '');
}

function reportPage(r) {
  return '<p>' + escape(r.audience) + ' · ' + date(r.fromHour * 1000) + ' to ' + date(r.untilHour * 1000) + '</p>' +
    '<dl><dt>Input tokens</dt><dd>' + tokens(r.inputTokens) + '</dd><dt>Output tokens</dt><dd>' + tokens(r.outputTokens) +
    '</dd><dt>Total tokens</dt><dd>' + tokens(r.inputTokens + r.outputTokens) + '</dd></dl><small>Link expires ' + date(r.expiresAt) +
    '. Share this page URL with the selected audience.</small>';
}

export function workspacePage(base, data, status) {
  const title = data.report ? 'Workspace usage report' : 'Workspace reports';
  let body;
  if (data.error) body = '<p>' + escape(data.error) + '</p>' + (status === 401 ? '<a href="/login/">Sign in</a><p>After signing in, reopen your report link.</p>' : '');
  else body = data.report ? reportPage(data.report) : publisherPage(base, data);
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<title>' + title + ' · Token Horizon</title><style>' +
    ':root{color-scheme:light dark;font-family:Inter,system-ui,sans-serif}body{margin:0}main{max-width:40rem;margin:8vh auto;padding:0 1.25rem}' +
    'h1{font-size:clamp(1.75rem,6vw,2.5rem)}h2{margin-top:2.5rem}label,small{display:block}select,button{font:inherit;padding:.55rem .8rem}' +
    'select{display:block;margin:.4rem 0 1.25rem;max-width:100%}ul{padding:0}li,dl{border-block-start:1px solid GrayText}li{display:flex;gap:1em;align-items:center;justify-content:space-between;padding:1rem 0}' +
    'dl{display:grid;grid-template-columns:1fr auto;padding:1rem 0;gap:.8rem}dd{margin:0;font-variant-numeric:tabular-nums}small{margin-top:.4rem}' +
    '</style></head><body><main><h1>' + title + '</h1>' + body + '</main></body></html>';
}
