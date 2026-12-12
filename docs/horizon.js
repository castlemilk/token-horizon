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
  const particles = [];
  let white, radius, core;
  let w, h, frame, last, time = 0, visible = true, paused = motion.matches;

  // Rasterize each character once so animation never needs text layout.
  function typeset() {
    glyphs.width = w * ramp.length;
    glyphs.height = h;
    const pen = glyphs.getContext('2d');
    pen.font = `bold ${Math.floor(w * 1.66)}px monospace`;
    pen.textAlign = 'center';
    pen.textBaseline = 'middle';
    for (let i = 1; i < ramp.length; i++) {
      const t = i / (ramp.length - 1);
      const bright = `rgb(${48 + 207 * t},${58 + 197 * t},${78 + 177 * t})`;
      const dark = `rgb(${205 - 205 * t},${211 - 211 * t},${222 - 222 * t})`;
      pen.fillStyle = white ? dark : bright;
      pen.fillText(ramp[i], w * (i + .5), h / 2);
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
    white = document.documentElement.dataset.theme === 'light';
    radius = Math.min(height * .302, width * .238);
    w = Math.max(Math.round(5 * scale), Math.round(radius / 23), Math.ceil(width / 320));
    h = Math.round(w * 1.5);
    typeset();
    cells.length = particles.length = 0;
    const cx = width / 2, cy = height * .53;
    core = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
    if (white) {
      core.addColorStop(.635, '#fff');
      core.addColorStop(.65, '#e3ebfb');
      core.addColorStop(.666, '#50618470');
      core.addColorStop(.74, '#6a7b9b25');
      core.addColorStop(1, '#6a7b9b00');
      emit();
    } else {
      core.addColorStop(.75, '#000');
      core.addColorStop(.92, '#0b101b');
      core.addColorStop(1, 'transparent');
      projectDisk(width, height);
    }
    draw();
  }

  // Project the two lensed images once per size. Only their brightness
  // and the infalling streams need updating on each frame.
  function projectDisk(width, height) {
    glow.width = Math.ceil(width / w);
    glow.height = Math.ceil(height / h);
    const haze = glow.getContext('2d');
    haze.fillStyle = '#6182bd';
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
          x: i * w, y: j * h, seed, light: light * edge, rim: (rim + star) * edge,
          band: front ? z * 5.5 + orbit * 1.35 : arc * 40,
          phase: 6 * angle + distance * .54, speed: front ? 2.7 : 2.1
        });
      }
    }
  }

  // Successive packets share a narrow cone. Uniform azimuth and uniform
  // cos(inclination) distribute their axes over a sphere, without a disk.
  function emit() {
    const count = Math.round(radius / w * 152);
    for (let i = 0; i < count; i++) {
      const packet = Math.floor(i / 5);
      const noise = fraction(Math.sin(i * 31.27) * 43758.55);
      const mu = 2 * fraction(packet * .754877666) - 1;
      const angle = packet * 2.39996323 + (noise - .5) * .045;
      const size = .65 * radius * Math.sqrt(1 - mu * mu);
      particles.push({
        dx: size * Math.cos(angle), dy: size * Math.sin(angle),
        birth: fraction(Math.sin(packet * 34.17) * 45136.21 + i % 5 * .024),
        ink: .54 + .61 * noise
      });
    }
  }

  function outflow() {
    const {width, height} = canvas;
    for (const particle of particles) {
      // Outgoing radial Schwarzschild geodesic, E=1, L=0. With radius
      // in horizon units and proper time in Rs/c, dr/dτ = 1/√r.
      const age = 9 * fraction(particle.birth + time * .26);
      for (let k = 0; k < 4; k++) {
        const tau = age - k * .1;
        if (tau < 0) break;
        const r = (1 + 1.5 * tau) ** (2 / 3);
        const dx = particle.dx * r, dy = particle.dy * r;
        const distance2 = (dx * dx + dy * dy) / (radius * radius);
        if (distance2 < .65 ** 2) break;
        const x = width / 2 + dx, y = height * .53 + dy;
        const edge = Math.min(1, y / (.13 * height), (height - y) / (.13 * height),
          x / (.08 * width), (width - x) / (.08 * width));
        const value = particle.ink * (1 - age / 9) * (1 - .22 * k) * edge;
        const intensity = Math.min(1, value * (.98 + .32 / distance2));
        const index = Math.floor(intensity * (ramp.length - 1));
        if (index > 0) ctx.drawImage(glyphs, index * w, 0, w, h, Math.floor(x / w) * w, Math.floor(y / h) * h, w, h);
      }
    }
  }

  function infall() {
    const reach = canvas.width / (2 * radius);
    const count = Math.min(520, Math.round(radius / w * 18));
    for (let i = 0; i < count; i++) {
      const seed = fraction(i * .618034);
      const age = fraction(i * .414214 + time * (.22 + .32 * seed));
      const side = i % 2 ? -1 : 1;
      const spread = 2 * fraction(i * .754878) - 1;
      const angle = .149 + spread * spread * spread * .25;
      const distance = Math.min(reach, 1.2 + 4.8 * fraction(i * .819173));
      for (let k = 0; k < 3; k++) {
        const p = 1 - age + k * .023;
        if (p > 1) continue;
        const r = .88 + distance * p;
        const a = angle + spread * (.32 / r);
        const x = canvas.width / 2 + side * radius * r * Math.cos(a);
        const y = canvas.height * .53 + side * radius * r * Math.sin(a);
        const edge = Math.min(1, y / (.12 * canvas.height), (canvas.height - y) / (.12 * canvas.height));
        const intensity = (1 - p) * (1 - k * .19) * (.55 + seed * .45) * edge;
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
    if (white) {
      outflow();
      ctx.beginPath();
      ctx.arc(cx, cy, radius * .642, 0, 2 * Math.PI);
      ctx.fill();
      return;
    }
    ctx.drawImage(glow, 0, 0, w * glow.width, h * glow.height);
    for (const c of cells) {
      const p = c.phase + time * c.speed;
      const waves = .8 + .28 * Math.sin(c.band + p) + .21 * Math.sin(2.3 * c.band + 2 * p - .8 * time)
        + .17 * Math.cos(3 * p - c.band);
      const value = Math.max(c.rim, c.light * (waves + .38 * (c.seed - .5)));
      const brightness = Math.min(value, 1 - .15 * c.seed);
      const index = Math.min(ramp.length - 1, Math.floor(brightness * ramp.length + c.seed));
      if (index > 0) ctx.drawImage(glyphs, index * w, 0, w, h, c.x, c.y, w, h);
    }
    infall();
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
