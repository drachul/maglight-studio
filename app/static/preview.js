/* On-screen approximation of the controller's effects, drawn on a roofline at dusk.
   The effect models below were matched to camera captures of a real controller. */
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

  // ---- effect model, measured from camera captures of the real controller ----
  // Everything runs on one clock: a "tick" of (11 - speed) x 0.05 s (0.5 s at speed 1,
  // 0.05 s at speed 10). Moving effects advance exactly one bulb per tick. Along the
  // string the colours of a moving pattern run in reverse list order, so each bulb shows
  // colour 1, then 2, then 3 as the pattern passes it.
  const FADE = 26;                                 // ticks per colour for the fading effects
  const tickSeconds = sp => (11 - clamp(sp || 5, 1, 10)) * 0.05;
  const MOVING = new Set([3, 4, 5, 6, 9, 10, 13, 18, 24, 25, 26]);   // effects that sweep in from the start

  // Where bulb i sits on the effect's path, and how long the path is (ticks per pass).
  function path(i, dir, k) {
    const mid = (N - 1) / 2, d = Math.abs(i - mid);
    switch (dir) {
      case 1: return { pos: N - 1 - i, len: N };                       // left
      case 2: return { pos: d, len: N / 2 };                           // middle to sides
      case 3: return { pos: mid - d, len: N / 2 };                     // sides to middle
      case 4: return { pos: Math.floor(k / (N / 2)) % 2 ? d : mid - d, len: N / 2 };   // out-in: alternates each pass
      default: return { pos: i, len: N };                              // right
    }
  }
  const tri = x => 1 - Math.abs(2 * frac(x) - 1);                     // 0..1..0 triangle wave

  // Stack-style fill of a run of S bulbs: dots travel from the start and pile up at the end.
  function stackFill(p, k, S, cols, bg, comet) {
    const total = S * (S + 1) / 2, cycle = total + 2 * S;              // fill, hold, then dark
    const c = Math.floor(k / cycle), kk = k - c * cycle, col = cols[c % cols.length];
    if (kk >= total) return kk < total + S ? col : bg;
    // which dot is moving: dot j starts after sum_{m<j}(S-m) ticks
    const j = Math.floor(((2 * S + 1) - Math.sqrt((2 * S + 1) ** 2 - 8 * kk)) / 2);
    const head = kk - (j * S - j * (j - 1) / 2);
    if (p >= S - j) return col;                                         // already stacked
    const d = head - p;
    if (d >= 0 && d < comet) return scale(col, 1 - d / comet);
    return bg;
  }

  function frameColors(p, t) {
    if (p.lamps) {                                    // fixed per-bulb colours, stretched over the roofline
      const gk = (p.brightness ?? 255) / 255, L = p.lamps.length;
      return Array.from({ length: N }, (_, i) => scale(toRGB(p.lamps[Math.min(L - 1, Math.floor(i * L / N))]), gk));
    }
    const cols = (p.colors && p.colors.length ? p.colors : [[255, 255, 255, 0, 255]]).map(toRGB);
    const n = cols.length;
    const bg = toRGB([...(p.bg || [0, 0, 0, 0]), 255]);
    const k = t / tickSeconds(p.speed), ki = Math.floor(k);
    const gk = (p.brightness ?? 255) / 255;
    const dir = p.direction || 0;
    const pick = x => cols[((Math.floor(x) % n) + n) % n];
    const smooth = x => { const a = Math.floor(x); return mix(pick(a), pick(a + 1), frac(x)); };
    const out = new Array(N);

    for (let i = 0; i < N; i++) {
      const { pos, len } = path(i, dir, k);
      const u = k - pos, ui = Math.floor(u);                            // ticks since the pattern reached this bulb
      let c;
      if (MOVING.has(p.effect) && u < 0) { out[i] = scale(bg, gk); continue; }
      switch (p.effect) {
        case 0: c = pick(i); break;                                     // Pectrum: colours repeat bulb by bulb
        case 1: c = scale(pick(k / FADE), Math.sin(Math.PI * frac(k / FADE))); break;   // Breathing: whole run, one colour at a time
        case 2: c = smooth(k / FADE); break;                            // Gradual: whole run crossfades
        case 3: c = pick(-ui); break;                                   // Chase: one bulb per colour, moving
        case 4: { const m = ((ui % 5) + 5) % 5;                         // Marquee: chase with every 5th bulb dark
                  c = m === 4 ? bg : pick(-ui); break; }
        case 5: { const m = ((ui % (2 * n)) + 2 * n) % (2 * n);        // Flowing: n coloured bulbs, n dark
                  c = m < n ? pick(-m) : bg; break; }
        case 6: c = pick(-Math.floor(u / len)); break;                  // Around: colour wipes the whole run, then the next
        case 7: { const ph = hash(i, 5) * 3, slot = Math.floor((k + ph) / 3), age = frac((k + ph) / 3);   // Star: brief twinkles
                  c = hash(i, slot) > 0.975 ? mix(bg, pick(hash(slot, i) * n), 1 - age * 0.7) : bg; break; }
        case 8: c = stackFill(i, k, N, cols, bg, 5); break;            // Stack: dots run the whole length and pile up
        case 9: {                                                       // Ghost: one comet per pass
                  const L = n + 4, heads = dir === 4 ? [k % N, N - 1 - (k % N)] : [k % N];
                  const pp = dir === 4 ? i : pos;
                  c = bg;
                  if (dir === 2 || dir === 3) { if (k % N >= len) break; }   // half-length passes leave a gap
                  for (const h of heads) {
                    const d = (h === heads[0] ? h - pp : pp - h);
                    if (d >= 0 && d < L) c = d < n ? pick(d) : scale(pick(n - 1), 1 - (d - n + 1) / (L - n + 1));
                  }
                  break; }
        case 10: c = stackFill(((pos % 15) + 15) % 15, k, 15, cols, bg, 1); break;    // Pacman: stack in 15-bulb runs
        case 11: { const dip = 0.55 + 0.45 * Math.cos(Math.PI * tri(k / FADE));      // Undulation (approximate)
                   const drift = 0.5 * (1 + Math.sin(i / 6 - k / FADE * Math.PI));
                   c = scale(mix(pick(i), pick(i + 1), 0.6 * drift * drift), 1 - 0.5 * (1 - dip)); break; }
        case 12: {                                                      // Multi Pulse: a random bulb glows up, starts to fade,
                   // cuts to background, blinks back on once, then goes back to background.
                   // Each bulb keeps its own colour from the list, repeating along the string.
                   const SLOT = 40, ph = hash(i, 21) * SLOT, slot = Math.floor((k + ph) / SLOT), age = (k + ph) - slot * SLOT;
                   const UP = 8, DOWN = 4, LOW = 0.5;                     // ticks up, ticks fading, level when it cuts out
                   const col = pick(i);
                   c = bg;
                   if (hash(i, slot + 300) < 0.35) {
                     if (age < UP) c = mix(bg, col, age / UP);                          // glow up
                     else if (age < UP + DOWN) c = mix(bg, col, 1 - (1 - LOW) * (age - UP) / DOWN);   // start to glow down
                     else if (age >= UP + DOWN + 1 && age < UP + DOWN + 2) c = mix(bg, col, LOW);      // off one tick, back on one tick
                   }
                   break; }
        case 13: { const f = frac(u / 15);                              // Expanse: 15-bulb blocks, bright front, fading tail
                   c = scale(pick(-Math.floor(u / 15)), 1 - 0.75 * f); break; }
        case 14: c = smooth((i % n) + k / 24); break;                   // Gradient: every bulb steps to the next colour
        case 15: { c = bg;                                              // Spotlight: short one-colour bursts
                   const slot = Math.floor(k / 2), cell = Math.floor(i / 12);
                   if (hash(cell, slot) > 0.95) {
                     const a = cell * 12 + Math.floor(hash(cell, slot + 1) * 6), l = 3 + Math.floor(hash(cell, slot + 2) * 6);
                     if (i >= a && i < a + l) c = pick(hash(slot, cell) * n);
                   }
                   break; }
        case 16: c = ki % 2 ? bg : pick(ki / 2); break;                 // Flicker: whole run, colour / off / next colour
        case 17: { c = bg;                                              // Glitch: brief streaks of mixed colours
                   const slot = Math.floor(k / 2), cell = Math.floor(i / 8);
                   if (hash(cell, slot + 50) > 0.92) {
                     const a = cell * 8 + Math.floor(hash(cell, slot + 51) * 4), l = 3 + Math.floor(hash(cell, slot + 52) * 4);
                     if (i >= a && i < a + l) c = smooth(hash(slot, cell) * n + (i - a) / 2);
                   }
                   break; }
        case 18: { c = bg;                                              // Fireworks: a rocket runs, then bursts
                   for (let cell = Math.floor(pos / 40) - 1; cell <= Math.floor(pos / 40); cell++) {
                     const ph = hash(cell, 7) * 50, slot = Math.floor((k + ph) / 50), age = (k + ph) - slot * 50;
                     const fly = 18 + Math.floor(hash(cell, slot) * 16), x0 = cell * 40, col = pick(hash(slot, cell + 3) * n);
                     if (age < fly) {                                    // rocket with a short tail
                       const d = x0 + age - pos;
                       if (d >= 0 && d < 3) c = scale(col, 1 - d / 3);
                     } else {                                            // burst spreading both ways
                       const a = age - fly, r = Math.min(6, a * 0.7), fade = Math.max(0, 1 - a / 22);
                       const dd = Math.abs(pos - (x0 + fly));
                       if (dd <= r && fade > 0) c = mix(c, pick(hash(Math.floor(pos), slot) * n), fade * (1 - 0.4 * dd / 6));
                     }
                   }
                   break; }
        case 19: { const S = 30, seg = Math.floor(i / S), q = i % S, w = 6;   // Sway: a short band bounces back and forth
                   const b = tri(k / (2 * (S - w))) * (S - w), qq = seg % 2 ? S - 1 - q : q, d = qq - b;
                   c = d >= 0 && d < w ? smooth(d / w * n) : bg; break; }
        case 20: { const sp2 = (window.MAGLIGHT_SPACING || {})[dir] || { on: 1, off: 1 };   // IsoFade: lit bulbs fade together
                   const grp = sp2.on + sp2.off, inOn = i % grp < sp2.on;
                   const lit = Math.floor(i / grp) * sp2.on + (i % grp);
                   c = inOn ? scale(pick(-lit), 0.5 + 0.5 * Math.cos(2 * Math.PI * k / FADE)) : bg; break; }
        case 24: c = smooth(-u / 6); break;                             // Roll: smooth rainbow moving, 6 bulbs per colour
        case 25: c = pick(-Math.floor(u / 10)); break;                  // Extend: 10-bulb solid blocks moving
        case 26: { const x = u / 4, a = Math.floor(x);                  // Flame: moving warm noise with flicker
                   const v = hash(a, 11) + (hash(a + 1, 11) - hash(a, 11)) * frac(x);
                   const f = hash(i, Math.floor(k / 2) + 99);
                   c = scale(smooth(Math.pow(v, 3.5) * (n - 0.01)), f < 0.12 ? 0.15 : 0.6 + 0.4 * f); break; }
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
    set(pattern) {
      // restart the effect (so sweeps start from the first bulb) when the look changes,
      // but not for speed or brightness tweaks
      const key = p => p ? JSON.stringify([p.effect, p.direction, p.colors, p.bg, p.lamps]) : "";
      if (key(pattern) !== key(this.pattern)) this.start = performance.now();
      this.pattern = pattern;
    }
    draw(t) {
      const { ctx } = this;
      if (!this.w || !this.bg || !this.canvas.offsetParent) return;   // hidden tab: skip
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = "source-over";
      ctx.drawImage(this.bg, 0, 0);
      if (!this.pattern) return;
      const cols = frameColors(this.pattern, this.reduced ? (2 * N + 7) * tickSeconds(this.pattern.speed) : t);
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

  window.MaglightPreview = { HousePreview, toRGB, frameColors, tickSeconds, N };
})();
