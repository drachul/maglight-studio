/* On-screen approximation of the controller's effects, drawn on a roofline at dusk.
   The real firmware's maths isn't known; these mimic what each effect looks like. */
(function () {
  const N = 96;                                   // bulbs drawn along the eaves
  const WARM = [255, 236, 205];                    // tint used for the dedicated white channel

  // Scene in a fixed 1000 x 300 coordinate space, scaled to fit the canvas.
  const SW = 1000, SH = 300, GROUND = 282;
  // Light runs along the fascia, in install order: garage eave, main gable, porch gable
  const RUNS = [
    [[126, 196], [394, 196]],
    [[362, 152], [550, 66], [738, 152]],
    [[706, 206], [790, 168], [874, 206]],
  ];

  const clamp = (v, a = 0, b = 255) => Math.max(a, Math.min(b, v));
  const frac = x => x - Math.floor(x);
  function hash(a, b) {                            // deterministic 0..1 noise
    const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
    return s - Math.floor(s);
  }
  function mix(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }
  function scale(c, k) { return [c[0] * k, c[1] * k, c[2] * k]; }

  // [r,g,b,w,brightness] -> displayed rgb
  function toRGB(c) {
    const [r, g, b, w = 0, bri = 255] = c;
    const k = bri / 255, wk = w / 255;
    return [clamp((r + WARM[0] * wk) * k), clamp((g + WARM[1] * wk) * k), clamp((b + WARM[2] * wk) * k)];
  }

  // N bulb positions spread evenly along the light runs (scene coordinates)
  function positions() {
    const segs = [];
    RUNS.forEach(run => { for (let i = 1; i < run.length; i++) segs.push([run[i - 1], run[i]]); });
    const lens = segs.map(([a, b]) => Math.hypot(b[0] - a[0], b[1] - a[1]));
    const total = lens.reduce((x, y) => x + y, 0);
    const out = [];
    for (let k = 0; k < N; k++) {
      let dist = (k + 0.5) / N * total, i = 0;
      while (dist > lens[i] && i < lens.length - 1) { dist -= lens[i]; i++; }
      const [a, b] = segs[i], t = dist / lens[i];
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t + 2]);
    }
    return out;
  }

  // ---- static night scene (drawn once per resize into an offscreen canvas) ----
  function poly(ctx, pts, fill) { ctx.beginPath(); pts.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)); ctx.closePath(); ctx.fillStyle = fill; ctx.fill(); }
  function windowPane(ctx, x, y, w, h, lit) {
    ctx.fillStyle = "#151a2c"; ctx.fillRect(x - 3, y - 3, w + 6, h + 6);          // trim
    const g = ctx.createLinearGradient(0, y, 0, y + h);
    g.addColorStop(0, lit ? "rgba(255,205,140,.55)" : "rgba(90,105,150,.18)");
    g.addColorStop(1, lit ? "rgba(255,170,90,.35)" : "rgba(60,70,110,.12)");
    ctx.fillStyle = g; ctx.fillRect(x, y, w, h);
    ctx.fillStyle = "#151a2c";                                                    // mullions
    ctx.fillRect(x + w / 2 - 1, y, 2, h); ctx.fillRect(x, y + h / 2 - 1, w, 2);
  }
  function drawScene(ctx) {
    // sky
    const sky = ctx.createLinearGradient(0, 0, 0, SH);
    sky.addColorStop(0, "#0f1428"); sky.addColorStop(0.55, "#1f2547"); sky.addColorStop(1, "#3a3462");
    ctx.fillStyle = sky; ctx.fillRect(-2000, -2000, SW + 4000, SH + 4000);
    for (let i = 0; i < 90; i++) {                                                // stars
      const x = hash(i, 1) * SW, y = hash(i, 2) * 150, r = hash(i, 3) * 0.9 + 0.3;
      ctx.fillStyle = `rgba(230,235,255,${0.25 + hash(i, 4) * 0.5})`;
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    }
    const moon = ctx.createRadialGradient(905, 48, 0, 905, 48, 60);               // moon + halo
    moon.addColorStop(0, "rgba(255,250,235,.95)"); moon.addColorStop(0.18, "rgba(255,250,235,.9)");
    moon.addColorStop(0.2, "rgba(200,210,255,.12)"); moon.addColorStop(1, "rgba(200,210,255,0)");
    ctx.fillStyle = moon; ctx.beginPath(); ctx.arc(905, 48, 60, 0, Math.PI * 2); ctx.fill();

    // distant tree line
    ctx.fillStyle = "#141a30";
    ctx.beginPath(); ctx.moveTo(-2000, GROUND);
    for (let x = -40; x <= SW + 40; x += 18) ctx.lineTo(x, 236 - hash(x, 9) * 26);
    ctx.lineTo(SW + 2000, GROUND); ctx.closePath(); ctx.fill();

    const wall = "#1c2238", wallDark = "#171c30", roof = "#0d1120", fascia = "#262d48";
    // garage wing (side-gable roof)
    ctx.fillStyle = wall; ctx.fillRect(140, 196, 240, GROUND - 196);
    poly(ctx, [[126, 196], [394, 196], [366, 158], [154, 158]], roof);
    // main two-storey house (front gable) + chimney
    ctx.fillStyle = "#11162a"; ctx.fillRect(626, 74, 26, 60);
    ctx.fillStyle = wallDark; ctx.fillRect(380, 152, 340, GROUND - 152);
    poly(ctx, [[362, 152], [550, 66], [738, 152]], roof);
    poly(ctx, [[392, 152], [550, 80], [708, 152]], "#1a2036");                     // gable wall
    // porch (front gable)
    ctx.fillStyle = wall; ctx.fillRect(720, 206, 140, GROUND - 206);
    poly(ctx, [[706, 206], [790, 168], [874, 206]], roof);
    poly(ctx, [[730, 206], [790, 179], [850, 206]], "#1e2440");

    // siding lines
    ctx.strokeStyle = "rgba(255,255,255,.035)"; ctx.lineWidth = 1;
    for (let y = 160; y < GROUND; y += 7) {
      ctx.beginPath(); ctx.moveTo(380, y); ctx.lineTo(720, y); ctx.stroke();
      if (y > 198) { ctx.beginPath(); ctx.moveTo(140, y); ctx.lineTo(380, y); ctx.stroke(); }
      if (y > 208) { ctx.beginPath(); ctx.moveTo(720, y); ctx.lineTo(860, y); ctx.stroke(); }
    }
    // fascia boards under the lights
    ctx.strokeStyle = fascia; ctx.lineWidth = 4; ctx.lineCap = "round";
    RUNS.forEach(run => { ctx.beginPath(); run.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)); ctx.stroke(); });

    // garage door with panels
    ctx.fillStyle = "#20273f"; ctx.fillRect(170, 214, 180, GROUND - 214);
    ctx.strokeStyle = "rgba(0,0,0,.35)"; ctx.lineWidth = 1.5;
    for (let y = 214 + 17; y < GROUND; y += 17) { ctx.beginPath(); ctx.moveTo(170, y); ctx.lineTo(350, y); ctx.stroke(); }
    // windows: upstairs, gable, downstairs
    windowPane(ctx, 412, 170, 44, 38, true); windowPane(ctx, 528, 170, 44, 38, false); windowPane(ctx, 644, 170, 44, 38, true);
    windowPane(ctx, 535, 112, 30, 24, false);
    windowPane(ctx, 412, 226, 60, 40, true); windowPane(ctx, 628, 226, 60, 40, false);
    // front door under the porch, with a little porch light
    ctx.fillStyle = "#151a2c"; ctx.fillRect(771, 224, 38, GROUND - 224);
    ctx.fillStyle = "#2a2135"; ctx.fillRect(775, 228, 30, GROUND - 228);
    const pl = ctx.createRadialGradient(818, 230, 0, 818, 230, 26);
    pl.addColorStop(0, "rgba(255,210,150,.55)"); pl.addColorStop(1, "rgba(255,210,150,0)");
    ctx.fillStyle = pl; ctx.fillRect(790, 204, 56, 56);

    // ground, driveway, shrubs, trees
    ctx.fillStyle = "#0b0f1d"; ctx.fillRect(-2000, GROUND, SW + 4000, 2000);
    poly(ctx, [[170, GROUND], [350, GROUND], [380, SH + 30], [130, SH + 30]], "#121728");
    ctx.fillStyle = "#0a0e1a";
    [[400, 278, 22], [445, 280, 18], [690, 279, 20], [870, 281, 16]].forEach(([x, y, r]) => {
      ctx.beginPath(); ctx.ellipse(x, y, r * 1.4, r, 0, Math.PI, 0); ctx.fill(); });
    const conifer = (x, h, w) => poly(ctx, [[x, GROUND - h], [x + w, GROUND], [x - w, GROUND]], "#090c17");
    conifer(70, 150, 38); conifer(110, 105, 28); conifer(950, 130, 34);
  }

  // position along the run for directional effects (0..N)
  function dirPos(i, dir, t, rate) {
    const mid = (N - 1) / 2, d = Math.abs(i - mid);
    switch (dir) {
      case 1: return N - 1 - i;                    // left
      case 2: return d;                            // middle to sides
      case 3: return mid - d;                      // sides to middle
      case 4: return Math.floor(t * rate / 4) % 2 ? mid - d : d;   // out-in, alternating
      default: return i;                           // right
    }
  }

  function frameColors(p, t) {
    const cols = (p.colors && p.colors.length ? p.colors : [[255, 255, 255, 0, 255]]).map(toRGB);
    const n = cols.length;
    const bg = toRGB([...(p.bg || [0, 0, 0, 0]), 255]);
    const sp = clamp(p.speed || 5, 1, 10);
    const rate = 0.25 + sp * 0.35;                 // cycles per second-ish
    const vel = 2 + sp * 4;                        // bulbs per second
    const gk = (p.brightness ?? 255) / 255;
    const dir = p.direction || 0;
    const pick = x => cols[((Math.floor(x) % n) + n) % n];
    const smooth = x => { const a = Math.floor(x); return mix(pick(a), pick(a + 1), frac(x)); };
    const out = new Array(N);

    for (let i = 0; i < N; i++) {
      const pos = dirPos(i, dir, t, rate);
      let c;
      switch (p.effect) {
        case 0:  c = pick(i); break;                                            // Pectrum: static repeat
        case 1: { const k = 0.5 - 0.5 * Math.cos(t * rate * Math.PI);           // Breathing
                  c = scale(pick(t * rate / 2), k); break; }
        case 2:  c = smooth(t * rate / 2); break;                               // Gradual: whole run fades
        case 3:  c = pick((pos - t * vel) / 3); break;                          // Chase
        case 4: { const b = Math.floor((pos - t * vel) / 3);                    // Marquee: blocks with gaps
                  c = ((b % 2) + 2) % 2 ? bg : pick(b / 2); break; }
        case 5:  c = smooth((pos - t * vel) / 6); break;                        // Flowing
        case 6: { const head = frac(t * vel / N) * N;                          // Around: one group circling
                  const d = ((pos - head) % N + N) % N;
                  c = d < N / 4 ? pick(d / 3) : bg; break; }
        case 7: { const slot = Math.floor(t * rate * 2 + hash(i, 1) * 10);       // Star: twinkles
                  const on = hash(i, slot) > 0.85, fade = 1 - frac(t * rate * 2 + hash(i, 1) * 10);
                  c = on ? mix(bg, pick(hash(i, slot + 7) * n), fade) : bg; break; }
        case 8: { const filled = frac(t * rate / 6) * N * 1.15;                  // Stack: fills up
                  c = i < filled ? pick(Math.floor(t * rate / 6)) : bg; break; }
        case 9: { const head = frac(t * vel / N) * N, d = ((head - pos) % N + N) % N;   // Ghost: comet
                  c = d < 14 ? scale(pick(t * vel / N), Math.pow(1 - d / 14, 2)) : bg; break; }
        case 10: { const head = frac(t * vel / N) * N, d = pos - head;           // Pacman: eats the dots
                   c = d >= 0 && d < 2 ? [255, 215, 0] : d > 0 && Math.floor(pos) % 4 === 0 ? pick(pos / 4) : bg; break; }
        case 11: { const k = 0.5 + 0.5 * Math.sin(i / 5 - t * rate * 3);         // Undulation: waves
                   c = scale(pick(i / 12 - t * rate / 3), 0.15 + 0.85 * k); break; }
        case 12: { let k = 0;                                                     // Multi Pulse
                   for (let j = 0; j < 3; j++) { const c0 = (j + 0.5) * N / 3, r = frac(t * rate / 2 + j / 3) * N / 6;
                     k = Math.max(k, 1 - Math.min(1, Math.abs(Math.abs(i - c0) - r) / 2.5)); }
                   c = mix(bg, pick(t * rate / 2), k); break; }
        case 13: { const grow = frac(t * rate / 5) * (N / 2 + 6);                // Expanse: grows from the middle
                   c = Math.abs(i - (N - 1) / 2) < grow ? pick(Math.floor(t * rate / 5)) : bg; break; }
        case 14: c = smooth(i / (N / n) - t * rate / 8); break;                  // Gradient
        case 15: { const cpos = (0.5 + 0.45 * Math.sin(t * rate)) * N;           // Spotlight
                   const k = Math.max(0.15, 1 - Math.abs(i - cpos) / 9); c = scale(pick(i), k); break; }
        case 16: c = scale(pick(i), 0.35 + 0.65 * hash(i, Math.floor(t * (6 + sp * 2)))); break;   // Flicker
        case 17: { const slot = Math.floor(t * (2 + sp));                         // Glitch
                   const seg = Math.floor(i / 8); c = hash(seg, slot) > 0.75 ? pick(hash(seg, slot + 3) * n) : pick(i); break; }
        case 18: { let k = 0, col = bg;                                           // Fireworks
                   for (let j = 0; j < 3; j++) { const slot = Math.floor(t * rate / 2 + j / 3);
                     const ctr = hash(j, slot) * N, age = frac(t * rate / 2 + j / 3), d = Math.abs(i - ctr);
                     const kk = Math.max(0, 1 - Math.abs(d - age * 12) / 2.5) * (1 - age);
                     if (kk > k) { k = kk; col = pick(hash(slot, j + 9) * n); } }
                   c = mix(bg, col, k); break; }
        case 19: c = pick(i + 3 * Math.sin(t * rate * 1.5)); break;              // Sway
        case 20: { const sp2 = (window.MAGLIGHT_SPACING || {})[dir] || { on: 1, off: 1 };   // IsoFade
                   const grp = sp2.on + sp2.off, inOn = i % grp < sp2.on, g = Math.floor(i / grp);
                   const k = 0.5 + 0.5 * Math.cos(t * rate * Math.PI + (g % 2) * Math.PI);
                   c = inOn ? scale(pick(g), k) : bg; break; }
        case 24: c = smooth(pos / 8 - t * rate); break;                           // Roll
        case 25: { const grow = frac(t * rate / 5) * (N / 2 + 6);                 // Extend: grows from the ends
                   c = Math.min(i, N - 1 - i) < grow ? pick(Math.floor(t * rate / 5)) : bg; break; }
        case 26: { const f = hash(i, Math.floor(t * (8 + sp))) * 0.6 + 0.4;       // Flame
                   c = scale(mix(pick(i / 4), [255, 120, 20], 0.25 * hash(i, 3)), f); break; }
        default: c = pick(i);
      }
      out[i] = scale(c, gk);
    }
    return out;
  }

  class HousePreview {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext("2d");
      this.pattern = null;
      this.start = performance.now();
      this.pts = positions();
      this.reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      new ResizeObserver(() => this.resize()).observe(canvas);
      this.resize();
      const loop = now => { this.draw((now - this.start) / 1000); requestAnimationFrame(loop); };
      requestAnimationFrame(loop);
    }
    resize() {
      const dpr = window.devicePixelRatio || 1, r = this.canvas.getBoundingClientRect();
      if (!r.width || !r.height) return;
      this.canvas.width = Math.round(r.width * dpr);
      this.canvas.height = Math.round(r.height * dpr);
      this.w = r.width; this.h = r.height;
      // fit the scene: fill the height, centre horizontally
      this.k = Math.min(this.w / SW * 1.25, this.h / SH);
      this.ox = (this.w - SW * this.k) / 2;
      this.oy = this.h - SH * this.k;
      this.dpr = dpr;
      this.bg = document.createElement("canvas");
      this.bg.width = this.canvas.width; this.bg.height = this.canvas.height;
      const b = this.bg.getContext("2d");
      b.setTransform(dpr * this.k, 0, 0, dpr * this.k, dpr * this.ox, dpr * this.oy);
      drawScene(b);
    }
    set(pattern) { this.pattern = pattern; }
    draw(t) {
      const { ctx } = this;
      if (!this.w || !this.bg) return;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = "source-over";
      ctx.drawImage(this.bg, 0, 0);
      if (!this.pattern) return;
      const cols = frameColors(this.pattern, this.reduced ? 0 : t);
      ctx.setTransform(this.dpr * this.k, 0, 0, this.dpr * this.k, this.dpr * this.ox, this.dpr * this.oy);
      ctx.globalCompositeOperation = "lighter";
      this.pts.forEach(([x, y], i) => {
        const [r, g, b] = cols[i];
        if (r + g + b < 6) return;
        const c = `${r | 0},${g | 0},${b | 0}`;
        // soft wash on the wall below the bulb
        const wash = ctx.createRadialGradient(x, y + 10, 0, x, y + 10, 22);
        wash.addColorStop(0, `rgba(${c},.10)`); wash.addColorStop(1, `rgba(${c},0)`);
        ctx.fillStyle = wash; ctx.fillRect(x - 22, y - 12, 44, 44);
        // glow
        const grd = ctx.createRadialGradient(x, y, 0, x, y, 7);
        grd.addColorStop(0, `rgba(${c},.8)`); grd.addColorStop(1, `rgba(${c},0)`);
        ctx.fillStyle = grd; ctx.beginPath(); ctx.arc(x, y, 7, 0, Math.PI * 2); ctx.fill();
        // bulb
        ctx.fillStyle = `rgb(${Math.min(255, r + 70) | 0},${Math.min(255, g + 70) | 0},${Math.min(255, b + 70) | 0})`;
        ctx.beginPath(); ctx.arc(x, y, 1.7, 0, Math.PI * 2); ctx.fill();
      });
    }
  }

  window.MaglightPreview = { HousePreview, toRGB, frameColors };
})();
