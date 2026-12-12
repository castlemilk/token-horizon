/* Token Horizon's interactive, illustrative product tour.
 * No provider calls, analytics, animation framework or video download.
 * All values below are deliberately fixed demo data, not plan entitlements. */
(() => {
  'use strict';
  const $ = (selector) => document.querySelector(selector);
  const $$ = (selector) => [...document.querySelectorAll(selector)];
  const brand = (name, provider) => {
    const asset = provider === 'anthropic' && name.startsWith('Claude') ? 'claude.png'
      : provider === 'google' && name === 'Gemini' ? 'gemini.svg'
      : provider === 'google' ? 'google.png'
      : provider === 'kimi' ? 'kimi.ico' : provider + '.svg';
    return `<span class="product-brand"><span class="product-mark" data-provider="${provider}"><img src="./assets/brands/${asset}?v=20261001" width="22" height="22" alt="" onerror="this.parentNode.hidden=true"></span>${name}</span>`;
  };
  const hours = [23, 37, 29, 48, 66, 84, 45, 32, 48, 69, 58, 40, 77, 89, 59, 46, 63, 81, 96, 71, 52, 68, 86, 54];
  function chart(values, start, middle, end = 'Now') {
    const bars = values.map(h => `<i style="height:${h}%"></i>`).join('');
    return `<div class="demo-chart" aria-hidden="true">${bars}</div>
      <div class="axis"><span>${start}</span><span>${middle}</span><span>${end}</span></div>`;
  }
  function meter(label, percent, note) {
    return `<div><div class="reading"><strong>${label}</strong><span>${percent}% used · ${note}</span></div>
      <div class="track"><i style="width:${percent}%"></i></div></div>`;
  }
  const codex = meter(brand('Codex', 'openai'), 42, 'resets in 4h 08m');
  const claude = meter(brand('Claude', 'anthropic'), 64, 'resets in 2h 14m');
  const row = (label, value) => `<div class="reading"><strong>${label}</strong><span>${value}</span></div>`;
  const total = (label, value, note) => `<div class="reading"><div>${label}<b>${value}</b></div><div>${note}</div></div>`;
  // Sample daily token counts in thousands. Both charts and the totals use this series.
  const days = Array.from({ length: 52 * 7 - 30 }, (_, i) => {
    const age = 52 * 7 - 1 - i;
    if (age > 108 || (age > 65 && i % 13 === 0)) return 0;
    return Math.round((450 + 1540 * Math.sin(i * 1.73) ** 2) * Math.min(1, (115 - age) / 60));
  });
  days.push(
    1050, 890, 300, 860, 1450, 1880, 1600, 1370, 1490, 470, 1240, 1090, 255, 1480, 1550,
    1020, 1330, 1660, 1180, 890, 1460, 1820, 1140, 980, 1570, 730, 1150, 1870, 560, 1840
  );
  const sum = values => values.reduce((a, b) => a + b, 0);
  const tokens = k => k < 1000 ? Math.round(k) + 'K' : (k / 1000).toFixed(2) + 'M';
  const activeDays = days.filter(Boolean).length;
  const peak = Math.max(...days);
  const lifetime = tokens(sum(days));
  const ranges = {
    '1D': hours.map(h => h * days.at(-1) / sum(hours)),
    '1W': days.slice(-7), '1M': days.slice(-30), '3M': days.slice(-90),
    '1Y': Array.from({ length: 52 }, (_, w) => sum(days.slice(7 * w, 7 * w + 7)))
  };
  const today = tokens(days.at(-1));
  const week = tokens(sum(ranges['1W']));
  let range = '1M';
  let fullYear = false;
  const stat = (v, label) => `<div><b>${v}</b>${label}</div>`;
  function calendar() {
    const weeks = fullYear ? 52 : 24;
    const cells = days.slice(-7 * weeks).map(n =>
      `<i style="--level:${(n / peak).toFixed(2)}" title="${tokens(n)} tokens"></i>`).join('');
    const months = fullYear ? ['Jan','Mar','May','Jul','Sep','Nov'] : ['Jul','Aug','Sep','Oct','Nov','Dec'];
    return `<div class="usage-calendar">
      <div class="plot-head">Activity<button id="calendar-size">Show ${fullYear ? 24 : 52} weeks</button></div>
      <div class="grid-months">${months.map(m => `<span>${m}</span>`).join('')}</div>
      <div class="grid-days"><div>Mon<br>Wed<br>Fri</div>
        <div class="activity-grid" aria-hidden="true" style="--weeks:${weeks}">${cells}</div>
      </div>
      <div class="grid-key">busy ≈ ${tokens(peak * .8)}/day<span>Less</span><i></i>Spike</div>
      <div class="usage-stats">${stat(lifetime, 'Total tokens')}${stat(tokens(peak), 'Peak day')}${stat(activeDays, 'Active days')}</div>
    </div>`;
  }
  function trends() {
    const values = ranges[range];
    const max = Math.max(...values);
    const total = sum(values);
    const bars = values.map((n, i) => {
      const base = Math.min(100, 79 + 21 * Math.cos(i * 1.37) + 12 * Math.cos(i * .41));
      return `<i title="${tokens(n)} tokens" style="height:${100*n/max}%;--base:${base}%"></i>`;
    }).join('');
    return `<div class="usage-trend">
      <div class="plot-head">Usage over time${Object.keys(ranges).map(label =>
        `<button data-range="${label}" aria-label="Usage over ${label}" aria-pressed="${label === range}">${label}</button>`).join('')}</div>
      <div class="usage-stats">${stat(tokens(total), 'Window total')}${stat(tokens(total / values.filter(Boolean).length), 'Average')}</div>
      <div class="usage-bars" aria-hidden="true">${bars}</div>
    </div>`;
  }
  function usage() {
    const profiles = [
      ['studio', 'mira@studio.example', '812K', '48.12M', '$2.34'],
      ['personal', 'mira@example.com', '346K', '19.43M', '$0.92'],
      ['labs', 'dev@labs.example', '0', '6.65M', '$0.00']
    ];
    return `<div class="usage-summary">
        <div><b>${today}</b> tokens today<strong>$4.82</strong></div>
        <div>all-time ${lifetime} · $256.31<span>streak <em>${days.length - 1 - days.lastIndexOf(0)}d</em></span></div>
      </div>
      <div class="usage-history">${calendar()}${trends()}</div>
      <div class="panel-profiles"><div>Claude profiles (${profiles.length})</div>
        ${profiles.map(([name, email, today, total, cost]) => `<div class="profile-line"><b>${name}</b><span>${email}</span><em>${today} today</em><span>${total}</span><strong>${cost}</strong></div>`).join('')}
      </div>`;
  }

  const syncMode = $('#sync-mode');
  const scenes = {
    notch: usage,
    analytics: () => trends() + calendar(),
    settings: () => row('Sync', '<button id="toggle-sync">Automatic sync ' + (syncMode.ariaPressed === 'true' ? 'on' : 'off') + '</button>')
      + row('Activity', '<button id="calendar-size">Show ' + (fullYear ? 24 : 52) + ' weeks</button>')
      + row('Data', 'Local preview · Sample profiles'),
    widgets: widget,
    dashboard: () => total('Tokens today', today, '284 requests<br>$4.82 estimated cost')
      + chart(hours, '12 am', '12 pm') + row('Input', '1.23M · 640k cached') + row('Output', '610k')
      + row('token-horizon', '824k tokens'),
    limits: () => row('Plan limits', 'Next reset first') + claude + codex
      + meter(brand('Kimi', 'kimi'), 81, 'resets in 1d 6h'),
    local: () => total(brand('Ollama', 'ollama'), 'Qwen', '42 tokens/s<br>8.4 GB memory')
      + row('Host', 'This Mac') + meter('CPU', 34, 'host') + meter('Memory', 61, 'host'),
    traces: () => row('POST /v1/responses', '200 OK') + row('First token', '240 ms')
      + row('Generation', '2.56 s') + row('Duration', '2.8 s') + row('Output', '428 tokens')
      + row('Tool calls', 'read_file, edit_file'),
    models: () => row(brand('Claude Sonnet', 'anthropic'), 'Reasoning · Tools')
      + row(brand('GPT', 'openai'), 'Vision · Tools') + row(brand('Gemini', 'google'), 'Vision · Tools')
      + row(brand('Qwen', 'qwen'), 'Open weights · Local')
      + '<a href="./models/">Compare model prices ↗</a>'
  };

  const monthlyTotals = Array.from({ length: 12 }, (_, m) =>
    sum(days.slice(Math.round(m * days.length / 12), Math.round((m + 1) * days.length / 12))));
  const windows = [
    ['Today', ranges['1D'], '12 am', '12 pm'], ['Last 7 days', ranges['1W'], 'Mon', 'Thu'],
    ['Last 17 weeks', ranges['1Y'].slice(-17), 'Week 1', 'Week 9'],
    ['Last 30 days', ranges['1M'], 'Day 1', 'Day 15'], ['Last 12 months', monthlyTotals, 'Jan', 'Jul']
  ];
  function widget() {
    const [label, entries, start, middle] = windows[period];
    const max = Math.max(...entries);
    const values = entries.map(n => n * 100 / max);
    const graph = activity
      ? `<div class="heatmap" aria-hidden="true">${values.map(v => `<i style="opacity:${v/100}"></i>`).join('')}</div>`
      : chart(values, start, middle);
    return total('Tokens', tokens(sum(entries)), label) + graph +
      `<div class="widget-tools"><select aria-label="Widget time window" id="window-picker">
        ${windows.map(([name], i) => `<option ${i === period ? 'selected' : ''}>${name}</option>`).join('')}
      </select><button type="button" id="widget-mode" aria-pressed="${activity}">Activity</button></div>`;
  }

  const preview = $('#showcase');
  const picker = $('#tour-feature');
  const screen = $('#tour-screen');
  let period = 1;
  let activity = false;
  syncMode.addEventListener('click', () => {
    const enabled = syncMode.ariaPressed !== 'true';
    syncMode.ariaPressed = String(enabled);
    syncMode.textContent = enabled ? 'Auto' : 'Off';
    if (picker.value === 'settings') render();
  });
  $('#sync-now').addEventListener('click', event => {
    const button = event.currentTarget;
    button.disabled = true;
    $('#sync-status').textContent = 'Syncing sample data…';
    setTimeout(() => {
      $('#sync-status').textContent = 'Last completed just now';
      button.disabled = false;
    }, 700);
  });
  function render() {
    for (const tab of $$('.tour-controls [data-page]')) tab.ariaPressed = String(tab.dataset.page === picker.value);
    $('.panel-more span').textContent = ['limits','traces','models','widgets'].includes(picker.value)
      ? picker.selectedOptions[0].text : 'More';
    screen.dataset.scene = picker.value;
    screen.innerHTML = scenes[picker.value]();
  }
  picker.addEventListener('change', render);
  for (const tab of $$('[data-page]')) tab.addEventListener('click', () => {
    picker.value = tab.dataset.page;
    render();
  });
  screen.addEventListener('change', event => {
    if (event.target.id !== 'window-picker') return;
    period = event.target.selectedIndex;
    render();
    $('#window-picker').focus({ preventScroll: true });
  });
  screen.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.dataset.range) {
      range = button.dataset.range;
      $('.usage-trend').outerHTML = trends();
      $('[data-range="' + range + '"]').focus({ preventScroll: true });
      return;
    }
    if (button.id === 'widget-mode') activity = !activity;
    else if (button.id === 'calendar-size') fullYear = !fullYear;
    else if (button.id === 'toggle-sync') return syncMode.click();
    else return;
    render();
    $('#' + button.id).focus({ preventScroll: true });
  });
  render();

  // Move the same preview into the dialog so its selection and controls survive.
  const dialog = $('#demo-dialog');
  const expand = $('#expand-demo');
  const home = preview.parentElement;
  expand.addEventListener('click', () => {
    if (dialog.open) return dialog.close();
    delete scrub.notch;
    home.style.minHeight = home.offsetHeight + 'px';
    dialog.append(preview);
    expand.setAttribute('aria-label', 'Close demo');
    expand.title = 'Close demo';
    dialog.showModal();
  });
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
  dialog.addEventListener('close', () => {
    home.append(preview);
    home.style.minHeight = '';
    expand.setAttribute('aria-label', 'Expand demo');
    expand.title = 'Expand demo';
    expand.focus({ preventScroll: true });
  });

  // The tour is local. Its controls only change the sample report and standings.
  const tour = $('#tour');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const chapters = $$('.chapter');
  const links = $$('.chapters a');

  const scrub = {};
  const notch = $('#notch-toggle');
  function setNotch(open) {
    notch.setAttribute('aria-expanded', String(open));
    home.inert = !open;
  }
  let hover;
  notch.addEventListener('click', () => { clearTimeout(hover); setNotch(home.inert); });
  notch.addEventListener('pointerleave', () => clearTimeout(hover));
  notch.addEventListener('pointerenter', event => {
    if (event.pointerType === 'mouse' && home.inert) hover = setTimeout(() => setNotch(true), 180);
  });

  $('#dismiss-panel').addEventListener('click', () => {
    if (dialog.open) return dialog.close();
    setNotch(false);
    notch.focus({ preventScroll: true });
  });
  scrub.notch = step => {
    range = ['1M', '1W', '3M'][step];
    if (picker.value === 'notch') $('.usage-trend').outerHTML = trends();
  };

  // The sky stays fixed while successive ridgelines move at different speeds.
  const ridges = Array.from({ length: 7 }, (_, layer) => {
    const points = [];
    for (let x = 0; x <= 1000; x += 2) {
      let y = 460 + 61 * layer;
      for (let n = 1; n < 256; n *= 2) {
        y += 98 * Math.sin(x * n * .0055 + layer * 3.84 + n * 5) / n ** .77;
      }
      points.push(x + ',' + Math.round(y));
    }
    return `<path style="--depth:${(layer + 1) / 7}" opacity="${.15 + layer * .1}" d="M0,1100 L${points.join(' ')} V1100 Z"/>`;
  }).join('');
  for (const stage of $$('.landscape')) {
    stage.insertAdjacentHTML('afterbegin', `<svg class="ridge" aria-hidden="true" viewBox="0 0 1000 1000" preserveAspectRatio="none">${ridges}</svg>`);
  }

  function switchViews(selector, key, update) {
    const buttons = $$(selector + ' .demo-switch button');
    const select = active => {
      for (const button of buttons) button.setAttribute('aria-pressed', String(active === button));
      update(active.dataset[key]);
    };
    for (const button of buttons) button.addEventListener('click', () => select(button));
    select(buttons[0]);
    scrub[selector.slice(1)] = step => select(buttons[step]);
  }
  const kimi = brand('Kimi', 'kimi');
  switchViews('#widgets', 'view', view => {
    const views = {
      week: () => total('Last 7 days', week, 'Tokens') + chart(ranges['1W'].map(n => n * 100 / peak), 'Mon', 'Thu', 'Sun'),
      limits: () => claude + codex + meter(kimi, 81, 'resets in 1d 6h'),
      resets: () => row('Next reset', 'In') + row(brand('Claude', 'anthropic'), '2h 14m')
        + row(brand('Codex', 'openai'), '4h 08m') + row(kimi, '1d 6h')
    };
    $('#widget-preview').innerHTML = views[view]();
  });

  const standings = $('#standings');
  const teams = [
    { name: 'Moonrise', color: '#b3f4ce', icon: 'M20 15A9 9 0 0 1 9 4a9 9 0 1 0 11 11Z', today: 3.8, week: 13.7, all: 274 },
    { name: 'Field Notes', color: '#ffcd83', icon: 'M4 19L12 4l8 15ZM8 19l4-7 4 7', today: 2.6, week: 9.3, all: 318 },
    { name: 'Night Shift', color: '#c6c2ff', icon: 'M12 2v20M2 12h20M5 5l14 14M19 5 5 19', today: 1.9, week: 16.2, all: 198 },
    { name: 'Helix', color: '#ffc1ba', icon: 'M5 3c0 10 14 8 14 18M19 3c0 10-14 8-14 18M6 6h12M6 18h12', today: 1.2, week: 10.1, all: 116 }
  ];
  switchViews('#teams', 'window', period => {
    const tops = new Map([...standings.children].map(item => [item.dataset.team, item.getBoundingClientRect().top]));
    teams.sort((a, b) => b[period] - a[period]);
    standings.innerHTML = teams.map(team => `<li data-team="${team.name}" style="--team:${team.color};--share:${100 * team[period] / teams[0][period]}%">
      <svg aria-hidden="true" viewBox="0 0 24 24"><path d="${team.icon}"/></svg>
      <span>${team.name}<i></i></span><b>${team[period]}M</b></li>`).join('');
    if (tops.size && !reduced.matches) {
      for (const item of standings.children) {
        const dy = tops.get(item.dataset.team) - item.getBoundingClientRect().top;
        item.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: 400, easing: 'ease-out' });
      }
    }
  });

  function renderReport() {
    $('.report-handle').textContent = $('#hide-name').checked ? 'Anonymous' : '@mira';
    $('.report-price').textContent = $('#hide-cost').checked ? '' : '$4.82 estimated cost';
    $('.report-audience output').textContent = $('.report-options select').value;
  }
  $('.report-options').addEventListener('change', renderReport);
  scrub.sharing = step => {
    $('#hide-name').checked = step > 0;
    $('#hide-cost').checked = step > 1;
    renderReport();
  };

  // A visitor's first interaction takes that preview out of scroll control.
  function takeControl(event) {
    const chapter = event.target.closest('.chapter');
    if (chapter) delete scrub[chapter.id];
  }
  for (const event of ['change', 'click', 'focusin']) tour.addEventListener(event, takeControl, true);
  let queued = false;
  function positionTour() {
    queued = false;
    const height = innerHeight;
    const frames = chapters.map(section => {
      const box = section.getBoundingClientRect();
      const pin = section.querySelector('.feature-pin').getBoundingClientRect();
      return { box, pin, art: section.querySelector('.feature-art').getBoundingClientRect() };
    });
    for (const [i, { box, pin, art }] of frames.entries()) {
      const active = box.top <= height / 2 && box.bottom > height / 2;
      if (active) links[i].setAttribute('aria-current', 'location');
      else links[i].removeAttribute('aria-current');
      const chapter = chapters[i];
      chapter.toggleAttribute('data-entered', art.top < height * .84 && art.bottom > 0);
      if (reduced.matches || box.top >= height || box.bottom <= 0) continue;
      const progress = (height - box.top) / (height + box.height);
      chapter.style.setProperty('--drift', (progress - .5) * 110 + 'px');
      chapter.style.setProperty('--orbit', (progress - .5) * 45 + 'deg');
      links[i].style.setProperty('--progress', progress);
      const travel = box.height - pin.height;
      if (travel < 1 || !scrub[chapter.id]) continue;
      const phase = Math.min(2, Math.floor(3 * Math.max(0, pin.top - box.top) / travel));
      if (chapter.dataset.step === String(phase)) continue;
      chapter.dataset.step = phase;
      scrub[chapter.id](phase);
    }
  }
  function scheduleTour() {
    if (!queued) requestAnimationFrame(positionTour);
    queued = true;
  }
  tour.hidden = false;
  addEventListener('scroll', scheduleTour, { passive: true });
  addEventListener('resize', scheduleTour);
  reduced.addEventListener('change', scheduleTour);
  positionTour();

  const menu = $('.menu-toggle');
  const nav = $('#main-nav');
  function closeMenu() {
    nav.classList.remove('open'); menu.setAttribute('aria-expanded', 'false');
    window.TokenHorizonExploreNav?.close({ immediate: true });
  }
  menu.addEventListener('click', () => {
    if (nav.classList.contains('open')) return closeMenu();
    nav.classList.add('open');
    menu.setAttribute('aria-expanded', 'true');
    nav.querySelector('button, a')?.focus({ preventScroll: true });
  });
  nav.addEventListener('click', event => { if (event.target.closest('a')) closeMenu(); });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !event.defaultPrevented && nav.classList.contains('open')) { closeMenu(); menu.focus(); }
  });
  document.addEventListener('click', event => {
    if (nav.classList.contains('open') && (event.target === nav || !menu.closest('header').contains(event.target))) {
      const restore = nav.contains(document.activeElement);
      closeMenu(); if (restore) menu.focus();
    }
  });
  matchMedia('(max-width: 960px)').addEventListener('change', () => closeMenu());

  $$('[data-copy]').forEach(button => button.addEventListener('click', async () => {
    const code = document.getElementById(button.dataset.copy);
    // innerText preserves the explicit line break between Homebrew commands.
    const command = code.innerText.trim();
    const status = $('#copy-status');
    try {
      await navigator.clipboard.writeText(command);
      status.textContent = 'Copied. Paste the command into Terminal to install.';
      button.querySelector('span').textContent = 'Copied';
      setTimeout(() => { button.querySelector('span').textContent = 'Copy'; }, 2000);
    } catch {
      const range = document.createRange();
      range.selectNodeContents(code);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      status.textContent = 'Clipboard unavailable. The command is selected so you can copy it manually.';
    }
  }));
})();
