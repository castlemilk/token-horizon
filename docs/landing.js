/* Token Horizon's interactive, illustrative product tour.
 * No provider calls, analytics, animation framework or video download.
 * All values below are deliberately fixed demo data, not plan entitlements. */
(() => {
  'use strict';
  document.documentElement.classList.add('js');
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
  function chart(values, start, middle) {
    const bars = values.map(h => `<i style="height:${h}%"></i>`).join('');
    return `<div class="demo-chart" aria-hidden="true">${bars}</div>
      <div class="axis"><span>${start}</span><span>${middle}</span><span>Now</span></div>`;
  }
  function meter(label, percent, note) {
    return `<div><div class="reading"><strong>${label}</strong><span>${percent}% used · ${note}</span></div>
      <div class="track"><i style="width:${percent}%"></i></div></div>`;
  }
  const codex = meter(brand('Codex', 'openai'), 42, 'resets in 4h 08m');
  const claude = meter(brand('Claude', 'anthropic'), 64, 'resets in 2h 14m');
  const row = (label, value) => `<div class="reading"><strong>${label}</strong><span>${value}</span></div>`;
  const total = (label, value, note) => `<div class="reading"><div>${label}<b>${value}</b></div><div>${note}</div></div>`;
  const scenes = {
    notch: () => total('Tokens today', '1.84M', '<strong>$4.82</strong> estimated cost<br>284 requests')
      + chart(hours, '12 am', '12 pm') + codex + claude,
    widgets: widget,
    dashboard: () => total('Tokens today', '1.84M', '284 requests<br>$4.82 estimated cost')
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

  const windows = [
    ['Today', '1.84M', 24, '12 am', '12 pm'], ['Last 7 days', '8.7M', 7, 'Mon', 'Thu'],
    ['Last 17 weeks', '142M', 17, 'Week 1', 'Week 9'], ['Last 30 days', '36.2M', 30, 'Day 1', 'Day 15'],
    ['Last 12 months', '426M', 12, 'Oct', 'Apr']
  ];
  function widget() {
    const [label, value, count, start, middle] = windows[period];
    const values = hours.concat(hours).slice(0, count);
    const graph = activity
      ? `<div class="heatmap" aria-hidden="true">${values.map(v => `<i style="opacity:${v/100}"></i>`).join('')}</div>`
      : chart(values, start, middle);
    return total('Tokens', value, label) + graph +
      `<div class="widget-tools"><select aria-label="Widget time window" id="window-picker">
        ${windows.map(([name], i) => `<option ${i === period ? 'selected' : ''}>${name}</option>`).join('')}
      </select><button type="button" id="widget-mode" aria-pressed="${activity}">Activity</button></div>`;
  }

  const preview = $('#showcase');
  const picker = $('#tour-feature');
  const screen = $('#tour-screen');
  let period = 1;
  let activity = false;
  function render() {
    screen.dataset.scene = picker.value;
    screen.innerHTML = scenes[picker.value]();
  }
  picker.addEventListener('change', render);
  screen.addEventListener('change', event => {
    if (event.target.id !== 'window-picker') return;
    period = event.target.selectedIndex;
    render();
    $('#window-picker').focus({ preventScroll: true });
  });
  screen.addEventListener('click', event => {
    if (event.target.id !== 'widget-mode') return;
    activity = !activity;
    render();
    $('#widget-mode').focus({ preventScroll: true });
  });
  $('.tour-controls').hidden = false;
  render();

  // Move the same preview into the dialog so its selection and controls survive.
  const dialog = $('#demo-dialog');
  const expand = $('#expand-demo');
  const home = preview.parentElement;
  expand.addEventListener('click', () => {
    if (dialog.open) return dialog.close();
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

  const menu = $('.menu-toggle');
  const nav = $('#main-nav');
  function closeMenu() {
    nav.classList.remove('open'); menu.setAttribute('aria-expanded', 'false');
    window.TokenHorizonExploreNav?.close({ immediate: true });
  }
  menu.addEventListener('click', () => { const open = nav.classList.toggle('open'); menu.setAttribute('aria-expanded', String(open)); });
  nav.addEventListener('click', event => { if (event.target.closest('a')) closeMenu(); });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !event.defaultPrevented && nav.classList.contains('open')) { closeMenu(); menu.focus(); }
  });
  document.addEventListener('click', event => {
    if (nav.classList.contains('open') && !menu.closest('header').contains(event.target)) {
      const restore = nav.contains(document.activeElement);
      closeMenu(); if (restore) menu.focus();
    }
  });
  matchMedia('(max-width: 1200px)').addEventListener('change', () => closeMenu());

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
