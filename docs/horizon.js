// A fixed grid of ASCII cells. Project the disk once at each size, then
// move the bright filaments through the grid at different orbital speeds.
(() => {
  const canvas = document.querySelector('.horizon canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const button = document.querySelector('.horizon button');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const glyphs = document.createElement('canvas');
  const glow = document.createElement('canvas');
  const ramp = ' ..,:;-~=+/*xzuo%#@';
  const cells = [];
  let white, radius, core;
  let w, h, frame, last, time = 0, visible = true, paused = motion.matches;

  // Rasterize each character once so animation never needs text layout.
  function typeset() {
    glyphs.width = w * ramp.length;
    glyphs.height = h * 2;
    const pen = glyphs.getContext('2d');
    pen.font = `bold ${Math.floor(w * 1.66)}px monospace`;
    pen.textAlign = 'center';
    pen.textBaseline = 'middle';
    for (let i = 1; i < ramp.length; i++) {
      const t = i / (ramp.length - 1);
      const bright = `rgb(${48 + 207 * t},${58 + 197 * t},${78 + 177 * t})`;
      const dark = `rgb(${205 - 205 * t},${211 - 211 * t},${222 - 222 * t})`;
      pen.fillStyle = white ? bright : dark;
      pen.fillText(ramp[i], w * (i + .5), h / 2);
      pen.fillStyle = white ? dark : bright;
      pen.fillText(ramp[i], w * (i + .5), h * 1.5);
    }
  }

  const peak = x => Math.exp(-x * x);
  const fraction = n => n - Math.floor(n);

  function project() {
    const scale = Math.min(devicePixelRatio, 2);
    canvas.width = Math.round(canvas.clientWidth * scale);
    canvas.height = Math.round(canvas.clientHeight * scale);
    const {width, height} = canvas;
    if (!width || !height) return;
    white = document.documentElement.dataset.theme === 'dark';
    radius = Math.min(height * .302, width * .238);
    w = Math.max(Math.round(5 * scale), Math.round(radius / 23), Math.ceil(width / 320));
    h = Math.round(w * 1.5);
    typeset();
    const cx = width / 2, cy = height * .53;
    core = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
    core.addColorStop(.65, white ? '#fff' : '#000');
    core.addColorStop(.78, white ? '#eef4ff' : '#06080c');
    core.addColorStop(.815, white ? '#c5d9ff' : '#161a24');
    core.addColorStop(.825, 'transparent');
    glow.width = Math.ceil(width / w);
    glow.height = Math.ceil(height / h);
    const haze = glow.getContext('2d');
    haze.fillStyle = white ? '#d4e2ff' : '#17223b';
    cells.length = 0;
    for (let j = 0; j < glow.height; j++) {
      const edge = Math.min(1, (height - j * h) / (.11 * height), j * h / (.11 * height));
      for (let i = 0; i < glow.width; i++) {
        const dx = ((i + .5) * w - width / 2) / radius;
        const dy = ((j + .5) * h - height * .53) / radius;
        const x = dx * .989 + dy * .148;
        const y = dy * .989 - dx * .148;
        const r = Math.hypot(x, y);
        const seed = fraction(Math.sin(i * 31.27 + j * 71.93) * 43758.55);

        // The bright rear disk arches above the shadow. Its narrower
        // secondary image curls around the underside of the photon ring.
        const arc = r - 1 - Math.max(0, -y) * .11;
        const halo = (1.15 * peak(arc / .115) + .51 * peak((arc - .13) / .205))
          * (y > 0 ? .54 : 1) * (r > .95 ? 1 : 0);
        const rim = .87 * peak((r - .938) / .038);

        // Foreshortening and lensing lift the two wings of the near disk.
        const z = (y - .08 - .305 / (1 + x * x * .9)) / (.089 + .008 * x * x);
        const orbit = Math.hypot(x, z);
        const belt = (1.1 * peak(z / .87) + .38 * peak(z / 2.1)
          + .33 * peak((z + 1.15) / .23) + .21 * peak((z - 1.65) / .33))
          / (1 + .071 * x * x);
        const light = Math.max(halo, belt) * (1 - .47 * x / (1 + Math.abs(x)));
        const star = r > 1.48 && seed > .981 ? (seed - .981) * 11 : 0;
        if (light + rim + star < .02) continue;
        const front = belt > halo;
        const distance = front ? orbit : r;
        const angle = front ? -Math.asinh(x / 2) : Math.atan2(y, x);
        haze.globalAlpha = Math.min(.25, (light * .14 + rim * .15) * edge);
        haze.fillRect(i, j, 1, 1);
        cells.push({
          x: i * w, y: j * h, ink: r < .82 ? h : 0, seed, light: light * edge, rim: (rim + star) * edge,
          band: front ? z * 5.5 + orbit * 1.35 : arc * 40,
          phase: 6 * angle + distance * .54, speed: front ? 2.7 : 2.1
        });
      }
    }
    draw();
  }

  // Trace each streak from the rim. The leading glyph travels away from
  // the white hole, or spirals in and disappears into the black hole.
  function stream() {
    const reach = canvas.width / (2 * radius);
    const count = Math.min(520, Math.round(radius / w * 18));
    for (let i = 0; i < count; i++) {
      const seed = fraction(i * .618034);
      const age = fraction(i * .414214 + time * (.22 + .32 * seed));
      const side = i % 2 ? -1 : 1;
      const spread = 2 * fraction(i * .754878) - 1;
      const jet = white && i % 5 < 3;
      const angle = .149 + spread * spread * spread * (white ? .65 : .25);
      const distance = jet ? 2.3 : Math.min(reach, 1.2 + 4.8 * fraction(i * .819173));
      for (let k = 0; k < (jet ? 5 : 3); k++) {
        const p = white ? age - k * .023 : 1 - age + k * .023;
        if (p < 0 || p > 1) continue;
        const r = .88 + distance * p;
        const a = jet ? -1.07 + .75 * p + spread * (.08 + p * .32) : angle + spread * (.32 / r);
        const x = canvas.width / 2 + side * radius * r * Math.cos(a);
        const y = canvas.height * .53 + side * radius * r * Math.sin(a);
        const edge = Math.min(1, y / (.12 * canvas.height), (canvas.height - y) / (.12 * canvas.height));
        const intensity = (1 - p) * (1 - k * .19) * (.55 + seed * .45) * edge * (jet ? 1.45 : 1);
        const index = Math.floor(Math.min(1, intensity) * (ramp.length - 1));
        if (index > 0) ctx.drawImage(glyphs, index * w, 0, w, h, Math.floor(x / w) * w, Math.floor(y / h) * h, w, h);
      }
    }
  }

  function draw() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const cx = canvas.width / 2, cy = canvas.height * .53;
    ctx.fillStyle = core;
    ctx.fillRect(cx - radius, cy - radius, 2 * radius, 2 * radius);
    ctx.drawImage(glow, 0, 0, w * glow.width, h * glow.height);
    const phase = white ? time : -time;
    for (const c of cells) {
      const p = c.phase - phase * c.speed;
      const waves = .8 + .28 * Math.sin(c.band + p) + .21 * Math.sin(2.3 * c.band + 2 * p + .8 * phase)
        + .17 * Math.cos(3 * p - c.band);
      const value = Math.max(c.rim, c.light * (waves + .38 * (c.seed - .5)));
      const brightness = Math.min(value, 1 - .15 * c.seed);
      const index = Math.min(ramp.length - 1, Math.floor(brightness * ramp.length + c.seed));
      if (index > 0) ctx.drawImage(glyphs, index * w, c.ink, w, h, c.x, c.y, w, h);
    }
    stream();
  }

  function tick(now) {
    if (now - last >= 1000 / 24) {
      time += Math.min(.1, (now - last) / 1000);
      last = now;
      draw();
    }
    frame = requestAnimationFrame(tick);
  }

  function sync() {
    cancelAnimationFrame(frame);
    if (!paused && visible && !document.hidden) {
      last = performance.now();
      frame = requestAnimationFrame(tick);
    }
    button.setAttribute('aria-label', paused ? 'Play animation' : 'Pause animation');
    button.querySelector('path').setAttribute('d', paused ? 'M6 4L19 12L6 20Z' : 'M8 5v14M16 5v14');
  }

  button.addEventListener('click', () => { paused = !paused; sync(); });
  motion.addEventListener('change', () => { paused = motion.matches; sync(); });
  window.addEventListener('th:themechange', project);
  document.addEventListener('visibilitychange', sync);
  new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; sync(); }).observe(canvas);
  new ResizeObserver(project).observe(canvas);
  button.hidden = false;
  sync();
})();
