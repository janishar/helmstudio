// Leadlight (helmstudio code-styles pack, Apache-2.0): a legend told as a leaded glass window, cut into pieces,
// held by lead lines, lit piece by piece from behind. The starter page: it already lights a landscape window (sun,
// hills, river, a tree, a border), paints the title and the chapter lines on a glass banner and sweeps light across;
// the writer changes the scene, never the contract.
// Contract (contracts/README.md, Code shots): DUR, render(t) pure (any t, any order, no clock, no state between
// frames), READY once fonts and pictures load, TEXTS(t), EV. Everything is drawn in fractions of the size.
(function () {
  const helm = {};
  window.helm = helm;
  const TITLE = "LeadlightTitle", LINE = "LeadlightLine";
  const LEAD = "#1A1918", PAINT = "#2A1A10";
  // the glass, by scheme: sky top and horizon, sun, rays, far and near hills, river, leaves, banner, border, jewel
  const SCHEMES = {
    Jewel: { sky: "#1D3C7A", sky2: "#3F78C0", sun: "#F2B33D", rays: "#F7D774", far: "#6E4A9E", near: "#2E8A57",
      river: "#3FA0C8", leaf: "#1F6640", trunk: "#7A4A2A", banner: "#F1E4C3", border: "#A8263B", jewel: "#E08A2E" },
    Ember: { sky: "#7A2430", sky2: "#C0573A", sun: "#FFD45E", rays: "#F59B3A", far: "#3E5F78", near: "#2F7A6C",
      river: "#58B4C4", leaf: "#1E5A4E", trunk: "#5A3420", banner: "#F4E6C8", border: "#2E3F73", jewel: "#E8B23A" },
    Tide: { sky: "#145A66", sky2: "#3FA39A", sun: "#F48C5A", rays: "#F7C46A", far: "#2D4A7A", near: "#5E9E48",
      river: "#8FD3E0", leaf: "#2F6E3A", trunk: "#6A4428", banner: "#EEF0DA", border: "#C2563A", jewel: "#3E7FC2" },
    Dusk: { sky: "#1B1640", sky2: "#5A3C82", sun: "#F3E7C0", rays: "#B9A6D9", far: "#2B2F66", near: "#22405A",
      river: "#7B8FD0", leaf: "#163248", trunk: "#3A2A3A", banner: "#E9DEC4", border: "#7A2A5A", jewel: "#C9A23A" },
  };

  // seeded random numbers (mulberry32): the same seed, the same window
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
  const clamp = (x) => Math.min(1, Math.max(0, x));
  const smooth = (x) => { x = clamp(x); return x * x * (3 - 2 * x); };
  const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const rgb = (c, k = 1) => `rgb(${c.map((v) => Math.round(Math.min(255, Math.max(0, v * k)))).join(",")})`;
  const mix = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);

  // a polygon cut by the half-plane nearer to `a` than to `b` (one side of a Voronoi edge)
  function cut(poly, a, b) {
    const nx = b[0] - a[0], ny = b[1] - a[1], mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2, out = [];
    const side = (p) => (p[0] - mx) * nx + (p[1] - my) * ny;
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i], q = poly[(i + 1) % poly.length], sp = side(p), sq = side(q);
      if (sp <= 0) out.push(p);
      if (sp <= 0 !== sq <= 0) { const k = sp / (sp - sq); out.push([p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k]); }
    }
    return out;
  }
  // the glass cut into pieces: a jittered grid of sites, each piece the area nearer its site than any other
  function pieces(r, x0, y0, w, h, s) {
    const nx = Math.ceil(w / s) + 2, ny = Math.ceil(h / s) + 2, site = [];
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++)
      site.push([x0 + (i - 1 + 0.5 + (r() - 0.5) * 0.85) * s, y0 + (j - 1 + 0.5 + (r() - 0.5) * 0.85) * s]);
    const cells = [];
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const a = site[j * nx + i];
      let poly = [[a[0] - 2 * s, a[1] - 2 * s], [a[0] + 2 * s, a[1] - 2 * s], [a[0] + 2 * s, a[1] + 2 * s], [a[0] - 2 * s, a[1] + 2 * s]];
      for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) {
        const jj = j + dj, ii = i + di;
        if ((di || dj) && jj >= 0 && jj < ny && ii >= 0 && ii < nx) poly = cut(poly, a, site[jj * nx + ii]);
      }
      cells.push({ x: a[0], y: a[1], path: path(poly) });
    }
    return cells;
  }
  function path(poly) {
    const p = new Path2D();
    poly.forEach((q, i) => (i ? p.lineTo(q[0], q[1]) : p.moveTo(q[0], q[1])));
    p.closePath();
    return p;
  }

  // the scene, back to front. A region is filled with `cells` (cut into pieces) or `whole` (one piece); `over` marks
  // a whole piece that lies on top of the cut glass (it lights on its own). Change the scene here.
  function scene(r, W, H, C, b, sun, photo, banner) {
    const R = [], m = Math.min(W, H); // round things are sized by the short side
    const inner = new Path2D();
    inner.rect(b, b, W - 2 * b, H - 2 * b);
    const ridge = (y0, amp) => { // a hill line across the window, closed down to the bottom
      const p = new Path2D(), ph = [r() * 6, r() * 6];
      p.moveTo(b, H);
      for (let i = 0; i <= 60; i++) {
        const x = b + ((W - 2 * b) * i) / 60, u = i / 60;
        p.lineTo(x, H * (y0 - amp * (0.6 * Math.sin(u * 5 + ph[0]) + 0.4 * Math.sin(u * 11 + ph[1]))));
      }
      p.lineTo(W - b, H);
      p.closePath();
      return p;
    };
    if (photo) R.push({ path: inner, cut: "cells", at: photo });
    else {
      const top = hex(C.sky), low = hex(C.sky2);
      R.push({ path: inner, cut: "cells", at: (x, y) => mix(top, low, clamp((y - b) / (H * 0.5))) });
      const n = 16, ro = m * 0.17, ri = m * 0.095; // the rays: a ring of wedges around the sun
      for (let i = 0; i < n; i++) {
        const a0 = (i / n) * Math.PI * 2 - Math.PI / 2, a1 = ((i + 1) / n) * Math.PI * 2 - Math.PI / 2, p = new Path2D();
        p.arc(sun[0], sun[1], ro * (i % 2 ? 0.86 : 1), a0, a1);
        p.arc(sun[0], sun[1], ri, a1, a0, true);
        p.closePath();
        R.push({ path: p, cut: "whole", over: true, color: hex(i % 2 ? C.sun : C.rays), cx: sun[0] + Math.cos((a0 + a1) / 2) * ro * 0.7, cy: sun[1] + Math.sin((a0 + a1) / 2) * ro * 0.7, rad: ro * 0.4 });
      }
      const disc = new Path2D();
      disc.arc(sun[0], sun[1], ri, 0, Math.PI * 2);
      R.push({ path: disc, cut: "whole", over: true, color: hex(C.sun), cx: sun[0], cy: sun[1], rad: ri });
      R.push({ path: ridge(0.5, 0.05), cut: "cells", color: hex(C.far) });
      R.push({ path: ridge(0.61, 0.035), cut: "cells", color: hex(C.near) });
      const river = new Path2D(); // from the far hills, winding down and widening to the bottom right
      const rv = (u, s) => [W * (0.6 + 0.22 * u + 0.05 * Math.sin(u * 7)) + s * W * (0.012 + 0.1 * u), H * (0.53 + 0.47 * u)];
      for (let i = 0; i <= 30; i++) { const q = rv(i / 30, -1); i ? river.lineTo(q[0], q[1]) : river.moveTo(q[0], q[1]); }
      for (let i = 30; i >= 0; i--) { const q = rv(i / 30, 1); river.lineTo(q[0], q[1]); }
      river.closePath();
      R.push({ path: river, cut: "cells", color: hex(C.river) });
      const tx = W * 0.17, ty = H * 0.42, trunk = new Path2D(), crown = new Path2D();
      trunk.moveTo(tx - m * 0.014, ty);
      trunk.lineTo(tx + m * 0.014, ty);
      trunk.lineTo(tx + m * 0.025, H * 0.66);
      trunk.lineTo(tx - m * 0.025, H * 0.66);
      trunk.closePath();
      R.push({ path: trunk, cut: "whole", over: true, color: hex(C.trunk), cx: tx, cy: H * 0.55, rad: H * 0.1 });
      for (const [dx, dy, rr] of [[0, -0.1, 0.11], [-0.098, -0.02, 0.085], [0.107, -0.025, 0.09]]) {
        crown.moveTo(tx + m * (dx + rr), ty + m * dy);
        crown.arc(tx + m * dx, ty + m * dy, m * rr, 0, Math.PI * 2);
      }
      R.push({ path: crown, cut: "cells", color: hex(C.leaf), small: true });
    }
    if (banner) { // the banner for the words: two notched tails, then the body on top
      const [x0, y0, x1, y1] = banner, tw = m * 0.1, dy = (y1 - y0) * 0.15;
      for (const s of [-1, 1]) {
        const e = s < 0 ? x0 : x1, p = path([[e, y0 + dy], [e + s * tw, y0 + dy], [e + s * tw * 0.55, (y0 + y1) / 2 + dy / 2], [e + s * tw, y1 + dy], [e, y1 + dy]]);
        R.push({ path: p, cut: "whole", over: true, banner: true, color: mix(hex(C.banner), hex(C.border), 0.35), cx: e + s * tw / 2, cy: (y0 + y1) / 2, rad: tw });
      }
      const p = new Path2D();
      p.roundRect(x0, y0, x1 - x0, y1 - y0, H * 0.018);
      R.push({ path: p, cut: "whole", over: true, banner: true, color: hex(C.banner), cx: (x0 + x1) / 2, cy: y0, rad: x1 - x0 });
    }
    // the border: a band of long and short pieces in two colours, a square with a roundel in each corner
    const seg = (x, y, w, h, c) => { const p = new Path2D(); p.rect(x, y, w, h); R.push({ path: p, cut: "whole", color: hex(c), cx: x + w / 2, cy: y + h / 2, rad: Math.max(w, h) }); };
    for (const [len, horiz] of [[W - 2 * b, true], [H - 2 * b, false]]) {
      const n = Math.max(3, Math.round(len / (b * 1.7)) | 1), step = len / n;
      for (let i = 0; i < n; i++) for (const edge of [0, 1]) {
        const c = i % 2 ? C.jewel : C.border, o = edge ? (horiz ? H : W) - b : 0;
        if (horiz) seg(b + i * step, o, step, b, c);
        else seg(o, b + i * step, b, step, c);
      }
    }
    for (const [x, y] of [[0, 0], [W - b, 0], [0, H - b], [W - b, H - b]]) {
      seg(x, y, b, b, C.border);
      const p = new Path2D();
      p.arc(x + b / 2, y + b / 2, b * 0.3, 0, Math.PI * 2);
      R.push({ path: p, cut: "whole", over: true, color: hex(C.sun), cx: x + b / 2, cy: y + b / 2, rad: b * 0.3 });
    }
    return R;
  }

  async function setup() {
    const cfg = await (await fetch("helm.json")).json();
    const o = cfg.options || {};
    const W = cfg.width, H = cfg.height, DUR = cfg.duration_s;
    const canvas = document.getElementById("c");
    canvas.width = W;
    canvas.height = H;
    for (const [name, file] of [[TITLE, "Amarante-Regular.ttf"], [LINE, "EBGaramond-Italic.ttf"]])
      document.fonts.add(await new FontFace(name, `url(fonts/${file})`).load());
    let photo = null;
    if (cfg.inputs && cfg.inputs.picture) { // a picture: its colours, read at each piece, become the glass
      const img = new Image();
      img.src = cfg.inputs.picture;
      await img.decode();
      const c = document.createElement("canvas");
      c.width = 160;
      c.height = 90;
      const g = c.getContext("2d");
      const s = Math.max(160 / img.naturalWidth, 90 / img.naturalHeight);
      g.filter = "saturate(1.5) contrast(1.15)";
      g.drawImage(img, (160 - img.naturalWidth * s) / 2, (90 - img.naturalHeight * s) / 2, img.naturalWidth * s, img.naturalHeight * s);
      const d = g.getImageData(0, 0, 160, 90).data;
      photo = (x, y) => { const i = (Math.min(89, Math.max(0, Math.floor((y / H) * 90))) * 160 + Math.min(159, Math.max(0, Math.floor((x / W) * 160)))) * 4; return [d[i], d[i + 1], d[i + 2]]; };
    }
    const C = SCHEMES[o.scheme] || SCHEMES.Jewel;
    const across = o.pieces === undefined ? 16 : o.pieces;
    const leadK = o.lead === undefined ? 1 : o.lead;
    const beam = o.beam === undefined ? 0.6 : o.beam;
    const reveal = o.reveal || "From sun";
    const r = rng(cfg.seed || 1);
    const b = Math.round(Math.min(W, H) * 0.05), lw = Math.max(2, Math.min(W, H) * 0.0075 * leadK);
    const sun = [W * 0.64, H * 0.27];
    const title = String((cfg.texts && cfg.texts.title) || "").trim();
    const chapters = [].concat((cfg.texts && cfg.texts.chapters) || []).map(String).filter((s) => s.trim());
    const bx = W > H ? 0.24 : 0.14, banner = title || chapters.length ? [W * bx, H * (W > H ? 0.67 : 0.7), W * (1 - bx), H * 0.86] : null;
    const regions = scene(r, W, H, C, b, sun, photo, banner);
    const s = (W - 2 * b) / across;
    const cells = pieces(r, b, b, W - 2 * b, H - 2 * b, s);
    const small = pieces(r, b, b, W - 2 * b, H - 2 * b, s * 0.55); // finer pieces for small forms (leaves)

    // the lit glass: every piece its colour, brighter at its heart, darker near its lead
    const lit = document.createElement("canvas");
    lit.width = W;
    lit.height = H;
    const g = lit.getContext("2d");
    g.fillStyle = "#000";
    g.fillRect(0, 0, W, H);
    const fill = (p, c, x, y, rad) => {
      const v = 0.86 + r() * 0.3, gr = g.createRadialGradient(x - rad * 0.25, y - rad * 0.3, 0, x, y, rad * 1.1);
      gr.addColorStop(0, rgb(c, v * 1.22));
      gr.addColorStop(1, rgb(c, v * 0.8));
      g.fillStyle = gr;
      g.fill(p);
    };
    for (const R of regions) {
      if (R.cut === "whole") { fill(R.path, R.color, R.cx, R.cy, R.rad); continue; }
      g.save();
      g.clip(R.path);
      for (const c of R.small ? small : cells) fill(c.path, R.at ? R.at(c.x, c.y) : R.color, c.x, c.y, s * (R.small ? 0.55 : 1));
      g.restore();
    }
    // the glass itself: uneven density, streaks and seed bubbles (under the lead)
    g.globalCompositeOperation = "multiply";
    for (let i = 0; i < 40; i++) {
      const x = r() * W, y = r() * H, rad = (0.04 + r() * 0.1) * W, gr = g.createRadialGradient(x, y, 0, x, y, rad);
      gr.addColorStop(0, "rgba(0,0,0,0.22)");
      gr.addColorStop(1, "rgba(0,0,0,0)");
      g.fillStyle = gr;
      g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
    }
    g.globalCompositeOperation = "soft-light";
    g.lineCap = "round";
    for (let i = 0; i < 2400; i++) {
      const x = r() * W, y = r() * H, a = -0.3 + r() * 0.6 + (r() < 0.5 ? 0 : Math.PI / 2), len = (0.01 + r() * 0.04) * W;
      g.strokeStyle = r() < 0.5 ? "rgba(255,255,255,0.35)" : "rgba(0,0,0,0.3)";
      g.lineWidth = (0.0006 + r() * 0.002) * W;
      g.beginPath();
      g.moveTo(x, y);
      g.quadraticCurveTo(x + Math.cos(a) * len * 0.5 + (r() - 0.5) * len * 0.2, y + Math.sin(a) * len * 0.5, x + Math.cos(a) * len, y + Math.sin(a) * len);
      g.stroke();
    }
    g.globalCompositeOperation = "screen";
    g.fillStyle = "rgba(255,255,255,0.25)";
    for (let i = 0; i < 700; i++) {
      g.beginPath();
      g.ellipse(r() * W, r() * H, (0.0006 + r() * 0.0016) * W, (0.0004 + r() * 0.001) * W, r() * 3, 0, Math.PI * 2);
      g.fill();
    }
    g.globalCompositeOperation = "source-over";

    // the lead, back to front on its own sheet: a region first wipes the lead behind it, then lays its own
    const lead = document.createElement("canvas");
    lead.width = W;
    lead.height = H;
    const L = lead.getContext("2d");
    L.lineJoin = L.lineCap = "round";
    const came = (p) => { // a lead came: a soft shade on the glass, the dark lead, a thin sheen
      L.strokeStyle = "rgba(0,0,0,0.28)";
      L.lineWidth = lw * 3.2;
      L.stroke(p);
      L.strokeStyle = LEAD;
      L.lineWidth = lw;
      L.stroke(p);
      L.strokeStyle = "rgba(255,248,230,0.16)";
      L.lineWidth = lw * 0.22;
      L.save();
      L.translate(-lw * 0.18, -lw * 0.18);
      L.stroke(p);
      L.restore();
    };
    for (const R of regions) {
      L.globalCompositeOperation = "destination-out";
      L.fill(R.path);
      L.globalCompositeOperation = "source-over";
      if (R.cut === "cells") {
        L.save();
        L.clip(R.path);
        for (const c of R.small ? small : cells) came(c.path);
        L.restore();
      }
      came(R.path);
    }
    const frame = new Path2D(); // the outer lead round the whole window
    frame.rect(lw / 2, lw / 2, W - lw, H - lw);
    L.lineWidth = lw * 2;
    L.strokeStyle = LEAD;
    L.stroke(frame);
    g.drawImage(lead, 0, 0);

    // the glow: the lit glass, small and blurred, added on top as the light grows
    const glow = document.createElement("canvas");
    glow.width = Math.round(W / 4);
    glow.height = Math.round(H / 4);
    const gg = glow.getContext("2d");
    gg.filter = `blur(${Math.max(2, W / 4 / 160)}px)`;
    gg.drawImage(lit, 0, 0, glow.width, glow.height);
    const scratch = document.createElement("canvas"); // cleared and redrawn every frame: never carries a frame over
    scratch.width = glow.width;
    scratch.height = glow.height;

    // when each piece lights: by its distance from the sun (or from the bottom when rising), with a little jitter
    const none = reveal === "None";
    const revA = DUR * 0.03, revB = DUR * 0.36, tr = Math.min(0.7, Math.max(0.25, DUR * 0.05));
    const maxD = Math.hypot(W, H);
    const metric = (x, y) => (reveal === "Rising" ? clamp((H - y) / H) : clamp(Math.hypot(x - sun[0], y - sun[1]) / (maxD * 0.75)));
    const when = (x, y) => (none ? -1e9 : Math.max(revA, revA + metric(x, y) * (revB - revA) + (r() - 0.5) * DUR * 0.03));
    const titleFrom = none ? DUR * 0.06 : DUR * 0.38;
    const titleTo = title ? Math.min(DUR - 0.6, titleFrom + Math.min(4, Math.max(1, DUR * 0.16))) : titleFrom;
    const units = []; // cut pieces (small ones light with the piece they lie in) and border pieces: one clip when on
    for (const c of cells) units.push({ path: c.path, on: when(c.x, c.y), inner: true });
    const overs = [];
    for (const R of regions) {
      if (R.cut !== "whole") continue;
      const on = R.banner ? (none ? -1e9 : titleFrom - tr * 1.5) : when(R.cx, R.cy);
      (R.over ? overs : units).push({ path: R.path, on });
    }
    const innerRect = new Path2D();
    innerRect.rect(b, b, W - 2 * b, H - 2 * b);
    const c0 = title ? titleTo + 0.3 : titleFrom;
    const share = chapters.length ? (DUR * 0.98 - c0) / chapters.length : 0;
    const sweepDur = Math.min(3, Math.max(1.2, DUR * 0.12));
    const sweeps = (title ? [titleTo] : []).concat(chapters.map((_, i) => c0 + i * share)).filter((x) => x < DUR);
    if (!sweeps.length && !none) sweeps.push(revB + tr);
    // shafts of light falling from the upper left, and the dust in them
    const shafts = [];
    for (let i = 0; i < 5; i++) shafts.push({ x: -0.15 + i * 0.24 + r() * 0.1, w: 0.02 + r() * 0.045, a: 0.55 + r() * 0.45, ph: r() * 6 });
    const motes = [];
    for (let i = 0; i < 90; i++) motes.push({ k: Math.floor(r() * shafts.length), u: r(), v: 0.006 + r() * 0.012, o: r() - 0.5, sz: 0.6 + r() * 1.6, ph: r() * 6 });
    Object.assign(helm, { cfg, W, H, DUR, ctx: canvas.getContext("2d"), lit, glow, scratch, units, overs, innerRect,
      tr, revA, revB, none, beam, title, chapters, banner, titleFrom, titleTo, c0, share, sweeps, sweepDur, shafts, motes, sun });
    const first = Math.min(...units.concat(overs).map((u) => u.on));
    helm.allOn = Math.max(...units.concat(overs).map((u) => u.on)) + 2 * tr; // past the last flare
    window.DUR = DUR;
    window.EV = (none ? [] : [{ t: Math.max(0, first), type: "light" }])
      .concat(title ? [{ t: titleFrom, type: "card" }] : [])
      .concat(chapters.map((_, i) => ({ t: c0 + i * share, type: "card" })))
      .filter((e) => e.t < DUR);
    window.READY = true;
  }

  // how lit a piece is at t: 0 dark glass, 1 lit; a short flare as it catches
  const level = (h, u, t) => smooth((t - u.on) / h.tr);
  const flare = (h, u, t) => { const k = (t - u.on) / h.tr; return k > 0 && k < 2 ? Math.sin((Math.PI * k) / 2) * (1 - k / 2) : 0; };

  function piece(ctx, h, p, a, f) { // one piece by itself: dark glass, the lit glass at a, the flare
    ctx.save();
    ctx.clip(p);
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, h.W, h.H);
    ctx.globalAlpha = 0.16 + 0.84 * a;
    ctx.drawImage(h.lit, 0, 0);
    if (f > 0.01) {
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = 0.45 * f;
      ctx.drawImage(h.lit, 0, 0);
    }
    ctx.restore();
  }

  function words(ctx, h, t) { // painted on the banner glass, a letter at a time; chapter lines in turn below
    if (!h.banner) return;
    const [x0, y0, x1, y1] = h.banner, bw = x1 - x0, bh = y1 - y0, cx = (x0 + x1) / 2;
    ctx.fillStyle = PAINT;
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.shadowColor = "rgba(42,26,16,0.55)";
    ctx.shadowBlur = h.H * 0.002;
    const two = h.title && h.chapters.length;
    if (h.title && t >= h.titleFrom) { // one line, or two when one would get too small
      let rows = [h.title], size = bh * (two ? 0.4 : 0.5);
      ctx.font = `${size}px ${TITLE}`;
      const fit = (rs, sz) => Math.min(sz, ...rs.map((x) => (sz * bw * 0.86) / ctx.measureText(x).width));
      if (fit(rows, size) < bh * 0.24 && h.title.includes(" ")) {
        const mid = h.title.length / 2, cuts = [...h.title].map((c, i) => (c === " " ? i : -1)).filter((i) => i > 0);
        const at = cuts.reduce((a, i) => (Math.abs(i - mid) < Math.abs(a - mid) ? i : a), cuts[0]);
        rows = [h.title.slice(0, at), h.title.slice(at + 1)];
        size = bh * (two ? 0.26 : 0.32);
      }
      size = fit(rows, size);
      ctx.font = `${size}px ${TITLE}`;
      const ys = rows.length > 1 ? (two ? [0.34, 0.6] : [0.44, 0.76]) : [two ? 0.52 : 0.66];
      const each = (h.titleTo - h.titleFrom) / Math.max(1, [...h.title].length);
      let n = 0;
      rows.forEach((row, k) => {
        let x = cx - ctx.measureText(row).width / 2;
        for (const c of row) {
          ctx.globalAlpha = 0.94 * smooth((t - h.titleFrom - n * each) / (each * 2.5));
          ctx.fillText(c, x, y0 + bh * ys[k]);
          x += ctx.measureText(c).width;
          n++;
        }
        n++; // the space between the rows
      });
    }
    const i = Math.floor((t - h.c0) / h.share);
    if (h.chapters.length && i >= 0 && i < h.chapters.length) {
      const k = t - h.c0 - i * h.share, last = i === h.chapters.length - 1;
      ctx.globalAlpha = 0.92 * smooth(k / 0.6) * (last ? 1 : 1 - smooth((k - h.share + 0.6) / 0.5));
      let size = bh * (two ? 0.22 : 0.3);
      ctx.font = `${size}px ${LINE}`;
      size *= Math.min(1, (bw * 0.86) / ctx.measureText(h.chapters[i]).width);
      ctx.font = `${size}px ${LINE}`;
      ctx.textAlign = "center";
      ctx.fillText(h.chapters[i], cx, y0 + bh * (two ? 0.82 : 0.62));
    }
    ctx.globalAlpha = 1;
    ctx.shadowBlur = 0;
    ctx.shadowColor = "transparent";
  }

  // the light: on the glass (`air` false) the glow and the sweep, under the paint; in the air the shafts and the dust
  function light(ctx, h, t, lit, air) {
    const { W, H, scratch, beam } = h, s = scratch.getContext("2d"), sw = scratch.width, sh = scratch.height;
    ctx.globalCompositeOperation = "lighter";
    if (!air && beam > 0 && lit > 0) {
      ctx.globalAlpha = beam * 0.35 * lit * lit;
      ctx.drawImage(h.glow, 0, 0, W, H);
    }
    for (const ts of air ? [] : h.sweeps) {
      const k = (t - ts) / h.sweepDur;
      if (k <= 0 || k >= 1) continue;
      s.globalCompositeOperation = "copy";
      s.drawImage(h.glow, 0, 0);
      s.globalCompositeOperation = "destination-in";
      const x = (-0.35 + 1.7 * smooth(k)) * sw, gr = s.createLinearGradient(x - sw * 0.18, 0, x + sw * 0.18, sh * 0.4);
      gr.addColorStop(0, "rgba(0,0,0,0)");
      gr.addColorStop(0.5, "rgba(0,0,0,1)");
      gr.addColorStop(1, "rgba(0,0,0,0)");
      s.fillStyle = gr;
      s.fillRect(0, 0, sw, sh);
      ctx.globalAlpha = (0.35 + 0.65 * beam) * 0.9 * Math.sin(Math.PI * k);
      ctx.drawImage(scratch, 0, 0, W, H);
    }
    if (air && beam > 0 && lit > 0) { // shafts: drawn small, faded down their length, laid on soft
      const dir = [Math.cos(1.08), Math.sin(1.08)], perp = [-dir[1], dir[0]], len = sh * 1.6;
      s.clearRect(0, 0, sw, sh);
      s.globalCompositeOperation = "lighter";
      for (const f of h.shafts) {
        const ox = (f.x + 0.012 * Math.sin(t * 0.25 + f.ph)) * sw, w = f.w * sw;
        const gr = s.createLinearGradient(ox - perp[0] * w, -perp[1] * w, ox + perp[0] * w, perp[1] * w);
        gr.addColorStop(0, "rgba(255,236,190,0)");
        gr.addColorStop(0.5, `rgba(255,236,190,${0.8 * f.a})`);
        gr.addColorStop(1, "rgba(255,236,190,0)");
        s.fillStyle = gr;
        s.beginPath();
        s.moveTo(ox - perp[0] * w, -perp[1] * w);
        s.lineTo(ox + perp[0] * w, perp[1] * w);
        s.lineTo(ox + perp[0] * w + dir[0] * len, perp[1] * w + dir[1] * len);
        s.lineTo(ox - perp[0] * w + dir[0] * len, -perp[1] * w + dir[1] * len);
        s.fill();
      }
      s.globalCompositeOperation = "destination-in";
      const fade = s.createLinearGradient(0, 0, 0, sh);
      fade.addColorStop(0, "rgba(0,0,0,1)");
      fade.addColorStop(1, "rgba(0,0,0,0.1)");
      s.fillStyle = fade;
      s.fillRect(0, 0, sw, sh);
      ctx.globalAlpha = Math.min(1, beam * 0.8 * lit);
      ctx.drawImage(scratch, 0, 0, W, H);
      ctx.fillStyle = "rgb(255,240,205)"; // the dust drifts down each shaft
      for (const m of h.motes) {
        const f = h.shafts[m.k], u = (m.u + m.v * t) % 1, w = f.w * W;
        const ox = (f.x + 0.012 * Math.sin(t * 0.25 + f.ph)) * W + perp[0] * w * m.o + dir[0] * u * H * 1.4;
        const oy = perp[1] * w * m.o + dir[1] * u * H * 1.4 + Math.sin(t * 0.7 + m.ph) * H * 0.004;
        ctx.globalAlpha = beam * 0.5 * lit * Math.sin(Math.PI * u) * f.a;
        ctx.beginPath();
        ctx.arc(ox, oy, (m.sz * H) / 1080, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
  }

  window.render = function (t) {
    const h = helm;
    const { ctx, W, H, DUR } = h;
    const lit = h.none ? 1 : smooth((t - h.revA) / (h.revB - h.revA + h.tr));
    // a slow push-in (at most 1.05×) towards the sun
    const z = 1 + 0.05 * smooth(t / DUR), ax = h.sun[0], ay = H * 0.5;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, W, H);
    ctx.setTransform(z, 0, 0, z, ax - ax * z, ay - ay * z);
    if (t >= h.allOn) { // every piece lit: the glass in one draw
      ctx.drawImage(h.lit, 0, 0);
      light(ctx, h, t, lit, false);
      words(ctx, h, t);
      light(ctx, h, t, lit, true);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      return;
    }
    ctx.globalAlpha = 0.16; // dark glass: the window before its light
    ctx.drawImage(h.lit, 0, 0);
    ctx.globalAlpha = 1;
    const on = [new Path2D(), new Path2D()], moving = [];
    let any = [false, false];
    for (const u of h.units) {
      const a = level(h, u, t);
      if (a >= 1 && flare(h, u, t) <= 0.01) { on[u.inner ? 0 : 1].addPath(u.path); any[u.inner ? 0 : 1] = true; }
      else if (a > 0) moving.push(u);
    }
    for (const k of [0, 1]) {
      if (!any[k]) continue;
      ctx.save();
      if (!k) ctx.clip(h.innerRect);
      ctx.clip(on[k]);
      ctx.drawImage(h.lit, 0, 0);
      ctx.restore();
    }
    for (const u of moving) {
      ctx.save();
      if (u.inner) ctx.clip(h.innerRect);
      piece(ctx, h, u.path, level(h, u, t), flare(h, u, t));
      ctx.restore();
    }
    for (const u of h.overs) piece(ctx, h, u.path, level(h, u, t), flare(h, u, t));
    light(ctx, h, t, lit, false);
    words(ctx, h, t);
    light(ctx, h, t, lit, true);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  };
  window.TEXTS = (t) => {
    const h = helm, out = [];
    if (h.title && t >= h.titleTo) out.push({ text: h.title });
    const i = Math.floor((t - h.c0) / h.share);
    if (h.chapters.length && i >= 0 && i < h.chapters.length) out.push({ text: h.chapters[i] });
    return out;
  };

  setup().catch((e) => {
    console.error("Leadlight setup: " + e);
  });
})();
