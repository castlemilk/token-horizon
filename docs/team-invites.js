/* Team invitations / Quiet Precision.
   Controllers own authentication and persistence. This module only paints data
   supplied by the controller and responds to deliberate user actions. */
(function () {
  "use strict";

  const pageViews = new WeakMap();
  let currentManager = null;
  let sequence = 0;
  const esc = value => String(value == null ? "" : value).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const displayName = value => esc(value).replace(/([a-z0-9])(?=[A-Z])/g, "$1<wbr>");
  const paths = {
    close: '<path d="m6 6 12 12M18 6 6 18"/>',
    copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V4H4v12h4"/>',
    share: '<path d="M12 15V3m-4 4 4-4 4 4M5 11v10h14V11"/>',
    arrow: '<path d="M5 12h14m-5-5 5 5-5 5"/>',
    chevron: '<path d="m9 5 7 7-7 7"/>',
    check: '<path d="m5 12 4 4L19 6"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    people: '<circle cx="9" cy="7" r="3"/><path d="M3 21v-4a6 6 0 0 1 12 0v4m2-17a3 3 0 0 1 0 6m1 4a5 5 0 0 1 3 4v3"/>',
    link: '<path d="m9 15 6-6m-6-3 2-2a5 5 0 0 1 7 7l-2 2M8 11l-2 2a5 5 0 0 0 7 7l2-2"/>',
    shield: '<path d="m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6l8-3Z"/><path d="m8 12 3 3 5-6"/>',
    retry: '<path d="M20 7a9 9 0 1 0 1 9M20 3v5h-5"/>'
  };
  const icon = name => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || paths.people}</svg>`;
  const getState = options => options.state || options;
  const memberLabel = team => {
    const count = team?.memberCount;
    if (!/^\d+$/.test(String(count)) || !Number.isSafeInteger(Number(count))) return "";
    return `${Number(count).toLocaleString()} ${Number(count) === 1 ? "member" : "members"}`;
  };
  const teamShare = (allocation, id) => {
    if (allocation?.mode === "all") return 100;
    const value = allocation?.percentages?.[id];
    return allocation?.mode === "split" && Number.isInteger(value) && value >= 0 && value <= 100 ? value : null;
  };
  const dateOf = value => {
    if (value === null || value === undefined || value === "") return null;
    const numeric = typeof value === "number" || /^\d+$/.test(String(value));
    // Modern Unix seconds use at most 11 digits. Twelve-digit values can be
    // millisecond timestamps from before September 2001.
    const date = new Date(numeric ? Number(value) * (Math.abs(Number(value)) < 1e11 ? 1000 : 1) : value);
    return Number.isFinite(date.getTime()) ? date : null;
  };
  const deadline = (date, prefix = "") => {
    if (!date) return '<span class="ti-expiry">Expiry unavailable</span>';
    const label = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric",
      hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(date);
    return `<time class="ti-expiry" datetime="${date.toISOString()}">${esc(prefix + label)}</time>`;
  };
  function repaintAtExpiry(view, invites) {
    clearTimeout(view.expiryTimer);
    const now = Date.now();
    let next = Infinity;
    for (const invite of invites) {
      if (!invite || invite.revoked) continue;
      const time = dateOf(invite.expiresAt)?.getTime();
      if (time > now && time < next) next = time;
    }
    // Browser timers accept a signed 32-bit delay. Invitations may last 30 days.
    if (next < Infinity) view.expiryTimer = setTimeout(view.paint, Math.min(next - now, 2147483647));
  }
  const safeLink = value => {
    try {
      const url = new URL(String(value || ""), location.origin);
      return /^https?:$/.test(url.protocol) && value ? url.href : "";
    } catch (_) { return ""; }
  };
  const teamMonogram = value => {
    const words = String(value ?? "").match(/[\p{L}\p{N}]+/gu) || [];
    const letters = (words.length > 1 ? words.slice(0, 2).map(word => Array.from(word)[0]).join("") : Array.from(words[0] || "").slice(0, 2).join("")).toUpperCase();
    return /^[A-Z0-9À-ž]{1,2}$/.test(letters) ? letters : "TH";
  };
  const teamIcon = team => {
    const path = String(team?.logoUrl || "");
    return /^\/api\/team\/[a-f0-9]{32}\/logo(?:\?[^\s]*)?$/.test(path)
      ? `<img src="${esc(path)}" alt="" width="72" height="72"/>`
      : `<span class="ti-team-monogram">${esc(teamMonogram(team?.name))}</span>`;
  };
  function brandingMarkup(team, owner, disabled) {
    const id = String(team?.id || "");
    if (!/^[a-f0-9]{32}$/.test(id)) return "";
    const url = location.origin + "/t/" + id;
    const count = memberLabel(team);
    return `<details class="ti-setting ti-team-share" data-ti-section="profile">
      <summary data-ti-disclosure="profile">Share team profile ${icon("chevron")}</summary>
      <div class="ti-setting-body">
        <p>Anyone can view this public page. Joining requires an invitation.</p>
        <img class="ti-team-share-preview" src="/api/og/team/${id}.png?v=${encodeURIComponent(team.logoUpdatedAt || "0")}"
          alt="${esc(team.name)} public team preview${count ? ' with ' + count : ''}" loading="lazy" width="1200" height="630"/>
        <div class="ti-link-control"><input data-ti-public-url aria-label="Public team profile link" value="${esc(url)}" readonly/>
          <button type="button" class="ti-button" data-ti-copy-public${disabled}>${icon("copy")}Copy profile link</button></div>
        <p class="ti-link-feedback" data-ti-feedback role="status"></p>
        <a class="ti-text-button" href="/t/${id}">View team page ${icon("arrow")}</a>
      </div>
    </details>${owner ? `<details class="ti-setting" data-ti-section="icon">
      <summary data-ti-disclosure="icon">Team icon ${icon("chevron")}</summary>
      <div class="ti-logo-editor"><div class="ti-logo-preview">${teamIcon(team)}</div>
        <div><p>Shown on the team page and its share preview.</p>
          <label class="ti-text-button ti-upload-label">${icon("plus")}${team.logoUrl ? "Change team icon" : "Upload team icon"}
            <input type="file" data-ti-logo accept="image/png,image/jpeg,image/webp" aria-label="${team.logoUrl ? "Change" : "Upload"} team icon"${disabled}/></label>
          ${team.logoUrl ? `<button type="button" class="ti-text-button" data-ti-logo-clear${disabled}>Remove icon</button>` : ""}
          <small>PNG, JPG or WebP · fitted to a square</small></div>
      </div>
    </details>` : ""}`;
  }

  function alertMarkup(state, localError, retry) {
    const error = state.error || localError;
    if (!error) return "";
    return `<div class="ti-error" role="alert"><span>${esc(typeof error === "string" ? error : error.message || "That didn’t work. Try again.")}</span>${retry ? `<button type="button" class="ti-text-button" data-ti-retry>${icon("retry")}Try again</button>` : ""}</div>`;
  }

  function skeleton(message) {
    return `<p class="ti-loading" role="status">${esc(message)}</p><div class="ti-skeleton" aria-hidden="true"><span></span><span></span></div>`;
  }

  function evenSplit(teamIds) {
    const base = Math.floor(100 / teamIds.length), extra = 100 % teamIds.length;
    return Object.fromEntries(teamIds.map((id, i) => [id, base + (i < extra ? 1 : 0)]));
  }

  function allocationMarkup(view, state, teams, disabled) {
    const saved = state.allocation;
    const draft = view.allocationDraft ||= { revision: saved.revision, mode: saved.mode,
      percentages: { ...(saved.percentages || evenSplit(teams.map(team => team.id))) } };
    const split = draft.mode === "split";
    const warningId = `ti-budget-warning-${view.id}`;
    return `<section class="ti-manager-content ti-allocation" aria-labelledby="ti-manager-title-${view.id}">
      <div class="ti-allocation-nav">
        <button type="button" class="ti-text-button" data-ti-back-teams${disabled}>${icon("arrow")}Back to teams</button>
        <button type="button" class="ti-close" data-ti-close aria-label="Close usage allocation">${icon("close")}</button>
      </div>
      <header><h2 id="ti-manager-title-${view.id}">Usage allocation</h2>
        <p>Shares apply to past and future usage from your published profiles.</p></header>
      <form data-ti-allocation-form>
        <fieldset class="ti-allocation-modes"${disabled}><legend>Allocation method</legend>
          <div class="ti-mode-options">
            <label><input type="radio" name="allocationMode" value="all"${split ? "" : " checked"}>Full usage for every team</label>
            <label><input type="radio" name="allocationMode" value="split"${split ? " checked" : ""}>Custom split</label>
          </div>
        </fieldset>
        <div data-ti-shares${split ? "" : " hidden"}>
          <div class="ti-budget" data-ti-balance role="status" aria-atomic="true">
            <div class="ti-budget-numbers">
              <span><strong data-ti-allocated></strong> allocated</span>
              <span data-ti-remainder-label><b data-ti-remainder></b> outside team totals</span>
            </div>
            <div class="ti-budget-track" data-ti-track aria-hidden="true">
              ${teams.map((_, i) => `<i class="ti-share-tone-${i % 4}" data-ti-segment></i>`).join("")}
              <i class="ti-budget-outside" data-ti-tail></i>
            </div>
            <p id="${warningId}" class="ti-budget-warning" data-ti-warning hidden></p>
          </div>
          <div class="ti-share-heading"><h3>Team shares</h3><button type="button" class="ti-text-button" data-ti-even${disabled}>Split evenly</button></div>
          ${teams.map((team, i) => `<label class="ti-share-row">
            <span class="ti-share-name"><i class="ti-share-key ti-share-tone-${i % 4}" aria-hidden="true"></i><bdi>${esc(team.name)}</bdi><span class="ti-sr-only"> share in percent</span></span>
            <span class="ti-share-control"><input type="number" data-ti-percent="${esc(team.id)}" min="0" max="100" step="1" inputmode="numeric" required value="${esc(draft.percentages[team.id] ?? 0)}"${!split || disabled ? " disabled" : ""}><span aria-hidden="true">%</span></span>
          </label>`).join("")}
        </div>
        <div class="ti-full-allocation" data-ti-full-note${split ? " hidden" : ""}>
          <div class="ti-budget-numbers"><span><strong>100%</strong> per team</span></div>
          <p>The community total counts your published usage once.</p>
          <ul class="ti-full-teams" aria-label="Teams receiving full usage">
            ${teams.map(team => `<li><bdi>${esc(team.name)}</bdi></li>`).join("")}
          </ul>
        </div>
        ${alertMarkup(state, view.localError, false)}
        ${view.conflict ? `<button type="button" class="ti-text-button" data-ti-reload${disabled}>Reload allocation</button>` : ""}
        <footer class="ti-allocation-footer">
          <p class="ti-status" data-ti-draft-status role="status" tabindex="-1"></p>
          <button type="submit" class="ti-button ti-primary" data-ti-save${disabled}>Save allocation</button>
        </footer>
      </form></section>`;
  }

  function bindAllocation(view) {
    const host = view.dialog, form = host.querySelector('[data-ti-allocation-form]');
    if (!form) return;
    const draft = view.allocationDraft, inputs = [...form.querySelectorAll('[data-ti-percent]')];
    const saved = getState(view.options).allocation;
    const segments = [...form.querySelectorAll('[data-ti-segment]')];
    const warning = form.querySelector('[data-ti-warning]');
    const status = form.querySelector('[data-ti-draft-status]');
    const save = form.querySelector('[data-ti-save]');
    const update = () => {
      const split = draft.mode === 'split';
      const busy = !!(view.busy || getState(view.options).loading);
      form.querySelector('[data-ti-shares]').hidden = !split;
      form.querySelector('[data-ti-full-note]').hidden = split;
      const values = inputs.map(input => input.valueAsNumber);
      const validFields = values.map(value => Number.isInteger(value) && value >= 0 && value <= 100);
      const total = validFields.every(Boolean) ? values.reduce((sum, value) => sum + value, 0) : null;
      const withinBudget = total !== null && total <= 100;
      const changed = draft.mode !== saved.mode || (split && inputs.some((input, i) =>
        values[i] !== (saved.percentages?.[input.dataset.tiPercent] ?? 0)));

      inputs.forEach((input, i) => {
        input.disabled = !split || busy;
        if (split && !validFields[i]) input.setAttribute('aria-invalid', 'true');
        else input.removeAttribute('aria-invalid');
        if (split && (!validFields[i] || (total !== null && total > 100))) input.setAttribute('aria-describedby', warning.id);
        else input.removeAttribute('aria-describedby');
        segments[i].style.flexBasis = withinBudget ? values[i] + '%' : '0%';
      });
      form.querySelector('[data-ti-allocated]').textContent = total === null ? '—' : total + '%';
      form.querySelector('[data-ti-remainder-label]').hidden = !withinBudget;
      form.querySelector('[data-ti-remainder]').textContent = withinBudget ? (100 - total) + '%' : '';
      form.querySelector('[data-ti-track]').hidden = !withinBudget;
      form.querySelector('[data-ti-tail]').style.flexBasis = withinBudget ? (100 - total) + '%' : '0%';
      warning.hidden = withinBudget;
      warning.textContent = withinBudget ? '' : total === null ? 'Enter a whole percentage from 0 to 100 for each team.' :
        `Reduce the team shares by ${total - 100}%.`;
      const message = view.busy ? (view.conflict ? 'Reloading allocation…' : 'Saving allocation…') :
        busy ? 'Loading allocation…' : changed ? 'Unsaved changes' : view.status;
      if (status.textContent !== message) status.textContent = message;
      save.disabled = busy || view.conflict || (split && !withinBudget) || !changed;
    };
    form.oninput = event => {
      view.status = '';
      if (event.target.name === 'allocationMode') draft.mode = event.target.value;
      if (event.target.hasAttribute('data-ti-percent')) draft.percentages[event.target.dataset.tiPercent] = event.target.value;
      update();
    };
    form.querySelector('[data-ti-even]').onclick = () => {
      view.status = '';
      draft.percentages = evenSplit(inputs.map(input => input.dataset.tiPercent));
      inputs.forEach(input => { input.value = draft.percentages[input.dataset.tiPercent]; });
      update();
    };
    host.querySelector('[data-ti-back-teams]').onclick = () => {
      view.editAllocation = false; view.allocationDraft = null; view.conflict = false; view.localError = ''; view.status = '';
      view.paint(); host.querySelector('[data-ti-allocation]')?.focus();
    };
    const reload = host.querySelector('[data-ti-reload]');
    if (reload) reload.onclick = () => runAction(view, async () => {
      await view.options.onReloadAllocation(); view.allocationDraft = null; view.conflict = false;
      view.status = 'Latest allocation loaded.';
    });
    form.onsubmit = event => {
      event.preventDefault();
      if (form.querySelector('[data-ti-save]').disabled) return;
      const body = { mode: draft.mode, revision: draft.revision };
      if (draft.mode === 'split') body.percentages = Object.fromEntries(inputs.map(input => [input.dataset.tiPercent, input.valueAsNumber]));
      runAction(view, async () => {
        try { await view.options.onAllocation(body); }
        catch (error) { view.conflict = error.status === 409; throw error; }
        view.allocationDraft = null; view.status = 'Allocation saved.';
      });
    };
    update();
  }

  function invitationMarkup(view, invites, disabled) {
    const links = invites.map((invite, index) => {
      const date = dateOf(invite.expiresAt);
      const expired = !!date && date.getTime() <= Date.now();
      const url = safeLink(invite.url);
      return { invite, index, date, expired, url, usable: !!url && !expired };
    });
    // Keep working links first. The original index still identifies the record for each action.
    links.sort((a, b) => Number(b.usable) - Number(a.usable));
    const title = links.length > 1 ? "Invitation links" : "Invitation link";
    const rows = links.map(({invite, index, date, expired, url, usable}, i) => `
      <div class="ti-invite-row${expired ? " ti-invite-expired" : ""}">
        <div class="ti-invite-meta">${i === 0 ? `<h3 id="ti-invites-${view.id}">${title}</h3>` : ""}
          ${deadline(date, expired ? "Expired " : "Expires ")}</div>
        ${url ? `<div class="ti-link-control">
          <input id="ti-link-${view.id}-${index}" aria-label="${expired ? "Expired team invitation link" : "Team invitation link"}" value="${esc(url)}" readonly spellcheck="false"/>
          ${usable ? `<button type="button" class="ti-button ti-primary ti-copy-button" data-ti-copy="${index}"${disabled}>${icon("copy")}Copy invite link</button>` : ""}
        </div>` : "<p>Invitation URL unavailable.</p>"}
        <div class="ti-link-footer"><p class="ti-link-feedback" data-ti-feedback role="status"></p>
          <div class="ti-link-actions">
            ${usable && typeof navigator.share === "function" ? `<button type="button" class="ti-text-button" data-ti-share="${index}"${disabled}>${icon("share")}Share invite</button>` : ""}
            ${invite.token ? `<button type="button" class="ti-text-button ti-revoke" data-ti-revoke="${index}"${disabled}>Revoke link</button>` : ""}
          </div></div>
      </div>`).join("");
    return `<section class="ti-invitations" aria-labelledby="ti-invites-${view.id}">
      ${rows || `<h3 id="ti-invites-${view.id}">${title}</h3><p class="ti-no-invite">Create a link to let people join this team.</p>`}
      ${links.some(link => link.usable) ? "" : `<button type="button" class="ti-button ti-primary" data-ti-new-link${disabled}>${icon("plus")}${links.length ? "Create fresh invite link" : "Create invite link"}</button>`}
    </section>`;
  }

  function managerMarkup(view) {
    const state = getState(view.options);
    const team = !state.signedIn || view.creating ? null : state.team;
    const teams = state.signedIn ? state.teams || (state.team ? [state.team] : []) : [];
    const owner = team?.role === "owner";
    const busy = !!state.loading || view.busy;
    const disabled = busy ? " disabled" : "";
    if (view.editAllocation && state.allocation && teams.length) return allocationMarkup(view, state, teams, disabled);

    const unknown = !team && !view.creating && !view.draft && !!state.error && !state.membershipsLoaded;
    const showPicker = !!team && teams.length > 1;
    const invites = (state.invites || []).filter(invite => invite && !invite.revoked);
    let title = "Your teams";
    let content = "";
    if (state.loading && !team && !view.creating) {
      content = skeleton("Loading your teams…");
    } else if (!state.signedIn) {
      content = `<p>Sign in to see your memberships or create a team.</p>
        <button type="button" class="ti-button ti-primary" data-ti-signin${disabled}>Sign in to manage teams</button>`;
    } else if (team) {
      title = team.name || "Your team";
      const share = teamShare(state.allocation, team.id);
      const allocationLabel = state.allocation?.mode === "all" ? "100% to each team" :
        share !== null ? `${share}% to this team` : "Custom split";
      content = `${owner ? invitationMarkup(view, invites, disabled) :
        '<p class="ti-member-note">Ask the team owner for an invitation link.</p>'}
        <div class="ti-team-settings">
          ${state.allocation ? `<button type="button" class="ti-allocation-link" data-ti-allocation${disabled}>
            <span>Usage allocation</span><span>${allocationLabel} ${icon("chevron")}</span></button>` : ""}
          ${brandingMarkup(team, owner, disabled)}
        </div>
        ${owner ? "" : `<div class="ti-leave-team">${view.confirmLeave ? `
          <p>Leave ${esc(title)}? Your published profiles will stop contributing to this team.</p>
          <button type="button" class="ti-button" data-ti-confirm-leave${disabled}>Leave team</button>
          <button type="button" class="ti-text-button" data-ti-cancel-leave${disabled}>Keep membership</button>` :
          `<button type="button" class="ti-text-button" data-ti-leave${disabled}>Leave this team</button>`}</div>`}`;
    } else if (!unknown) {
      title = "Create a team";
      content = `<form data-ti-create><label for="ti-team-name-${view.id}">Team name</label>
        <div class="ti-name-control"><input id="ti-team-name-${view.id}" name="teamName" type="text"
          maxlength="64" minlength="2" autocomplete="off" required value="${esc(view.draft)}"${disabled}/></div>
        <p class="ti-field-help">Creating a team also creates its invitation link.</p>
        <button type="submit" class="ti-button ti-primary"${disabled}>${busy ? "Creating team…" : "Create team & invite friends"}</button>
      </form>`;
    }

    return `<section class="ti-manager-content ti-team-panel"${team ? ` data-ti-team-id="${esc(team.id)}"` : ""}>
      <div class="ti-manager-nav">
        ${showPicker ? `<div class="ti-team-picker"><label for="ti-team-select-${view.id}">Your teams</label>
          <select id="ti-team-select-${view.id}" data-ti-select${disabled}>${teams.map(row => `<option value="${esc(row.id)}"${row.id === team.id ? " selected" : ""}>${esc(row.name)}${row.role === "owner" ? " · Owner" : ""}</option>`).join("")}</select></div>` : ""}
        ${team ? `<button type="button" class="ti-text-button" data-ti-add-team${disabled}>${icon("plus")}Create another team</button>` : ""}
        ${view.creating && teams.length ? `<button type="button" class="ti-text-button" data-ti-cancel-create${disabled}>Back to your teams</button>` : ""}
        <button type="button" class="ti-close" data-ti-close aria-label="Close team manager">${icon("close")}</button>
      </div>
      <header class="${team ? "ti-team-details" : "ti-manager-heading"}">
        ${team ? `<div class="ti-team-badge" aria-hidden="true">${teamIcon(team)}</div>` : ""}
        <div><h2 id="ti-manager-title-${view.id}" data-ti-heading${team ? " data-ti-current-team-name" : ""} tabindex="-1">${displayName(title)}</h2>
          ${team ? `<p>${[memberLabel(team), owner ? "Owner" : "Member"].filter(Boolean).join(" · ")}</p>` : ""}</div>
      </header>
      ${state.signedIn && state.membershipNotice ? `<p class="ti-member-note" role="status">${esc(state.membershipNotice)}</p>` : ""}
      ${alertMarkup(state, view.localError, !!view.options.onRetry && (unknown || state.readErrorFor != null))}
      <div class="ti-manager-body"${busy ? ' aria-busy="true"' : ""}>${content}</div>
    </section>`;
  }

  function runAction(view, callback, args) {
    if (view.busy || getState(view.options).loading || typeof callback !== "function") return;
    view.busy = true;
    view.localError = "";
    view.paint();
    let result;
    try { result = callback(...(args || [])); }
    catch (error) { result = Promise.reject(error); }
    Promise.resolve(result).catch(error => {
      view.localError = error?.message || "That didn’t work. Try again.";
    }).finally(() => {
      view.busy = false;
      if (view.live) view.paint();
    });
  }

  function bindManager(view) {
    const host = view.dialog;
    host.querySelector("[data-ti-close]")?.addEventListener("click", view.close);
    bindAllocation(view);
    host.querySelector("[data-ti-allocation]")?.addEventListener("click", () => {
      view.editAllocation = true; view.status = ""; view.paint();
      host.querySelector('[name="allocationMode"]:checked')?.focus();
    });
    host.querySelector("[data-ti-signin]")?.addEventListener("click", () => {
      const callback = view.options.onSignIn;
      view.close();
      callback?.();
    });
    host.querySelector("[data-ti-retry]")?.addEventListener("click", () => runAction(view, view.options.onRetry));
    host.querySelector("[data-ti-create]")?.addEventListener("submit", event => {
      event.preventDefault();
      const input = host.querySelector('[name="teamName"]');
      const value = input?.value.trim() || "";
      if (value.length < 2) {
        input?.setCustomValidity("Use at least two characters for your team name.");
        input?.reportValidity();
        return;
      }
      view.draft = value;
      runAction(view, async () => {
        await view.options.onCreate?.(value, view.creationId);
        if (!getState(view.options).error) view.creating = false;
      });
    });
    host.querySelector('[name="teamName"]')?.addEventListener("input", event => {
      view.draft = event.target.value;
      event.target.setCustomValidity("");
    });
    host.querySelector("[data-ti-new-link]")?.addEventListener("click", () => runAction(view, view.options.onInvite || view.options.onCreate, [getState(view.options).team?.name || ""]));
    host.querySelector("[data-ti-select]")?.addEventListener("change", event => {
      view.creating = false; view.confirmLeave = false;
      runAction(view, view.options.onSelect, [event.target.value]);
    });
    host.querySelector("[data-ti-add-team]")?.addEventListener("click", () => { view.creating = true; view.draft = ""; view.creationId = crypto.randomUUID().replaceAll("-", ""); view.confirmLeave = false; view.paint(); host.querySelector('[name="teamName"]')?.focus(); });
    host.querySelector("[data-ti-cancel-create]")?.addEventListener("click", () => {
      view.creating = false; view.paint();
      (host.querySelector('[data-ti-select]') || host.querySelector('[data-ti-add-team]'))?.focus();
    });
    host.querySelector("[data-ti-leave]")?.addEventListener("click", () => { view.confirmLeave = true; view.paint(); host.querySelector('[data-ti-cancel-leave]')?.focus(); });
    host.querySelector("[data-ti-cancel-leave]")?.addEventListener("click", () => { view.confirmLeave = false; view.paint(); host.querySelector('[data-ti-leave]')?.focus(); });
    host.querySelector("[data-ti-confirm-leave]")?.addEventListener("click", () => runAction(view, async () => { await view.options.onLeave?.(); view.confirmLeave = false; }));
    host.querySelector("[data-ti-logo]")?.addEventListener("change", event => {
      const file = event.target.files?.[0];
      if (file) runAction(view, view.options.onLogo, [file]);
    });
    host.querySelector("[data-ti-logo-clear]")?.addEventListener("click", () => runAction(view, view.options.onLogo, [null]));
    const invites = (getState(view.options).invites || []).filter(invite => invite && !invite.revoked);
    host.querySelectorAll("[data-ti-copy], [data-ti-copy-public]").forEach(button => {
      button.addEventListener("click", async () => {
        const input = button.closest(".ti-link-control")?.querySelector("input");
        const feedback = button.closest(".ti-invite-row, .ti-team-share")?.querySelector("[data-ti-feedback]");
        if (!input?.value || !feedback) return;
        const publicLink = button.hasAttribute("data-ti-copy-public");
        try {
          if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
          await navigator.clipboard.writeText(input.value);
          if (view.live && host.contains(button)) feedback.textContent = publicLink ? "Public profile link copied." : "Invite link copied.";
        } catch (_) {
          if (!view.live || !host.contains(button)) return;
          input.focus(); input.select();
          feedback.textContent = publicLink ? "Select and copy the public profile link." : "Select and copy the invitation link.";
        }
      });
    });
    host.querySelectorAll("[data-ti-share]").forEach(button => button.addEventListener("click", async () => {
      const state = getState(view.options);
      const url = safeLink(invites[Number(button.dataset.tiShare)]?.url);
      if (!url) return;
      try { await navigator.share({ title: `Join ${state.team?.name || "my team"} on Token Horizon`, text: "Come join our crew on Token Horizon.", url }); }
      catch (error) {
        if (error?.name === "AbortError" || !view.live || !host.contains(button)) return;
        button.closest(".ti-invite-row").querySelector("[data-ti-feedback]").textContent = "Sharing didn’t open. Copy the invitation link instead.";
      }
    }));
    host.querySelectorAll("[data-ti-revoke]").forEach(button => button.addEventListener("click", () => {
      const invite = invites[Number(button.dataset.tiRevoke)];
      if (invite?.token) runAction(view, view.options.onRevoke, [invite.token]);
    }));
  }

  function openManager(options) {
    currentManager?.close();
    const opener = document.activeElement;
    const dialog = document.createElement("dialog");
    const view = { options: options || {}, editAllocation: options?.editAllocation === true, dialog, id: ++sequence, creationId: crypto.randomUUID().replaceAll("-", ""), draft: "", localError: "", status: "", busy: false, live: true };
    dialog.className = "th-team-invites ti-manager";
    dialog.setAttribute("aria-labelledby", `ti-manager-title-${view.id}`);
    view.paint = () => {
      if (!view.live) return;
      const focused = dialog.contains(document.activeElement) ? document.activeElement : null;
      const wasInAllocation = !!focused?.closest('.ti-allocation');
      const keepTeamSelect = focused?.hasAttribute('data-ti-select') || (view.restoreTeamSelect && focused?.hasAttribute('data-ti-heading'));
      const previousTeam = dialog.querySelector('[data-ti-team-id]')?.dataset.tiTeamId;
      const openSections = Array.from(dialog.querySelectorAll('details[data-ti-section][open]'), section => section.dataset.tiSection);
      const focusedName = focused?.getAttribute("name");
      const focusedAction = focused ? Array.from(focused.attributes).find(attribute => attribute.name.startsWith("data-ti-")) : null;
      dialog.innerHTML = managerMarkup(view);
      if (previousTeam && previousTeam === dialog.querySelector('[data-ti-team-id]')?.dataset.tiTeamId) {
        dialog.querySelectorAll('details[data-ti-section]').forEach(section => { section.open = openSections.includes(section.dataset.tiSection); });
      }
      bindManager(view);
      const state = getState(view.options);
      repaintAtExpiry(view, state.signedIn && state.team?.role === "owner" && !view.creating && !view.editAllocation ? state.invites || [] : []);
      let replacement = focusedName ? [...dialog.querySelectorAll(`[name="${focusedName}"]`)]
        .find(node => focused.type !== "radio" || node.value === focused.value) : focusedAction ? Array.from(dialog.querySelectorAll(`[${focusedAction.name}]`)).find(node => node.getAttribute(focusedAction.name) === focusedAction.value) : null;
      if (focused && view.editAllocation && dialog.querySelector('.ti-allocation')) {
        if (!wasInAllocation) replacement = dialog.querySelector('[name="allocationMode"]:checked');
        else if (focused.hasAttribute('data-ti-draft-status') && view.conflict && !view.busy) replacement = dialog.querySelector('[data-ti-reload]');
        if (!replacement || replacement.disabled) replacement = dialog.querySelector('[data-ti-draft-status]');
      } else if (focused) {
        if (keepTeamSelect) replacement = dialog.querySelector('[data-ti-select]');
        view.restoreTeamSelect = !!(keepTeamSelect && replacement?.disabled);
        if (!replacement || replacement.disabled) replacement = dialog.querySelector('[data-ti-heading]');
      }
      if (replacement && !replacement.disabled) replacement.focus({ preventScroll: true });
    };
    view.close = () => {
      if (!view.live) return;
      view.live = false;
      clearTimeout(view.expiryTimer);
      if (dialog.open) dialog.close();
      dialog.remove();
      if (currentManager === api) currentManager = null;
      if (opener?.isConnected) opener.focus({ preventScroll: true });
      view.options.onClose?.();
    };
    const api = {
      update(nextOptions) {
        view.options = { ...view.options, ...nextOptions };
        view.localError = "";
        view.paint();
      },
      close: view.close
    };
    dialog.addEventListener("cancel", event => { event.preventDefault(); view.close(); });
    dialog.addEventListener("close", () => { if (view.live) view.close(); });
    dialog.addEventListener("click", event => { if (event.target === dialog) view.close(); });
    document.body.append(dialog);
    view.paint();
    dialog.showModal();
    const initialFocus = dialog.querySelector('[name="allocationMode"]:checked, [name="teamName"]') ||
      dialog.querySelector('[data-ti-heading]') || dialog.querySelector('[data-ti-close]');
    initialFocus?.focus({ preventScroll: true });
    currentManager = api;
    return api;
  }

  function invitePresentation(view) {
    const state = getState(view.options);
    const invite = state.invite;
    const joined = !!state.joined;
    const team = joined ? state.team || invite?.team : invite?.team || state.team;
    const ends = dateOf(invite?.expiresAt);
    const problem = state.joinError || (!state.joining && state.readError) || state.error;
    const expired = problem?.code === "invite_expired" || (!state.joining && ends && ends.getTime() <= Date.now());
    const revoked = invite?.revoked || problem?.code === "invite_revoked";
    const ended = expired || revoked || state.invalid || problem?.status === 404 || problem?.status === 410;
    const heading = (name, description = "") => `<h1 data-ti-invite-heading tabindex="-1" id="ti-invite-title-${view.id}"${description}>${displayName(name)}</h1>`;

    if (!joined && !team && (state.joining || (state.loading && !problem))) {
      return { artwork: false, html: heading("Team invitation") + skeleton(state.joining ? "Confirming your membership…" : "Loading the invitation…") };
    }
    if (!team || (!joined && ended)) {
      const title = expired ? "Invitation expired" : revoked ? "Invitation revoked" :
        ended ? "Invitation unavailable" : "Couldn’t load the invitation";
      const detail = ended ? "Ask the team owner for a fresh invitation link." :
        problem?.message || (typeof problem === "string" && problem) || "Try again to load this team’s invitation.";
      const retry = !ended && view.options.onRetry ? `<button class="ti-button ti-primary" type="button" data-ti-retry>${icon("retry")}Try again</button>` : "";
      return { artwork: false, html: `${heading(title)}<p class="ti-arrival-copy" role="alert">${esc(detail)}</p>
        <div class="ti-arrival-actions">${retry}<a class="${retry ? "ti-home-link" : "ti-button"}" href="./teams#tm-rankings-title">Explore teams ${icon("arrow")}</a></div>` };
    }

    const share = teamShare(state.allocation, team.id);
    const status = joined ? (state.alreadyMember ? "Already a member" : "Membership confirmed") : "Team invitation";
    const name = team.name || "Your team";
    const identity = `<header class="ti-arrival-heading">
      <div class="ti-arrival-icon" aria-hidden="true">${teamIcon(team)}</div>
      <div><p class="ti-arrival-state" id="ti-invite-state-${view.id}">${status}</p>
      ${heading(name, ` aria-describedby="ti-invite-state-${view.id}"`)}</div></header>`;
    const count = memberLabel(team);
    const facts = `<dl class="ti-arrival-facts">
      <div><dt>Team size</dt><dd>${count || "Unavailable"}</dd></div>
      ${joined ? (share === null ? "" : `<div><dt>Usage share at confirmation</dt><dd>${share}%</dd></div>`)
        : `<div><dt>Link expires</dt><dd>${deadline(ends)}</dd></div>`}</dl>`;

    if (joined) {
      const url = /^[a-f0-9]{32}$/.test(team.id) ? `${view.options.profileOrigin || ""}/t/${team.id}` : "";
      return { artwork: true, html: `${identity}${facts}
        <p class="ti-arrival-copy">${share === 0 ? "Your current split assigns no published usage to this team. You can change it in Teams." : "You can manage your memberships and usage allocation in Teams."}</p>
        <div class="ti-arrival-actions">
          ${url ? `<a class="ti-button ti-primary" href="${esc(url)}"${view.options.profileOrigin ? "" : ` data-team-page="${team.id}"`}>View team profile ${icon("arrow")}</a>` : ""}
          <a class="${url ? "ti-home-link" : "ti-button ti-primary"}" href="./teams" data-ti-continue>Your teams</a>
          <a class="ti-home-link" href="./leaderboard?view=dashboard">Your workspace</a>
        </div>` };
    }

    const busy = !!state.joining || !!state.loading || view.busy;
    const label = state.joining ? "Joining team…" : busy ? "Please wait…" : state.signedIn ? "Join team" : "Sign in and join";
    return { artwork: true, html: `${identity}${facts}
      <p class="ti-arrival-copy">Joining keeps your existing memberships. This team appears on the profiles you publish.</p>
      ${alertMarkup({ error: state.joinError || state.error }, view.localError, false)}
      <div class="ti-arrival-actions"><button type="button" class="ti-button ti-primary" data-ti-join${busy ? " disabled" : ""}>${label} ${!busy ? icon("arrow") : ""}</button></div>
      ${state.signedIn ? "" : '<p class="ti-arrival-hint">Signing in completes the join. A published profile is optional.</p>'}
      <footer class="ti-privacy-note">${icon("shield")}<p>Your allocation sets this team’s share of published usage. Joining keeps local prompts and traces private.</p></footer>` };
  }

  function renderInvite(options) {
    const host = options?.host;
    if (!host) throw new Error("TokenHorizonInvites.renderInvite needs a host element");
    let view = pageViews.get(host);
    if (view) {
      view.api.update(options);
      return view.api;
    }
    view = { host, options, id: ++sequence, busy: false, live: true, localError: "" };
    host.innerHTML = `<section class="th-team-invites ti-invite-page ti-invite-uplift" aria-labelledby="ti-invite-title-${view.id}">
      <div class="ti-invite-card"><div class="ti-invite-content"></div></div></section>`;
    const page = host.firstElementChild;
    const card = page.firstElementChild;
    const content = card.firstElementChild;
    view.paint = () => {
      if (!view.live) return;
      const focused = content.contains(document.activeElement) ? document.activeElement : null;
      const focusedArtwork = card.querySelector("[data-team-hero]")?.contains(document.activeElement);
      const action = focused?.hasAttribute("data-ti-invite-heading") ? view.pendingFocus :
        focused?.getAttributeNames().find(name => ["data-ti-join", "data-ti-retry", "data-ti-continue"].includes(name));
      const state = getState(view.options);
      const { html, artwork } = invitePresentation(view);
      const busy = !!(view.busy || state.loading || state.joining);
      page.setAttribute("aria-busy", String(busy));
      page.classList.toggle("ti-page-joined", !!state.joined);
      card.classList.toggle("ti-invite-message", !artwork);
      content.innerHTML = html;
      const art = card.querySelector("[data-team-hero]");
      const changed = artwork !== !!art;
      if (changed && artwork) {
        const aside = document.createElement("div");
        aside.className = "ti-invite-art";
        aside.setAttribute("data-team-hero", "");
        aside.innerHTML = view.options.motionVisual || '<div data-team-blackhole aria-hidden="true"></div>';
        card.append(aside);
      } else if (changed) art.remove();

      content.querySelector("[data-ti-retry]")?.addEventListener("click", () => runAction(view, view.options.onRetry));
      content.querySelector("[data-ti-join]")?.addEventListener("click", () => runAction(view, view.options.onJoin));
      content.querySelector("[data-ti-continue]")?.addEventListener("click", event => {
        if (!view.options.onContinue || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault(); view.options.onContinue();
      });
      view.options.onPaint?.(host, changed);
      repaintAtExpiry(view, artwork && !state.joined && !state.joining ? [state.invite] : []);
      if (focused || (focusedArtwork && !artwork)) {
        const replacement = action && content.querySelector(`[${action}]`);
        view.pendingFocus = busy ? action : null;
        (replacement && !replacement.disabled ? replacement : content.querySelector("[data-ti-invite-heading]"))?.focus({ preventScroll: true });
      }
    };
    view.api = {
      update(nextOptions) {
        view.options = { ...view.options, ...nextOptions };
        view.localError = "";
        view.paint();
      },
      destroy() {
        view.live = false;
        clearTimeout(view.expiryTimer);
        pageViews.delete(host);
        host.replaceChildren();
      }
    };
    pageViews.set(host, view);
    view.paint();
    return view.api;
  }

  window.TokenHorizonInvites = Object.freeze({ openManager, renderInvite });
})();
