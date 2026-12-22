/* Token Horizon Workspace. Data is supplied by the authenticated route controller;
   this view never chooses a profile implicitly or reads a device over loopback. */
(function () {
  "use strict";

  const views = new WeakMap();
  const compactFormatter = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 2 });
  const integerFormatter = new Intl.NumberFormat("en");
  const moneyFormatter = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });
  const dayFormatter = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
  const timeFormatter = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });
  const esc = value => String(value == null ? "" : value).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const num = value => Number.isFinite(Number(value)) ? Math.max(0, Number(value)) : 0;
  const present = value => value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value));
  const compact = value => compactFormatter.format(num(value));
  const integer = value => integerFormatter.format(num(value));
  const money = value => num(value) > 0 ? moneyFormatter.format(num(value)) : "—";
  const paths = {
    overview: '<path d="M4 19V9m8 10V4m8 15v-7"/>',
    models: '<path d="m12 3 9 5v8l-9 5-9-5V8l9-5Zm-9 5 9 5 9-5M12 13v8"/>',
    activity: '<path d="M7 3h7l4 4v14H6V3h1Zm6 0v5h5M9 12h6m-6 4h6"/>',
    optimize: '<path d="M19 3C9 3 4 7 5 13s8 6 11 1 3-11 3-11ZM4 21 15 9m-7 5h5"/>',
    arrow: '<path d="M5 12h14m-5-5 5 5-5 5"/>',
    lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
    external: '<path d="M14 3h7v7m0-7L10 14M10 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-5"/>',
    search: '<circle cx="10" cy="10" r="6"/><path d="m15 15 5 5"/>',
    device: '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8m-4-4v4"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10v1"/>',
    folder: '<path d="M3 6h6l2 3h10v11H3V6Z"/>',
    source: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v7c0 4 16 4 16 0V5M4 12v7c0 4 16 4 16 0v-7"/>'
  };
  const icon = key => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="square" stroke-linejoin="round" aria-hidden="true">${paths[key] || paths.info}</svg>`;
  const modelLink = (m, label) => `<a class="tw-model-link" href="?view=models&amp;model=${encodeURIComponent(m.model || "")}" data-model-link data-model="${esc(m.model)}" data-provider="${esc(m.provider)}">${esc(label || m.model || "Unknown model")}</a>`;
  const provider = key => window.providerDisplay(key);
  const providerMark = (key, model = "", fallbackLabel = provider(key)) => {
    const mark = typeof window.providerLogo === "function" ? window.providerLogo(key, 25, model) : "";
    return `<span class="tw-provider-mark${mark ? " tw-provider-brand" : ""}" data-provider="${esc(key || "")}" aria-hidden="true">${mark || esc(String(fallbackLabel || "?").slice(0, 1).toUpperCase())}</span>`;
  };
  const stamp = value => {
    if (value === null || value === undefined || value === "") return NaN;
    if (typeof value === "string" && !/^\d+(\.\d+)?$/.test(value)) return Date.parse(value);
    const n = num(value);
    return n > 1e12 ? n : n > 1e8 ? n * 1000 : n * 86400000;
  };
  const dateLabel = value => {
    const date = new Date(stamp(value));
    return Number.isFinite(date.getTime()) ? dayFormatter.format(date) : "Unknown date";
  };
  const sessionTime = value => {
    const date = new Date(stamp(value));
    if (!Number.isFinite(date.getTime())) return '<span>Time not published</span>';
    return `<time datetime="${date.toISOString()}">${esc(dateLabel(value))} · ${esc(timeFormatter.format(date))}</time>`;
  };
  const relative = value => {
    if (!value) return "Update time unavailable";
    const seconds = Math.max(0, Math.floor((Date.now() - stamp(value)) / 1000));
    if (!Number.isFinite(seconds)) return "Update time unavailable";
    if (seconds < 60) return "Just published";
    if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
    if (seconds < 86400) return `${Math.floor(seconds / 3600)} hr ago`;
    return `${Math.floor(seconds / 86400)} days ago`;
  };
  const stale = entry => Number.isFinite(stamp(entry?.updatedAt)) && Date.now() - stamp(entry.updatedAt) > 86400000;
  const empty = (title, detail) => `<div class="tw-empty-panel"><p>${esc(title)}</p><span>${esc(detail)}</span></div>`;

  function profileControl(options, entry) {
    const profiles = (options.profiles || []).map(p => typeof p === "string" ? { handle: p } : p).filter(p => p && p.handle);
    const selected = entry?.handle || options.selectedHandle || "";
    const owned = options.signedIn && profiles.some(p => p.handle === selected);
    if (selected && !profiles.some(p => p.handle === selected)) profiles.unshift({ handle: selected });
    if (!profiles.length) return "";
    return `<label class="tw-profile"><span>${owned ? "Your profile" : "Published profile"}</span><select data-tw-profile aria-label="Select profile"><option value=""${!selected ? " selected" : ""}>Choose a profile</option>${profiles.map(p => `<option value="${esc(p.handle)}"${p.handle === selected ? " selected" : ""}>${esc(p.displayName || p.handle)}${p.displayName ? " · @" + esc(p.handle) : ""}</option>`).join("")}</select></label>`;
  }

  function ownsProfile(options, handle) {
    return options.signedIn && (options.profiles || []).some(p => (typeof p === "string" ? p : p.handle) === handle);
  }

  function heading(options, entry) {
    const old = stale(entry);
    const knownTime = Number.isFinite(stamp(entry?.updatedAt));
    const description = knownTime ? `Published ${new Date(stamp(entry.updatedAt)).toLocaleString()}.${old ? " This snapshot is more than 24 hours old. Its daily and weekly totals describe the period at publication." : ""}` : "The publisher did not include an update time.";
    const handle = entry?.handle || options.selectedHandle;
    const owned = ownsProfile(options, handle);
    const scope = entry ? `${owned ? "Your published usage" : "Public profile preview"} · @${esc(handle)}` : "";
    return `<header class="tw-heading"><div class="th-limb" aria-hidden="true"></div><div><h1>Workspace</h1>${scope ? `<p>${scope}</p>` : ""}</div><div class="tw-heading-controls">${entry || options.selectedHandle ? profileControl(options, entry) : ""}${entry ? `<div class="tw-source${old ? " tw-source-stale" : !knownTime ? " tw-source-unknown" : ""}" title="${esc(description)}"><i></i><span>${old ? "Historical snapshot" : "Published snapshot"}<small>${esc(relative(entry.updatedAt))}</small></span>${icon("info")}</div>` : ""}</div></header>`;
  }

  function showLoading({host, selectedHandle, accountStatus}) {
    if (!host.querySelector(".tw-loading-message")) host.innerHTML = window.workspaceLoadingHtml();
    const loader = host.querySelector(".tw-loading-message");
    const status = selectedHandle ? "snapshot-loading" : accountStatus === "profiles-loading" ? "profiles-loading" : "checking";
    loader.dataset.twState = status;
    loader.querySelector("span").textContent = selectedHandle ? `Loading @${selectedHandle}…` : status === "profiles-loading" ? "Finding your published profiles…" : "Checking sign-in…";
  }

  function publicProfileForm(options) {
    return `<form class="tw-handle-form" data-tw-open-profile><label for="tw-public-handle">Preview a public profile</label><div><span aria-hidden="true">@</span><input id="tw-public-handle" data-tw-handle name="handle" placeholder="Profile handle" aria-label="Published profile handle" autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="100" required value="${esc(options.selectedHandle || "")}"/><button class="tw-button" type="submit">Preview ${icon("arrow")}</button></div></form>`;
  }

  function onboarding(options) {
    const profiles = options.profiles || [];
    const failedSnapshot = Boolean(options.error);
    const failedAccount = Boolean(options.accountError);
    const status = failedSnapshot ? "snapshot-error" : failedAccount ? "account-error" : !options.signedIn ? "signed-out" : profiles.length ? "choose" : "empty";
    const accountLabel = options.accountProvider === "github" ? "GitHub" : "Google";
    let title, detail, actions;
    if (failedSnapshot) {
      title = `Couldn’t open @${esc(options.selectedHandle)}.`;
      detail = esc(options.error);
      actions = '<button class="tw-button tw-primary" data-tw-retry>Try again</button><button class="tw-button" data-tw-home>Your workspace</button>';
    } else if (failedAccount) {
      title = options.accountStatus === "auth-error" ? "Sign-in couldn’t be checked." : "Your profiles couldn’t load.";
      detail = `${esc(options.accountError)} No account data is shown until the check succeeds.`;
      actions = '<button class="tw-button tw-primary" data-tw-retry>Try again</button><button class="tw-button" data-tw-signin>Sign in</button>';
    } else if (!options.signedIn) {
      title = "See your usage by model";
      detail = "Sign in to review token usage, estimated costs and sessions from your linked profiles.";
      actions = '<button class="tw-button tw-primary" data-tw-signin>Sign in</button>';
    } else if (profiles.length) {
      title = "Choose a published profile.";
      detail = "These profiles are linked to your account. Select one to analyze its published usage.";
      actions = "";
    } else {
      title = "No published profiles linked yet.";
      detail = `You’re signed in with ${accountLabel}. Signing in doesn’t upload activity or link an existing profile.`;
      actions = '<a class="tw-button tw-primary" href="./docs/#leaderboard">How to publish a profile '+icon("arrow")+'</a><button class="tw-button" data-tw-retry>Check again</button>';
    }
    const choices = status === "choose" ? `<div class="tw-owned-profiles">${profiles.map(p => `<button class="tw-owned-profile" data-tw-select-owned="${esc(p.handle)}"><span><strong>${esc(p.displayName || p.handle)}</strong><small>@${esc(p.handle)}</small></span>${icon("arrow")}</button>`).join("")}</div>` : "";
    const guidance = status === "empty" ? '<div class="tw-publish-guidance"><p>Publish from Token Horizon on your device, then claim the profile with this account.</p><p>Already published? Use the account that owns the profile. If it is unclaimed, open its public profile and claim it with the original claim token. Then check again here.</p><a class="tw-text-button" href="tokenhorizon://dashboard">Open desktop app '+icon("external")+'</a></div>' : status === "signed-out" ? '<p class="tw-publish-guidance">New here? <a href="./docs/#leaderboard">See how publishing works</a>.</p>' : "";
    const preview = options.signedIn || failedAccount ? `<details class="tw-public-preview" data-tw-public-preview><summary>Preview a public profile</summary>${publicProfileForm(options)}</details>` : publicProfileForm(options);
    return `<section class="th-workspace tw-welcome">${heading(options, null)}<section class="tw-account-state" data-tw-state="${status}" aria-labelledby="tw-state-title"${failedSnapshot || failedAccount ? ' role="alert"' : ''}><h2 id="tw-state-title">${title}</h2><p>${detail}</p>${actions ? `<div class="tw-actions">${actions}</div>` : ""}${choices}${guidance}${preview}<p class="tw-account-note">${icon("lock")}Only published data appears here. Private traces stay on your device.</p></section></section>`;
  }

  function localStrip(owned = true) {
    return `${icon("device")}<div><strong>${owned ? "Local traces stay on your device" : "Your local app is separate from this preview"}</strong><p>${owned ? "Inspect full traces, plan limits, system telemetry, and inference engines in the desktop app." : "The publisher’s private traces are not shared. Opening the desktop app shows your own local activity."}</p></div><a class="tw-button" href="tokenhorizon://dashboard">Open desktop workspace ${icon("external")}</a>`;
  }

  const utcDate = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  const labelDay = day => utcDate.format(day * 1000);
  const sum = values => values.reduce((a, b) => a + b, 0);

  function breakdown(rows) {
    if (!rows.length) return '<p class="tw-data-note"></p>';
    return `<div class="tw-chart-title"><h3></h3><span></span></div>${rows.map(row => {
      const mark = ["other", "unattributed"].includes(row.key) ? icon("overview") : providerMark(row.key);
      return `<div class="tw-share" style="--series:${row.color}">${mark}<span>${esc(row.name)}</span>
        <b></b><strong></strong><div class="tw-meter"><i></i></div></div>`;
    }).join("")}`;
  }

  // Four even intervals, with whole tokens on small scales.
  function gridCeiling(peak) {
    const step = Math.max(1, peak / 4);
    const unit = 10 ** Math.floor(Math.log10(step));
    const tick = [1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find(n => n * unit >= step);
    return 4 * Math.ceil(tick * unit);
  }

  function usage(entry, period) {
    const key = { today: "Today", week: "7d", all: "All" }[period];
    const tokens = entry["tokens" + key], cost = entry["cost" + key];
    const data = window.profileUsageData(entry, { today: 1, week: 7, all: 28 }[period]);
    const start = period === "all" && data ? Math.max(0, data.totals.findIndex(value => value !== null)) : 0;
    const days = data?.days.slice(start).map((day, i) => ({ day, tokens: data.totals[start + i] })) || [];
    const rows = data?.series.map(({ provider: key, name, color, values }) => ({
      key, name, color, values: values.slice(start), total: sum(values)
    })).filter(row => row.total > 0) || [];
    const published = days.filter(d => d.tokens != null);
    const peak = Math.max(0, ...published.map(d => d.tokens));
    const range = days.length ? (days.length > 1 ? labelDay(days[0].day) + " – " : "") + labelDay(days.at(-1).day) + " UTC" : "";
    const note = period !== "all" && present(tokens) && data?.total !== num(tokens);
    const summary = `<div class="tw-summary" aria-label="Usage summary">
      <div><span>Tokens</span><strong title="${present(tokens) ? integer(tokens) : ""}">${present(tokens) ? compact(tokens) : "—"}</strong></div>
      <div><span>Estimated cost <small>USD</small></span><strong>${money(cost)}</strong></div>
      ${period === "today" && present(entry.requestsToday) ? `<div><span>Requests</span><strong>${integer(entry.requestsToday)}</strong></div>` : ""}
    </div>`;
    if (!published.length) return { html: summary + empty("No daily history published", "There are no daily records for this period.") };
    if (days.length === 1) {
      const bar = rows.map((row, i) => `<i data-series="${i}" style="flex:${row.total};background:${row.color}"></i>`).join("");
      return { html: `${summary}<section class="tw-single">
        <div class="tw-chart-title"><h3>${range}</h3><span>${integer(data.total)} tokens</span></div>
        <div data-tw-day="0" data-tokens="${data.total}" class="tw-mix">${bar}</div>
        <div class="tw-breakdown">${breakdown(rows)}</div>
        ${note ? '<p class="tw-data-note">UTC history differs from the published total.</p>' : ""}
      </section>`, days, rows };
    }
    const max = gridCeiling(peak);
    const grid = [0, 1, 2, 3, 4].map(i => `<div style="bottom:${i * 25}%"><span>${compact(i * max / 4)}</span></div>`).join("");
    const ticks = [0, 1, 2, 3, 4].map(i => Math.round(i * (days.length - 1) / 4));
    const bars = days.map(({ day, tokens }, i) => {
      const amount = tokens == null ? "Not published" : integer(tokens) + " tokens";
      const details = rows.filter(row => row.values[i]).map(row => row.name + " " + integer(row.values[i]));
      const tick = ticks.indexOf(i);
      const showDate = days.length <= 7 || tick !== -1;
      return `<button data-tw-day="${i}" ${tokens == null ? "" : `data-tokens="${tokens}"`} aria-pressed="false"
          aria-label="${esc([labelDay(day), amount, ...details].join(", "))}">
        <span class="tw-bar" style="height:${(tokens || 0) / max * 100}%;--x:${(i + .5) * 100 / days.length}cqi">
          <b>${tokens == null ? "–" : compact(tokens)}</b>
          <span class="tw-stack" style="--delay:${Math.round(200 * i / days.length)}ms">
            ${rows.map((row, j) => row.values[i] ? `<i data-series="${j}" style="flex:${row.values[i]};background:${row.color}"></i>` : "").join("")}
          </span>
        </span>${showDate ? `<span class="tw-tick${tick === 1 || tick === 3 ? " tw-minor" : ""}">${days.length <= 7 ? new Date(day * 1000).getUTCDate() : labelDay(day)}</span>` : ""}
      </button>`;
    }).join("");
    const caption = [range, published.length < days.length ? `${published.length} of ${days.length} days published` : "", note ? "UTC history differs from the published total" : ""].filter(Boolean).join(" · ");
    const html = `${summary}<div class="tw-analytics">
      <div><div class="tw-chart-title"><h3>${period === "all" ? "Recent history" : "Token usage"}</h3><span>${caption}</span></div>
        <div class="tw-chart${days.length > 7 ? " tw-dense" : ""}" role="group" aria-label="Daily tokens in UTC">
          <div class="tw-grid" aria-hidden="true">${grid}</div>
          <span class="tw-cursor" aria-hidden="true"></span>${bars}
        </div>
      </div><div class="tw-breakdown">${breakdown(rows)}</div></div>`;
    return { html, days, rows };
  }

  function renderUsage(host, entry, period) {
    const { html, days, rows } = usage(entry, period);
    const target = host.querySelector(".tw-usage");
    target.innerHTML = html;
    if (!days) return;

    const chart = target.querySelector(".tw-chart");
    const buttons = [...target.querySelectorAll("[data-tw-day]")];
    const panel = target.querySelector(".tw-breakdown");
    const shares = [...panel.querySelectorAll(".tw-share")];
    const total = sum(days.map(day => day.tokens));
    function updateShares(index) {
      const day = days[index];
      const tokens = day ? day.tokens : total;
      if (!rows.length) {
        panel.firstElementChild.textContent = tokens == null ? "No data" : "No tokens reported";
        return;
      }
      panel.querySelector("h3").textContent = day ? labelDay(day.day) : "Providers";
      panel.querySelector(".tw-chart-title span").textContent = tokens == null ? "No data" : integer(tokens) + " tokens";
      shares.forEach((share, i) => {
        const count = day ? rows[i].values[index] ?? 0 : rows[i].total;
        const fraction = tokens ? count / tokens : 0;
        const amount = share.querySelector("b");
        amount.textContent = tokens == null ? "—" : compact(count);
        if (tokens == null) amount.removeAttribute("title");
        else amount.title = integer(count) + " tokens";
        share.querySelector("strong").textContent = tokens ? (fraction > 0 && fraction < .01 ? "<1" : Math.round(fraction * 100)) + "%" : "—";
        share.querySelector(".tw-meter i").style.transform = `scaleX(${fraction})`;
      });
    }
    updateShares(-1);

    // Follow one provider across the entire stack without changing the scale.
    shares.forEach((share, i) => {
      const segments = target.querySelectorAll(`[data-series="${i}"]`);
      function highlight(active) {
        target.classList.toggle("tw-tracing", active);
        segments.forEach(segment => segment.classList.toggle("tw-traced", active));
      }
      share.onpointerenter = event => { if (event.pointerType === "mouse") highlight(true); };
      share.onpointerleave = () => highlight(false);
    });
    if (!chart) return;
    const cursor = chart.querySelector(".tw-cursor");
    cursor.style.width = 100 / days.length + "%";
    let pinned = -1, active = -1;
    function show(index) {
      if (active === index) return;
      buttons[active]?.classList.remove("tw-highlight");
      active = index;
      chart.classList.toggle("tw-inspecting", index !== -1);
      if (index !== -1) {
        buttons[index].classList.add("tw-highlight");
        cursor.style.transform = `translateX(${index * 100}%)`;
      }
      updateShares(index);
    }
    function pin(index) {
      buttons[pinned]?.setAttribute("aria-pressed", "false");
      pinned = index;
      buttons[index]?.setAttribute("aria-pressed", "true");
      show(index);
    }
    buttons.forEach((button, i) => {
      button.onpointerenter = event => { if (event.pointerType === "mouse" && pinned === -1) show(i); };
      button.onfocus = () => { if (pinned === -1) show(i); else if (button.matches(":focus-visible")) pin(i); };
      button.onclick = () => {
        const next = pinned === i ? -1 : i;
        button.focus({ preventScroll: true });
        pin(next);
      };
      button.onkeydown = event => {
        if (event.key === "Escape") pin(-1);
        if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
          event.preventDefault();
          buttons[i + (event.key === "ArrowRight" ? 1 : -1)]?.focus({ preventScroll: true });
        }
      };
    });
    // A 28-day plot can be only nine pixels per day. Capture a horizontal
    // drag on the plot so releasing it doesn't also click the starting day.
    chart.onpointerdown = start => {
      if (start.pointerType !== "touch" || !start.isPrimary) return;
      const { left, width } = chart.getBoundingClientRect();
      chart.onpointermove = event => {
        if (event.pointerId !== start.pointerId) return;
        if (!chart.hasPointerCapture(event.pointerId)) {
          if (Math.abs(event.clientX - start.clientX) < 6) return;
          chart.setPointerCapture(event.pointerId);
        }
        const index = Math.floor((event.clientX - left) / width * days.length);
        pin(Math.max(0, Math.min(index, days.length - 1)));
      };
    };
    chart.onpointerup = chart.onpointercancel = () => { chart.onpointermove = null; };
    chart.onpointerleave = () => show(pinned);
    chart.onfocusout = event => { if (!chart.contains(event.relatedTarget)) pin(-1); };
  }

  function totals(entry) {
    const models = entry.breakdown?.models;
    const counts = [["Requests", entry.requestsAll], ["Active models", models?.filter(m => num(m.tokensAll) > 0).length],
      ["Input tokens", entry.inputTokensAll], ["Output tokens", entry.outputTokensAll], ["Cache reads", null], ["Cache writes", null]];
    return `<section class="tw-totals"><h2>All time</h2><dl>${counts.map(([label, value]) => `<div><dt>${label}</dt><dd>${present(value) ? integer(value) : "Not published"}</dd></div>`).join("")}</dl></section>`;
  }


  function opportunities(entry) {
    const models = entry.breakdown?.models || [];
    const cost = sum(models.map(m => num(m.costAll)));
    const top = models.reduce((best, m) => !best || num(m.costAll) > num(best.costAll) ? m : best, null);
    const largest = entry.breakdown?.sessions?.reduce((best, s) => num(s.tokens) > num(best?.tokens) ? s : best, null);
    return `<section class="tw-panel tw-opportunities">
      <div class="tw-panel-heading"><h2>Where to look first</h2></div>
      ${top?.model ? `<article class="tw-opportunity">${providerMark(top.provider, top.model)}
        <div><h3>${esc(top.model)}</h3>
          <p>${cost ? `${money(top.costAll)} of ${money(cost)} in published model costs (${Math.round(num(top.costAll) / cost * 100)}% all time).` : "No model cost estimates published."}</p>
          ${modelLink(top, "Compare listings →")}</div>
        <button class="tw-text-button" data-tw-jump="models">Review model costs →</button></article>` : ""}
      ${largest ? `<article class="tw-opportunity">${icon("activity")}
        <div><h3>Largest published session</h3><p>${integer(largest.tokens)} tokens · ${esc(dateLabel(largest.at))}</p></div>
        <button class="tw-text-button" data-tw-jump="activity">View sessions →</button></article>` : ""}
      ${!top?.model && !largest ? empty("No models or sessions published", "Publish either breakdown to review the largest contributors.") : ""}
      <div class="tw-method-note">No savings are assumed. Check task quality, subscription coverage and cache reuse before switching models.</div>
    </section>`;
  }


  function modelsPanel(entry, state, expanded) {
    return `<section class="tw-panel tw-models"><div class="tw-panel-heading"><div><h2>Model activity</h2><span>All time · ${integer((entry.breakdown?.models || []).length)} published models</span></div>${!expanded ? '<button class="tw-text-button" data-tw-jump="models">View all →</button>' : '<a class="tw-text-button" href="?view=models" data-models-all>Model directory ↗</a>'}</div>${expanded ? `<div class="tw-table-controls"><label class="tw-search">${icon("search")}<input type="search" data-tw-search placeholder="Search models or providers" aria-label="Search published models" value="${esc(state.search)}" /></label><label class="tw-sort">Sort by<select data-tw-sort aria-label="Sort published models"><option value="tokens"${state.sort === "tokens" ? " selected" : ""}>Token usage</option><option value="cost"${state.sort === "cost" ? " selected" : ""}>Estimated cost</option><option value="requests"${state.sort === "requests" ? " selected" : ""}>Requests</option><option value="name"${state.sort === "name" ? " selected" : ""}>Model name</option></select></label></div>` : ""}<div data-tw-model-table>${modelTable(entry, state, expanded)}</div></section>`;
  }

  function modelTable(entry, state, expanded) {
    const all = entry.breakdown?.models || [];
    const query = expanded ? state.search.toLowerCase().trim() : "";
    const filtered = all.filter(m => !query || `${m.model} ${provider(m.provider)}`.toLowerCase().includes(query));
    const sort = expanded ? state.sort : "tokens";
    filtered.sort((a, b) => sort === "name" ? String(a.model).localeCompare(String(b.model)) : sort === "cost" ? num(b.costAll) - num(a.costAll) : sort === "requests" ? num(b.requests) - num(a.requests) : num(b.tokensAll) - num(a.tokensAll));
    const limit = expanded ? state.modelLimit : 6;
    const rows = filtered.slice(0, limit);
    if (!rows.length) return empty(query ? "No matching models" : "No model breakdown published", query ? "Try another model or provider name." : "Publish model activity from the desktop app to see costs and token splits here.");
    const columns = [
      { label: "Tokens", value: m => present(m.tokensAll) ? compact(m.tokensAll) : "—" },
      { label: "Est. cost", value: m => money(m.costAll) }
    ];
    if (expanded) columns.push(
      { label: "Input", value: m => present(m.inputTokens) ? compact(m.inputTokens) : "—" },
      { label: "Output", value: m => present(m.outputTokens) ? compact(m.outputTokens) : "—" },
      { label: "Requests", value: m => present(m.requests) ? integer(m.requests) : "—" }
    );
    return `<div class="tw-table-scroll" role="region" aria-label="Published model usage" tabindex="0">
      <table class="tw-table${expanded ? " tw-detail-table" : ""}">
        <thead><tr><th scope="col">Model</th>${columns.map(c => `<th scope="col" class="tw-numeric">${c.label}</th>`).join("")}</tr></thead>
        <tbody>${rows.map(m => `<tr>
          <td><div class="tw-model-name">${providerMark(m.provider, m.model)}<div>${modelLink(m)}<small>${esc(provider(m.provider))}</small></div></div></td>
          ${columns.map(c => `<td class="tw-numeric" data-label="${c.label}">${c.value(m)}</td>`).join("")}
        </tr>`).join("")}</tbody>
      </table>
    </div>${expanded ? `<div class="tw-table-foot"><span role="status">${integer(Math.min(limit, filtered.length))} of ${integer(filtered.length)} models${query ? " match your search" : ""}</span>${filtered.length > limit ? '<button class="tw-text-button" data-tw-more>Show more models</button>' : '<span>Costs in USD · published estimates</span>'}</div>` : ""}`;
  }

  function sessionsPanel(entry, expanded) {
    const sessions = [...(entry.breakdown?.sessions || [])].sort((a, b) => num(b.at) - num(a.at)).slice(0, expanded ? 100 : 5);
    return `<section class="tw-panel tw-sessions"><div class="tw-panel-heading"><div><h2>Recent sessions</h2><span>Local time</span></div>${!expanded ? '<button class="tw-text-button" data-tw-jump="activity">View all →</button>' : `<span class="tw-label">${integer(sessions.length)} sessions</span>`}</div>${sessions.length ? `<div class="tw-table-scroll" role="region" aria-label="Published sessions" tabindex="0"><table class="tw-table"><thead><tr><th scope="col">Session</th><th scope="col" class="tw-numeric">Tokens</th><th scope="col" class="tw-numeric">Cost</th></tr></thead><tbody>${sessions.map(s => `<tr><td><div class="tw-session-title">${s.title ? esc(s.title) : icon("lock") + '<span>Private session</span>'}</div><div class="tw-session-meta">${sessionTime(s.at)}${s.model ? modelLink(s) : esc(provider(s.provider))}</div></td><td class="tw-numeric">${compact(s.tokens)}</td><td class="tw-numeric ${num(s.cost) ? "" : "tw-cell-unavailable"}">${money(s.cost)}</td></tr>`).join("")}</tbody></table></div>` : empty("No session metadata published", "Sessions appear after your desktop app publishes them. Private titles remain private.")}<div class="tw-method-note">${icon("lock")}Prompts and traces stay on the publisher’s device.</div></section>`;
  }

  function projectsPanel(entry) {
    const projects = [...(entry.breakdown?.projects || [])].sort((a, b) => num(b.tokens) - num(a.tokens)).slice(0, 20);
    const max = Math.max(1, ...projects.map(p => num(p.tokens)));
    return `<section class="tw-panel"><div class="tw-panel-heading"><h2>${icon("folder")}Projects</h2><span class="tw-label">Published totals</span></div>${projects.length ? `<div class="tw-projects">${projects.map(p => `<div class="tw-project"><div><strong>${esc(p.project || "Unnamed project")}</strong><span>${compact(p.tokens)} tokens · ${money(p.cost)}</span></div><div class="tw-meter"><i style="width:${num(p.tokens) / max * 100}%"></i></div><small>${present(p.sessions) ? integer(p.sessions) + " sessions" : "Session count not published"}</small></div>`).join("")}</div>` : empty("No project breakdown published", "Project totals appear when included in your desktop snapshot.")}</section>`;
  }

  function sourcesPanel(entry) {
    const tools = [...(entry.breakdown?.tools || [])].sort((a, b) => num(b.tokensAll) - num(a.tokensAll));
    return `<section class="tw-panel"><div class="tw-panel-heading"><h2>${icon("source")}Capture sources</h2><span class="tw-label">All time</span></div>${tools.length ? `<div class="tw-sources">${tools.map(tool => `<div>${providerMark(tool.tool, "", tool.tool || "?")}<strong>${esc(tool.tool || "Unknown source")}</strong><span>${compact(tool.tokensAll)} tokens</span></div>`).join("")}</div>` : empty("Source breakdown not published", "The desktop app shows the tools and providers behind each local usage record.")}</section>`;
  }

  function wireIdentity(view) {
    const { host } = view.options;
    host.querySelector("[data-tw-profile]")?.addEventListener("change", event => view.options.onSelect?.(event.target.value));
    host.querySelector("[data-tw-signin]")?.addEventListener("click", () => view.options.onSignIn?.());
    host.querySelector("[data-tw-home]")?.addEventListener("click", () => view.options.onHome?.());
    host.querySelector("[data-tw-retry]")?.addEventListener("click", () => view.options.onRetry?.());
  }

  // Ownership can resolve after the public snapshot. Keep the active chart,
  // search field and keyboard focus in place while the account controls settle.
  function updateIdentity(view, entry) {
    const { options } = view;
    const owned = ownsProfile(options, entry.handle || options.selectedHandle);
    options.host.querySelector(".tw-identity").innerHTML = `${heading(options, entry)}
        ${options.accountError ? '<div class="tw-alert" role="status">Account profiles couldn’t be checked. This public snapshot is still available.<button class="tw-text-button" data-tw-retry>Retry account check</button></div>' : ""}
        ${owned ? "" : `<div class="tw-preview-scope"><span>Only published data is visible.</span><button class="tw-text-button" data-tw-home>Your workspace ${icon("arrow")}</button></div>`}`;
    options.host.querySelector(".tw-local-strip").innerHTML = localStrip(owned);
    wireIdentity(view);
  }

  const snapshotEntry = snapshot => snapshot?.entry || snapshot?.profile?.entry || snapshot?.profile || snapshot;

  function draw(view) {
    const { options, state } = view;
    const host = options.host;
    const response = options.entry || {};
    const rawEntry = snapshotEntry(options.entry);
    // The profile API may supply exact totals accumulated from published model
    // rows when older publishers omitted the matching entry-level fields.
    const entry = rawEntry && { ...rawEntry,
      inputTokensAll: response.inputTokensAll ?? rawEntry.inputTokensAll,
      outputTokensAll: response.outputTokensAll ?? rawEntry.outputTokensAll,
      requestsAll: response.requestsAll ?? rawEntry.requestsAll,
      requestsToday: response.requestsToday ?? rawEntry.requestsToday
    };
    if (options.loading && !entry) showLoading(options);
    else if (!entry) host.innerHTML = onboarding(options);
    else {
      const tabs = [["overview", "Overview"], ["models", "Models & costs"], ["activity", "Activity"], ["optimize", "Optimize"]];
      const periods = [["today", stale(entry) ? "Snapshot day" : "Today"], ["week", "7 days"], ["all", "All time"]];
      const overview = state.tab === "overview";
      const content = {
        overview: () => `<div class="tw-usage"></div><div class="tw-overview-grid">${modelsPanel(entry, state, false)}${sessionsPanel(entry, false)}</div>${totals(entry)}`,
        models: () => `${modelsPanel(entry, state, true)}<p class="tw-data-note">Input and output are reported separately. Check cache usage in the desktop app.</p>`,
        activity: () => `${sessionsPanel(entry, true)}<div class="tw-overview-grid">${projectsPanel(entry)}${sourcesPanel(entry)}</div>`,
        optimize: () => opportunities(entry)
      };
      host.innerHTML = `<section class="th-workspace">
        <div class="tw-identity"></div>
        <div class="tw-toolbar">
          <nav class="tw-tabs" aria-label="Workspace sections">${tabs.map(([key, label]) => `<button data-tw-tab="${key}"${key === state.tab ? ' aria-current="page" class="active"' : ""}>${icon(key)}${label}</button>`).join("")}</nav>
          ${overview ? `<div class="tw-period" role="group" aria-label="Summary period">${periods.map(([key, label]) => `<button data-tw-period="${key}" aria-pressed="${key === state.period}">${label}</button>`).join("")}</div>` : ""}
        </div>
        ${content[state.tab]()}
        <p class="tw-cost-note">Costs are estimates in USD. A dash can mean zero, hidden, or unavailable.</p>
        <aside class="tw-local-strip"></aside>
        <footer class="tw-footnote">Viewing @${esc(entry.handle || options.selectedHandle)}${options.loading ? ' <span role="status">· Refreshing…</span>' : ""}<span>Private data stays local</span></footer>
      </section>`;
      updateIdentity(view, entry);
      if (overview) renderUsage(host, entry, state.period);
    }

    wire(view, entry);
    const selectedTab = host.querySelector(`[data-tw-tab="${state.tab}"]`);
    if (selectedTab) {
      const strip = selectedTab.parentElement;
      const bounds = selectedTab.getBoundingClientRect(), viewport = strip.getBoundingClientRect();
      if (bounds.left < viewport.left) strip.scrollLeft += bounds.left - viewport.left;
      else if (bounds.right > viewport.right) strip.scrollLeft += bounds.right - viewport.right;
    }
  }

  function wire(view, entry) {
    const { host } = view.options;
    if (!entry) wireIdentity(view);
    host.querySelectorAll("[data-tw-select-owned]").forEach(button => button.addEventListener("click", () => view.options.onSelect?.(button.dataset.twSelectOwned)));
    host.querySelector("[data-tw-open-profile]")?.addEventListener("submit", event => {
      event.preventDefault();
      const input = host.querySelector("[data-tw-handle]");
      const handle = input.value.trim().replace(/^@/, "");
      if (handle) view.options.onSelect?.(handle);
      else input.focus();
    });
    host.querySelectorAll("[data-tw-tab], [data-tw-jump]").forEach(button => button.addEventListener("click", () => {
      const tab = button.dataset.twTab || button.dataset.twJump;
      if (view.state.tab === tab) return;
      view.state.tab = tab;
      draw(view);
      host.querySelector(`[data-tw-tab="${view.state.tab}"]`)?.focus({ preventScroll: true });
    }));
    const periods = host.querySelectorAll("[data-tw-period]");
    periods.forEach(button => button.addEventListener("click", () => {
      if (view.state.period === button.dataset.twPeriod) return;
      view.state.period = button.dataset.twPeriod;
      periods.forEach(item => item.setAttribute("aria-pressed", String(item === button)));
      renderUsage(host, entry, view.state.period);
    }));
    const refreshTable = () => {
      const target = host.querySelector("[data-tw-model-table]");
      if (!target) return;
      target.innerHTML = modelTable(entry, view.state, true);
      target.querySelector("[data-tw-more]")?.addEventListener("click", () => { view.state.modelLimit += 50; refreshTable(); });
    };
    host.querySelector("[data-tw-search]")?.addEventListener("input", event => { view.state.search = event.target.value; view.state.modelLimit = 50; refreshTable(); });
    host.querySelector("[data-tw-sort]")?.addEventListener("change", event => { view.state.sort = event.target.value; refreshTable(); });
    host.querySelector("[data-tw-more]")?.addEventListener("click", () => { view.state.modelLimit += 50; refreshTable(); });
  }

  function render(options) {
    if (!options?.host) throw new Error("Workspace render requires a host element");
    let view = views.get(options.host);
    if (!view) { view = { options, state: { tab: options.initialTab || "overview", period: "week", search: "", sort: "tokens", modelLimit: 50 } }; views.set(options.host, view); }
    if (view.options.selectedHandle !== options.selectedHandle) { view.state.search = ""; view.state.modelLimit = 50; }
    if (view.options.initialTab !== options.initialTab) view.state.tab = options.initialTab || "overview";
    const sameSnapshot = options.entry && view.options.entry === options.entry &&
      view.options.initialTab === options.initialTab && view.options.selectedHandle === options.selectedHandle;
    view.options = options;
    if (sameSnapshot && options.host.querySelector(".tw-identity")) {
      updateIdentity(view, snapshotEntry(options.entry));
    } else draw(view);
  }

  window.TokenHorizonWorkspace = { render };
})();
