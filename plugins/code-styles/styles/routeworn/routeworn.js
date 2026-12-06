// Routeworn (helmstudio code-styles pack, Apache-2.0): a journey on a hand-drawn map. A route inks itself across
// invented land, pins drop at the user's stops, stamps land beside them. The starter page: it already draws a whole
// journey through the user's stops; the writer changes the land, the route and the moves, never the contract.
// Contract (contracts/README.md, Code shots): DUR, render(t) pure (any t, any order, no clock, no state between
// frames), READY once fonts and pictures load, TEXTS(t), EV. Everything is drawn in fractions of the size.
(function () {
  const helm = {};
  window.helm = helm;
  const PAPERS = {
    Parchment: { sea: "#C4C6A2", land: "#EEE1BE", ink: "#3A2918", route: "#A3302A", chase: "#28507F", stamp: "#2F6450", hill: "#8C6E48", vig: "40,24,8" },
    Chart: { sea: "#B9D3CC", land: "#F2E9D2", ink: "#1E3245", route: "#C4462E", chase: "#6A3E9E", stamp: "#1D6E8A", hill: "#7C8A6A", vig: "10,30,40" },
    Night: { sea: "#101A23", land: "#2F4253", ink: "#D8CFB5", route: "#F2B23C", chase: "#E2645C", stamp: "#8CC9B6", hill: "#8796A0", vig: "0,0,0" },
  };
  const TRAVEL = ["Foot", "Rail", "Sea", "Air"];
  const NAME = "RouteName", HAND = "RouteHand";
  const TH = 0.5; // the coast: land where the height field is at least this

  // seeded random numbers (mulberry32): the same seed, the same film
  function rng(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  const lerp = (a, b, k) => a + (b - a) * k;
  const smooth = (x) => { x = clamp(x); return x * x * (3 - 2 * x); };
  const easeOut = (x) => 1 - Math.pow(1 - clamp(x), 3);
  const sineInOut = (x) => 0.5 - 0.5 * Math.cos(Math.PI * clamp(x));
  const gauss = (d, s) => Math.exp(-(d * d) / (2 * s * s));

  // value noise with fractal octaves, from the seed: the invented land
  function noise(r) {
    const perm = new Uint16Array(512), vals = new Float32Array(256);
    const p = [...Array(256).keys()];
    for (let i = 255; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [p[i], p[j]] = [p[j], p[i]]; }
    for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
    for (let i = 0; i < 256; i++) vals[i] = r();
    const v = (x, y) => vals[perm[(x & 255) + perm[y & 255]]];
    const one = (x, y) => {
      const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
      const u = fx * fx * (3 - 2 * fx), w = fy * fy * (3 - 2 * fy);
      return lerp(lerp(v(xi, yi), v(xi + 1, yi), u), lerp(v(xi, yi + 1), v(xi + 1, yi + 1), u), w);
    };
    return (x, y) => {
      let s = 0, a = 1, n = 0;
      for (let o = 0; o < 5; o++, a *= 0.5) { s += a * one(x * (1 << o) + o * 17.3, y * (1 << o) - o * 9.1); n += a; }
      return (s / n - 0.5) * 1.9 + 0.5; // stretched: value noise bunches near the middle
    };
  }

  // marching squares over the height grid: land polygons (fill) or contour segments (stroke) at a level
  function march(g, level, ctx, fill) {
    const { vals, cols, rows, step } = g;
    const at = (i, j) => vals[j * cols + i];
    for (let j = 0; j < rows - 1; j++)
      for (let i = 0; i < cols - 1; i++) {
        const c = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]];
        const v = c.map(([x, y]) => at(x, y));
        const ins = v.map((x) => x >= level);
        const n = ins.filter(Boolean).length;
        if (n === 0 || (n === 4 && !fill)) continue;
        const pts = [], cross = [];
        for (let k = 0; k < 4; k++) {
          const k2 = (k + 1) & 3;
          if (ins[k]) pts.push([c[k][0] * step, c[k][1] * step]);
          if (ins[k] !== ins[k2]) {
            const f = (level - v[k]) / (v[k2] - v[k]);
            const q = [lerp(c[k][0], c[k2][0], f) * step, lerp(c[k][1], c[k2][1], f) * step];
            pts.push(q);
            cross.push(q);
          }
        }
        if (fill) {
          ctx.moveTo(pts[0][0], pts[0][1]);
          for (let k = 1; k < pts.length; k++) ctx.lineTo(pts[k][0], pts[k][1]);
          ctx.closePath();
        } else
          for (let k = 0; k + 1 < cross.length; k += 2) {
            ctx.moveTo(cross[k][0], cross[k][1]);
            ctx.lineTo(cross[k + 1][0], cross[k + 1][1]);
          }
      }
  }

  async function setup() {
    const cfg = await (await fetch("helm.json")).json();
    const o = cfg.options || {};
    const W = cfg.width, H = cfg.height, DUR = cfg.duration_s;
    const canvas = document.getElementById("c");
    canvas.width = W;
    canvas.height = H;
    for (const [name, file] of [[NAME, "CormorantSC-SemiBold.ttf"], [HAND, "Caveat-SemiBold.ttf"]])
      document.fonts.add(await new FontFace(name, `url(fonts/${file})`).load());
    let photo = null;
    if (cfg.inputs && cfg.inputs.photo) {
      photo = new Image();
      photo.src = cfg.inputs.photo;
      await photo.decode();
    }
    // defaults as plugin.json: helm.json holds only the options picked
    const pal = PAPERS[o.paper] || PAPERS.Parchment;
    const travel = TRAVEL.includes(o.travel) ? o.travel : "Foot";
    const linger = clamp(o.linger === undefined ? 0.35 : o.linger, 0.1, 0.7);
    const zoom = clamp(o.zoom === undefined ? 1.3 : o.zoom, 1, 1.6);
    const chase = !!o.chase;
    const stamps = o.stamps === undefined ? true : !!o.stamps;
    const title = String((cfg.texts && cfg.texts.title) || "").trim();
    // stops: "Place" or "Place: note", in order; no stops typed gives unnamed pins (never invented names)
    let stops = [].concat((cfg.texts && cfg.texts.stops) || []).map(String).filter((s) => s.trim()).slice(0, 8)
      .map((s) => {
        const m = s.split(/\s*[—–]\s*|:\s+/); // "Dover 10:30" stays one name
        return { name: m[0].trim(), note: m.slice(1).join(" ").trim() };
      });
    if (!stops.length) stops = [0, 1, 2, 3].map(() => ({ name: "", note: "" }));
    if (stops.length === 1) stops.unshift({ name: "", note: "" });
    const n = stops.length;
    const r = rng(cfg.seed || 1);
    const M = Math.min(W, H), u = M / 1080; // the frame's short side; one 1080p pixel
    // the world: a map 1.6 frames wide; world units are output pixels at zoom 1
    const WW = W * 1.6, WH = H * 1.6, S = Math.min(WW, WH);
    stops.forEach((s, i) => {
      const along = 0.2 + (0.6 * i) / (n - 1) + (r() - 0.5) * 0.05, across = 0.5 + (i % 2 ? 0.13 : -0.13) + (r() - 0.5) * 0.22;
      s.x = WW * (W >= H ? along : across); // along the frame's long side
      s.y = WH * (W >= H ? across : along);
    });
    // the route through the stops: smooth legs on land and sea, arcs in the air, a little wander on foot
    const pts = [], stopIdx = [0];
    const wander = noise(rng((cfg.seed || 1) + 7));
    for (let i = 0; i < n - 1; i++) {
      const a = stops[i], b = stops[i + 1], p0 = stops[Math.max(0, i - 1)], p3 = stops[Math.min(n - 1, i + 2)];
      const len = Math.hypot(b.x - a.x, b.y - a.y), nx = -(b.y - a.y) / len, ny = (b.x - a.x) / len;
      const N = 80;
      for (let k = i ? 1 : 0; k <= N; k++) {
        const s = k / N;
        let x, y;
        if (travel === "Air") {
          const bend = (i % 2 ? -1 : 1) * 0.28 * len * 4 * s * (1 - s);
          x = lerp(a.x, b.x, s) + nx * bend;
          y = lerp(a.y, b.y, s) + ny * bend;
        } else {
          const s2 = s * s, s3 = s2 * s; // Catmull-Rom
          const cr = (q0, q1, q2, q3) => 0.5 * (2 * q1 + (-q0 + q2) * s + (2 * q0 - 5 * q1 + 4 * q2 - q3) * s2 + (-q0 + 3 * q1 - 3 * q2 + q3) * s3);
          x = cr(p0.x, a.x, b.x, p3.x);
          y = cr(p0.y, a.y, b.y, p3.y);
          if (travel === "Foot") {
            const wob = (wander(x / (S * 0.07), y / (S * 0.07)) - 0.5) * S * 0.03 * Math.sin(Math.PI * s);
            x += nx * wob;
            y += ny * wob;
          }
        }
        pts.push([x, y]);
      }
      stopIdx.push(pts.length - 1);
    }
    const cum = [0];
    for (let k = 1; k < pts.length; k++) cum.push(cum[k - 1] + Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]));
    stops.forEach((s, i) => (s.at = cum[stopIdx[i]]));
    const total = cum[cum.length - 1];

    // the land: noise, raised along the route (or into islands at the stops by sea), so every stop stands on land
    const field = noise(r);
    const sc = S * 0.32;
    const near = pts.filter((_, k) => k % 4 === 0);
    const dist = (x, y, list) => Math.sqrt(list.reduce((m, p) => Math.min(m, (p[0] - x) ** 2 + (p[1] - y) ** 2), Infinity));
    const stopPts = stops.map((s) => [s.x, s.y]);
    const height = (x, y) => {
      let f = field(x / sc, y / sc);
      const ds = dist(x, y, stopPts);
      const up = (v, w) => lerp(f, Math.max(f, v), w), down = (v, w) => lerp(f, Math.min(f, v), w);
      if (travel === "Sea") {
        f -= 0.12;
        f = up(TH + 0.12, gauss(ds, S * 0.04)); // an island under every stop
        f = down(TH - 0.1, gauss(dist(x, y, near), S * 0.025) * (1 - gauss(ds, S * 0.06))); // open water between
      } else {
        if (travel !== "Air") f = up(TH + 0.12, gauss(dist(x, y, near), S * 0.05)); // land all along the way
        f = up(TH + 0.15, gauss(ds, S * 0.045));
      }
      return f;
    };
    const step = Math.max(WW, WH) / 340;
    const cols = Math.ceil(WW / step) + 1, rows = Math.ceil(WH / step) + 1;
    const vals = new Float32Array(cols * rows);
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) vals[j * cols + i] = height(i * step, j * step);
    const grid = { vals, cols, rows, step };
    const sample = (x, y) => vals[clamp(Math.round(y / step), 0, rows - 1) * cols + clamp(Math.round(x / step), 0, cols - 1)];
    const clear = (x, y, d) => dist(x, y, stopPts) > d && dist(x, y, near) > d * 0.5;

    // the map, drawn once: sea, coastal ripples, land, hills and woods, coast, grid, compass, wear, folds, border
    const RES = Math.min(zoom, 1.4); // sharp up to this zoom
    const map = document.createElement("canvas");
    map.width = Math.round(WW * RES);
    map.height = Math.round(WH * RES);
    const m = map.getContext("2d");
    m.scale(RES, RES);
    m.fillStyle = pal.sea;
    m.fillRect(0, 0, WW, WH);
    m.lineCap = m.lineJoin = "round";
    m.strokeStyle = pal.ink;
    [[0.035, 0.32], [0.07, 0.2], [0.105, 0.11]].forEach(([d, a]) => {
      m.globalAlpha = a;
      m.lineWidth = 1.3 * u;
      m.beginPath();
      march(grid, TH - d, m, false);
      m.stroke();
    });
    m.globalAlpha = 1;
    m.fillStyle = pal.land;
    m.beginPath();
    march(grid, TH, m, true);
    m.fill();
    // waves in open sea
    m.strokeStyle = pal.ink;
    m.globalAlpha = 0.3;
    m.lineWidth = 1.4 * u;
    for (let k = 0, c = 0; k < 4000 && c < 90; k++) {
      const x = r() * WW, y = r() * WH;
      if (sample(x, y) > TH - 0.14 || !clear(x, y, S * 0.05)) continue;
      const w = S * 0.007;
      m.beginPath();
      m.moveTo(x - 2 * w, y);
      m.quadraticCurveTo(x - w, y - w, x, y);
      m.quadraticCurveTo(x + w, y - w, x + 2 * w, y);
      m.stroke();
      c++;
    }
    m.globalAlpha = 1;
    // hills (sorted far to near so each hides the one behind) and small woods
    const hills = [];
    for (let k = 0; k < 6000 && hills.length < 140; k++) {
      const x = r() * WW, y = r() * WH, f = sample(x, y);
      if (f > TH + 0.17 && clear(x, y, S * 0.11)) hills.push({ x, y, s: S * 0.011 * (0.8 + r() * 0.5) * (1 + (f - TH - 0.17) * 3) });
    }
    hills.sort((a, b) => a.y - b.y).forEach(({ x, y, s }) => {
      m.beginPath();
      m.moveTo(x - s, y);
      m.quadraticCurveTo(x, y - 1.7 * s, x + s, y);
      m.closePath();
      m.fillStyle = pal.land;
      m.fill();
      m.strokeStyle = pal.ink;
      m.lineWidth = 1.6 * u;
      m.beginPath();
      m.moveTo(x - s, y);
      m.quadraticCurveTo(x, y - 1.7 * s, x + s, y);
      m.stroke();
      m.strokeStyle = pal.hill;
      m.lineWidth = 1.1 * u;
      m.beginPath();
      for (let h = 1; h <= 3; h++) {
        const hx = x + s * 0.12 + h * s * 0.2;
        m.moveTo(hx, y - s * 0.75 * (1 - h * 0.22));
        m.lineTo(hx - s * 0.08, y - s * 0.05);
      }
      m.stroke();
    });
    for (let k = 0, c = 0; k < 4000 && c < 55; k++) {
      const cx = r() * WW, cy = r() * WH, f = sample(cx, cy);
      if (f < TH + 0.03 || f > TH + 0.12 || !clear(cx, cy, S * 0.12)) continue;
      c++;
      const trees = [];
      for (let q = 0, nt = 4 + Math.floor(r() * 6); q < nt; q++) trees.push([cx + (r() - 0.5) * S * 0.05, cy + (r() - 0.5) * S * 0.03]);
      trees.sort((a, b) => a[1] - b[1]).forEach(([x, y]) => {
        if (sample(x, y) < TH + 0.02) return;
        const tr = S * 0.0045;
        m.strokeStyle = pal.ink;
        m.lineWidth = 1.1 * u;
        m.beginPath();
        m.moveTo(x, y);
        m.lineTo(x, y - tr * 1.2);
        m.stroke();
        m.beginPath();
        m.arc(x, y - tr * 1.9, tr, 0, Math.PI * 2);
        m.fillStyle = pal.hill;
        m.fill();
        m.stroke();
      });
    }
    // the coast
    m.strokeStyle = pal.ink;
    m.lineWidth = 2.4 * u;
    m.beginPath();
    march(grid, TH, m, false);
    m.stroke();
    // a faint grid of lines
    m.globalAlpha = 0.14;
    m.lineWidth = 1 * u;
    m.beginPath();
    for (let k = 1; k < 8; k++) { m.moveTo((WW * k) / 8, 0); m.lineTo((WW * k) / 8, WH); }
    for (let k = 1; k < 6; k++) { m.moveTo(0, (WH * k) / 6); m.lineTo(WW, (WH * k) / 6); }
    m.stroke();
    m.globalAlpha = 1;
    // a compass rose in the clearest sea
    let best = null;
    for (let k = 0; k < 600; k++) {
      const x = WW * (0.08 + r() * 0.84), y = WH * (0.1 + r() * 0.8);
      if (!clear(x, y, S * 0.16)) continue;
      const f = sample(x, y);
      if (!best || f < best.f) best = { x, y, f };
    }
    if (best && best.f < TH - 0.05) {
      const R = S * 0.055;
      m.save();
      m.translate(best.x, best.y);
      m.strokeStyle = pal.ink;
      m.lineWidth = 1.3 * u;
      m.beginPath();
      m.arc(0, 0, R * 0.62, 0, Math.PI * 2);
      m.stroke();
      m.beginPath();
      m.arc(0, 0, R * 0.68, 0, Math.PI * 2);
      m.stroke();
      for (let k = 0; k < 8; k++) {
        const len = k % 2 ? R * 0.6 : R, a = (k * Math.PI) / 4 - Math.PI / 2, wd = R * 0.13;
        for (const side of [-1, 1]) {
          m.beginPath();
          m.moveTo(0, 0);
          m.lineTo(Math.cos(a) * len, Math.sin(a) * len);
          m.lineTo(Math.cos(a + side * Math.PI / 2) * wd, Math.sin(a + side * Math.PI / 2) * wd);
          m.closePath();
          m.fillStyle = side > 0 ? pal.ink : pal.land;
          m.fill();
          m.stroke();
        }
      }
      m.restore();
    }
    // wear: stains, fibres, specks, two folds
    const ink = pal.ink;
    for (let k = 0; k < 14; k++) {
      const x = r() * WW, y = r() * WH, rad = WW * (0.05 + r() * 0.15);
      const g = m.createRadialGradient(x, y, 0, x, y, rad);
      g.addColorStop(0, "rgba(0,0,0,0)");
      g.addColorStop(0.85, `rgba(${pal.vig},0.05)`);
      g.addColorStop(1, "rgba(0,0,0,0)");
      m.fillStyle = g;
      m.fillRect(x - rad, y - rad, rad * 2, rad * 2);
    }
    m.strokeStyle = ink;
    m.lineWidth = 0.8 * u;
    for (let k = 0; k < 2600; k++) {
      m.globalAlpha = 0.03 + r() * 0.05;
      const x = r() * WW, y = r() * WH, a = r() * Math.PI;
      m.beginPath();
      m.moveTo(x, y);
      m.lineTo(x + Math.cos(a) * 9 * u, y + Math.sin(a) * 9 * u);
      m.stroke();
    }
    m.fillStyle = ink;
    for (let k = 0; k < 1500; k++) {
      m.globalAlpha = 0.05 + r() * 0.12;
      m.fillRect(r() * WW, r() * WH, 1.4 * u, 1.4 * u);
    }
    for (const [x0, y0, x1, y1] of [[WW / 3, 0, WW / 3, WH], [0, WH / 2, WW, WH / 2]]) {
      m.lineWidth = 3 * u;
      m.globalAlpha = 0.08;
      m.strokeStyle = `rgb(${pal.vig})`;
      m.beginPath();
      m.moveTo(x0, y0);
      m.lineTo(x1, y1);
      m.stroke();
      m.globalAlpha = 0.12;
      m.strokeStyle = "#fff";
      m.lineWidth = 1.2 * u;
      m.beginPath();
      m.moveTo(x0 + 2.5 * u, y0 + 2.5 * u);
      m.lineTo(x1 + 2.5 * u, y1 + 2.5 * u);
      m.stroke();
    }
    m.globalAlpha = 1;
    m.strokeStyle = ink;
    m.lineWidth = 3 * u;
    m.strokeRect(S * 0.02, S * 0.02, WW - S * 0.04, WH - S * 0.04);
    m.lineWidth = 1.2 * u;
    m.strokeRect(S * 0.028, S * 0.028, WW - S * 0.056, WH - S * 0.056);

    // stamps, one per named stop, made once with worn ink
    const stampCtx = document.createElement("canvas").getContext("2d");
    stops.forEach((s, i) => {
      if (!s.name || !stamps) return;
      const fs = M * 0.03;
      stampCtx.font = `${fs}px ${NAME}`;
      const tw = Math.min(stampCtx.measureText(s.name.toUpperCase()).width, M * 0.3);
      const sw = tw + fs * 1.6, sh = fs * 2.6, pad = 4 * u;
      const c = document.createElement("canvas");
      c.width = Math.ceil(sw + pad * 2);
      c.height = Math.ceil(sh + pad * 2);
      const x = c.getContext("2d");
      x.strokeStyle = x.fillStyle = pal.stamp;
      x.lineWidth = 3 * u;
      x.beginPath();
      x.roundRect(pad, pad, sw, sh, fs * 0.5);
      x.stroke();
      x.lineWidth = 1.2 * u;
      x.beginPath();
      x.roundRect(pad + fs * 0.22, pad + fs * 0.22, sw - fs * 0.44, sh - fs * 0.44, fs * 0.3);
      x.stroke();
      x.font = `${fs}px ${NAME}`;
      x.textAlign = "center";
      x.textBaseline = "middle";
      x.fillText(s.name.toUpperCase(), pad + sw / 2, pad + sh / 2 - fs * 0.1, M * 0.3);
      for (let d = 0; d <= i; d++) { // one dot per stop so far
        x.beginPath();
        x.arc(pad + sw / 2 + (d - i / 2) * fs * 0.3, pad + sh / 2 + fs * 0.72, fs * 0.07, 0, Math.PI * 2);
        x.fill();
      }
      x.globalCompositeOperation = "destination-out";
      for (let k = 0; k < 260; k++) {
        x.globalAlpha = 0.3 + r() * 0.7;
        x.beginPath();
        x.arc(r() * c.width, r() * c.height, (0.5 + r() * 2.2) * u, 0, Math.PI * 2);
        x.fill();
      }
      s.stamp = c;
    });
    // where labels, stamps and notes sit
    stops.forEach((s, i) => {
      const k = stopIdx[i], a = pts[Math.max(0, k - 2)], b = pts[Math.min(pts.length - 1, k + 2)];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      let nx = -(b[1] - a[1]) / len, ny = (b[0] - a[0]) / len;
      if (ny > 0) { nx = -nx; ny = -ny; } // the stamp below the route
      s.label = [s.x + 20 * u, s.y - 14 * u]; // right of the pin's head, as maps do
      s.stampAt = [s.x - nx * S * 0.08, s.y - ny * S * 0.08];
      s.rot = (r() - 0.5) * 0.45;
    });

    // timing: the title, then leg after leg (time by length), holding at each stop, then the pull-back
    const intro = Math.min(2.2, DUR * 0.14), outro = Math.min(3, DUR * 0.2);
    const avail = Math.max(0.5, DUR - intro - outro);
    const hold = (avail * linger) / (n - 1), move = avail * (1 - linger);
    let at = intro;
    stops.forEach((s, i) => {
      s.arrive = at;
      if (i < n - 1) {
        s.leave = at + hold;
        at = s.leave + (move * (stops[i + 1].at - s.at)) / total;
      } else s.leave = DUR;
    });
    // the view: fit the whole route at the start and the end, follow the pen between
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    pts.forEach(([x, y]) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); });
    stops.forEach((s) => { if (s.stamp) { x0 = Math.min(x0, s.stampAt[0] - M * 0.1); x1 = Math.max(x1, s.stampAt[0] + M * 0.1); y0 = Math.min(y0, s.stampAt[1]); y1 = Math.max(y1, s.stampAt[1]); } });
    if (photo) y0 = Math.min(y0, stops[n - 1].y - M * 0.38); // the end view holds the stamps and photo too
    const minZ = Math.max(W / WW, H / WH);
    const fit = {
      x: (x0 + x1) / 2, y: (y0 + y1) / 2,
      z: clamp(Math.min(W / (x1 - x0 + S * 0.35), H / (y1 - y0 + S * 0.35)), minZ, 1),
    };
    // the vignette, made once
    const vig = document.createElement("canvas");
    vig.width = W;
    vig.height = H;
    const vx = vig.getContext("2d"), vg = vx.createRadialGradient(W / 2, H / 2, M * 0.35, W / 2, H / 2, Math.hypot(W, H) * 0.55);
    vg.addColorStop(0, `rgba(${pal.vig},0)`);
    vg.addColorStop(1, `rgba(${pal.vig},0.32)`);
    vx.fillStyle = vg;
    vx.fillRect(0, 0, W, H);

    Object.assign(helm, { cfg, W, H, M, u, DUR, ctx: canvas.getContext("2d"), pal, travel, chase, zoom, title, stops, n,
      pts, cum, total, map, RES, WW, WH, fit, minZ, intro, outro, photo, vig, lag: Math.min(1.6, DUR * 0.1) });
    window.DUR = DUR;
    window.EV = [];
    stops.forEach((s) => {
      window.EV.push({ t: s.arrive, type: "pin" });
      if (s.stamp) window.EV.push({ t: s.arrive + 0.3, type: "stamp" });
    });
    window.READY = true;
  }

  // how far along the route the pen is at t: eased legs, held at stops
  function along(h, t) {
    const { stops, n } = h;
    if (t <= stops[0].leave) return 0;
    for (let i = 0; i < n - 1; i++) {
      const a = stops[i], b = stops[i + 1];
      if (t < b.arrive) return lerp(a.at, b.at, sineInOut((t - a.leave) / (b.arrive - a.leave)));
      if (t < b.leave) return b.at;
    }
    return h.total;
  }

  // the point and heading at a distance along the route
  function pointAt(h, s) {
    const { pts, cum } = h;
    let lo = 0, hi = cum.length - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (cum[mid] <= s) lo = mid; else hi = mid; }
    const k = (s - cum[lo]) / (cum[hi] - cum[lo] || 1);
    const a = pts[lo], b = pts[hi];
    return { x: lerp(a[0], b[0], clamp(k)), y: lerp(a[1], b[1], clamp(k)), a: Math.atan2(b[1] - a[1], b[0] - a[0]), i: lo };
  }

  function camera(h, t) {
    const { W, H, WW, WH, fit, minZ, stops, n, DUR } = h;
    let cx = 0, cy = 0;
    for (let k = 0; k < 5; k++) { const p = pointAt(h, along(h, t - k * 0.25)); cx += p.x / 5; cy += p.y / 5; }
    const last = stops[n - 1].arrive;
    const b = smooth((t - h.intro * 0.4) / (h.intro * 0.9)) * (1 - smooth((t - last - 0.8) / Math.max(0.5, DUR - last - 1)));
    const z = Math.max(minZ, lerp(fit.z, h.zoom, b));
    let x = lerp(fit.x, cx, b), y = lerp(fit.y, cy, b);
    const hw = W / 2 / z, hh = H / 2 / z;
    x = clamp(x, hw + 2, WW - hw - 2); // a margin: sampling at the map's very edge is not byte-stable
    y = clamp(y, hh + 2, WH - hh - 2);
    return { x, y, z };
  }

  // the route inked so far, in the travel's line
  function route(h, s, color, thin) {
    const { ctx, u, travel, pts } = h;
    if (s <= 0) return;
    const end = pointAt(h, s);
    ctx.save();
    if (thin) ctx.translate(7 * u, 7 * u); // the chaser's trail runs beside the route, not over it
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let k = 1; k <= end.i; k++) ctx.lineTo(pts[k][0], pts[k][1]);
    ctx.lineTo(end.x, end.y);
    const w = (thin ? 0.7 : 1) * 4.5 * u;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.setLineDash([]);
    ctx.globalAlpha = 0.55;
    ctx.strokeStyle = h.pal.land; // a paper halo lifts it off the coast and hills
    ctx.lineWidth = w * 2.4;
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.strokeStyle = color;
    ctx.lineWidth = w;
    const dash = { Foot: [14 * u, 10 * u], Rail: [], Sea: [0.1, 11 * u], Air: [26 * u, 12 * u] }[travel];
    ctx.setLineDash(thin ? [0.1, 9 * u] : dash);
    ctx.lineDashOffset = 0; // pinned to the start: dashes never crawl
    if (travel === "Sea" && !thin) ctx.lineWidth = w * 1.4;
    ctx.stroke();
    ctx.setLineDash([]);
    if (travel === "Rail" && !thin) { // cross ties along the line
      ctx.lineWidth = 2 * u;
      ctx.beginPath();
      for (let d = 8 * u; d < s; d += 16 * u) {
        const p = pointAt(h, d), nx = -Math.sin(p.a) * 7 * u, ny = Math.cos(p.a) * 7 * u;
        ctx.moveTo(p.x - nx, p.y - ny);
        ctx.lineTo(p.x + nx, p.y + ny);
      }
      ctx.stroke();
    }
    // the pen's head: an arrow along the heading
    if (s < h.total) {
      const k = thin ? 0.7 : 1;
      ctx.save();
      ctx.translate(end.x, end.y);
      ctx.rotate(end.a);
      ctx.beginPath();
      ctx.moveTo(14 * u * k, 0);
      ctx.lineTo(-8 * u * k, -9 * u * k);
      ctx.lineTo(-3 * u * k, 0);
      ctx.lineTo(-8 * u * k, 9 * u * k);
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
      ctx.lineWidth = 1.5 * u;
      ctx.strokeStyle = h.pal.ink;
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
  }

  function pin(h, s, t) {
    const { ctx, u, pal } = h;
    const k = (t - s.arrive) / 0.35;
    if (k < 0) return;
    const fall = k < 1 ? -60 * u * (1 - k * k) : -6 * u * Math.max(0, Math.sin((k - 1) * Math.PI * 2)) * Math.max(0, 1.5 - k);
    ctx.globalAlpha = 0.25 * clamp(k);
    ctx.fillStyle = "#000";
    ctx.beginPath();
    ctx.ellipse(s.x + 5 * u, s.y, 9 * u, 3.5 * u, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = clamp(k * 3);
    const top = s.y - 26 * u + fall;
    ctx.strokeStyle = pal.ink;
    ctx.lineWidth = 2.2 * u;
    ctx.beginPath();
    ctx.moveTo(s.x, s.y + Math.min(0, fall));
    ctx.lineTo(s.x, top);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(s.x, top, 10 * u, 0, Math.PI * 2);
    ctx.fillStyle = pal.route;
    ctx.fill();
    ctx.lineWidth = 1.6 * u;
    ctx.stroke();
    ctx.fillStyle = "rgba(255,255,255,0.55)";
    ctx.beginPath();
    ctx.arc(s.x - 3.5 * u, top - 3.5 * u, 3 * u, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  // a name written in from its first letter, a note under it in hand
  function label(h, s, t) {
    const { ctx, H, M, pal, u } = h;
    if (!s.name) return;
    const k = (t - s.arrive - 0.15) / 0.5;
    if (k <= 0) return;
    const fs = M * 0.036;
    ctx.font = `${fs}px ${NAME}`;
    ctx.letterSpacing = `${(fs * 0.08).toFixed(1)}px`;
    ctx.textBaseline = "alphabetic";
    ctx.textAlign = "left";
    const tw = ctx.measureText(s.name).width;
    const [lx, ly] = s.label;
    ctx.save();
    ctx.beginPath();
    ctx.rect(lx - fs, ly - fs * 1.5, (tw + fs * 2) * easeOut(k), fs * 3.4);
    ctx.clip();
    ctx.lineJoin = "round";
    ctx.strokeStyle = pal.land;
    ctx.lineWidth = fs * 0.22;
    ctx.strokeText(s.name, lx, ly);
    ctx.fillStyle = pal.ink;
    ctx.fillText(s.name, lx, ly);
    ctx.restore();
    ctx.letterSpacing = "0px";
    if (!s.note) return;
    const c = Math.floor(clamp((t - s.arrive - 0.6) / (0.04 * s.note.length)) * s.note.length);
    if (c <= 0) return;
    ctx.font = `${fs * 0.95}px ${HAND}`;
    const note = s.note.slice(0, c);
    ctx.strokeStyle = pal.land;
    ctx.lineWidth = fs * 0.2;
    ctx.strokeText(note, lx + 4 * u, ly + fs * 1.05);
    ctx.fillStyle = pal.route;
    ctx.fillText(note, lx + 4 * u, ly + fs * 1.05);
  }

  function stamp(h, s, t) {
    if (!s.stamp) return;
    const k = (t - s.arrive - 0.3) / 0.12;
    if (k < 0) return;
    const { ctx } = h;
    const sc = 1.5 - 0.5 * easeOut(k);
    ctx.save();
    ctx.translate(s.stampAt[0], s.stampAt[1]);
    ctx.rotate(s.rot);
    ctx.scale(sc, sc);
    ctx.globalAlpha = 0.85 * clamp(k * 2);
    ctx.drawImage(s.stamp, -s.stamp.width / 2, -s.stamp.height / 2);
    ctx.restore();
    ctx.globalAlpha = 1;
  }

  // the user's photo, taped down beside the last stop
  function photo(h, t) {
    const { ctx, photo: img, stops, n, H, M, u } = h;
    const s = stops[n - 1];
    const k = (t - s.arrive - 0.7) / 0.3;
    if (!img || k < 0) return;
    const ph = M * 0.22, pw = (ph * img.naturalWidth) / img.naturalHeight, b = 8 * u;
    ctx.save();
    ctx.translate(s.x - pw * 0.2, s.y - ph / 2 - M * 0.09); // above the last stop, clear of its label and stamp
    ctx.rotate(0.06 + (1 - easeOut(k)) * 0.1);
    const sc = 1.15 - 0.15 * easeOut(k);
    ctx.scale(sc, sc);
    ctx.globalAlpha = clamp(k * 2);
    ctx.fillStyle = "rgba(0,0,0,0.25)";
    ctx.fillRect(-pw / 2 - b + 6 * u, -ph / 2 - b + 8 * u, pw + 2 * b, ph + 3 * b);
    ctx.fillStyle = "#F7F3EA";
    ctx.fillRect(-pw / 2 - b, -ph / 2 - b, pw + 2 * b, ph + 3 * b);
    ctx.drawImage(img, -pw / 2, -ph / 2, pw, ph);
    ctx.fillStyle = "rgba(235,225,190,0.75)";
    ctx.fillRect(-pw * 0.18, -ph / 2 - b * 2.2, pw * 0.36, b * 2.6);
    ctx.restore();
    ctx.globalAlpha = 1;
  }

  // the title: large on the open map, then it settles into a cartouche in the top-left corner
  function titleCard(h, t) {
    const { ctx, W, H, M, pal, title, u, intro } = h;
    if (!title) return;
    let fs = M * 0.085;
    ctx.font = `${fs}px ${NAME}`;
    fs *= Math.min(1, (W * 0.8) / (ctx.measureText(title).width * 1.06)); // a long title gets smaller, never squeezed
    ctx.font = `${fs}px ${NAME}`;
    ctx.letterSpacing = `${(fs * 0.06).toFixed(1)}px`;
    const tw = ctx.measureText(title).width;
    const bw = tw + fs * 1.4, bh = fs * 2;
    const k = sineInOut((t - intro * 0.55) / (intro * 0.55));
    const sc = lerp(1, 0.42, k);
    const x = lerp(W / 2, W * 0.035 + (bw * sc) / 2, k), y = lerp(H * 0.42, H * 0.05 + (bh * sc) / 2, k);
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(sc, sc);
    ctx.fillStyle = pal.land;
    ctx.fillRect(-bw / 2, -bh / 2, bw, bh);
    ctx.strokeStyle = pal.ink;
    ctx.lineWidth = 4 * u;
    ctx.strokeRect(-bw / 2, -bh / 2, bw, bh);
    ctx.lineWidth = 1.5 * u;
    ctx.strokeRect(-bw / 2 + fs * 0.14, -bh / 2 + fs * 0.14, bw - fs * 0.28, bh - fs * 0.28);
    ctx.fillStyle = pal.ink;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(title, 0, fs * 0.05);
    // a rule with a diamond under the title
    ctx.fillStyle = pal.route;
    ctx.fillRect(-tw * 0.3, fs * 0.6, tw * 0.6, 2 * u);
    ctx.beginPath();
    ctx.moveTo(0, fs * 0.52);
    ctx.lineTo(fs * 0.1, fs * 0.61);
    ctx.lineTo(0, fs * 0.7);
    ctx.lineTo(-fs * 0.1, fs * 0.61);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    ctx.letterSpacing = "0px";
    ctx.globalAlpha = 1;
  }

  window.render = function (t) {
    const h = helm;
    const { ctx, W, H, RES, map } = h;
    const cam = camera(h, t);
    ctx.reset(); // every frame starts from the same canvas state: nothing leaks from the frame before
    ctx.drawImage(map, (cam.x - W / 2 / cam.z) * RES, (cam.y - H / 2 / cam.z) * RES, (W / cam.z) * RES, (H / cam.z) * RES, 0, 0, W, H);
    ctx.setTransform(cam.z, 0, 0, cam.z, W / 2 - cam.x * cam.z, H / 2 - cam.y * cam.z);
    const s = along(h, t);
    if (h.chase) route(h, along(h, t - h.lag), h.pal.chase, true);
    route(h, s, h.pal.route, false);
    h.stops.forEach((st) => stamp(h, st, t));
    h.stops.forEach((st) => pin(h, st, t));
    h.stops.forEach((st) => label(h, st, t));
    photo(h, t);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(h.vig, 0, 0);
    titleCard(h, t);
  };

  window.TEXTS = (t) => {
    const h = helm, out = [];
    if (h.title) out.push({ text: h.title });
    h.stops.forEach((s) => {
      if (s.name && t >= s.arrive + 0.15) out.push({ text: s.name });
      if (s.note && t >= s.arrive + 0.6) out.push({ text: s.note });
    });
    return out;
  };

  setup().catch((e) => {
    console.error("Routeworn setup: " + e);
  });
})();
