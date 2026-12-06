// Chalkline (helmstudio code-styles pack, Apache-2.0): a lesson written on a board while you watch: a title, numbered
// steps, a small diagram, and a felt eraser wiping the board between pages. The starter page: it already writes a
// whole lesson from the user's title and steps; the writer changes the board's drawings, never the contract.
// Contract (contracts/README.md, Code shots): DUR, render(t) pure (any t, any order, no clock, no state between
// frames), READY once fonts and pictures load, TEXTS(t), EV. Everything is drawn in fractions of the size.
(function () {
  const helm = {};
  window.helm = helm;
  // three boards; Sun, Rose and Sky are the accent (one a shot); grain eats the chalk, glow lights the glass inks
  const BOARDS = {
    Chalk: { board: "#2F3D37", ink: "#ECEAE2", Sun: "#F1D372", Rose: "#F0A3B5", Sky: "#9FCBE6", grain: 0.45, glow: 0, residue: "226,228,220", smear: 0.36 },
    Whiteboard: { board: "#F4F5F2", ink: "#1E2740", Sun: "#E2811C", Rose: "#CF3767", Sky: "#2A6BCF", grain: 0.06, glow: 0, residue: "110,118,132", smear: 0.22 },
    Glass: { board: "#0E1114", ink: "#F4F7F5", Sun: "#FFD23F", Rose: "#FF5FA2", Sky: "#3FD0FF", grain: 0, glow: 0.7, residue: "210,222,228", smear: 0.2 },
  };
  const HEAD = "ChalklineHead", HAND = "ChalklineHand";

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
  const clamp = (x) => Math.min(1, Math.max(0, x));
  const smooth = (x) => { x = clamp(x); return x * x * (3 - 2 * x); };

  // a hand-drawn line: points (px) and their running length, so render(t) can draw the first part of it
  function line(pts) {
    const len = [0];
    for (let i = 1; i < pts.length; i++) len.push(len[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    return { pts, len, total: len[len.length - 1] || 1 };
  }
  // a curve from a to b that bows by `bend` (fraction of its length), with a small tremor
  function curve(r, a, b, bend, tremor, n = 32) {
    const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2, dx = b[0] - a[0], dy = b[1] - a[1];
    const c = [mx - dy * bend, my + dx * bend], ph = r() * 6, pts = [];
    for (let i = 0; i <= n; i++) {
      const u = i / n, w = tremor * Math.sin(u * 13 + ph) * Math.sin(Math.PI * u);
      const x = (1 - u) * (1 - u) * a[0] + 2 * (1 - u) * u * c[0] + u * u * b[0];
      const y = (1 - u) * (1 - u) * a[1] + 2 * (1 - u) * u * c[1] + u * u * b[1];
      pts.push([x - (dy / (Math.hypot(dx, dy) || 1)) * w, y + (dx / (Math.hypot(dx, dy) || 1)) * w]);
    }
    return line(pts);
  }
  // a hand-drawn ring: never closes exactly, overshoots its start a little
  function ring(r, cx, cy, rad) {
    const a0 = r() * Math.PI * 2, turn = Math.PI * 2 * (1.05 + r() * 0.07), ph = r() * 6, pts = [];
    for (let i = 0; i <= 60; i++) {
      const u = i / 60, a = a0 + turn * u, rr = rad * (1 + 0.035 * Math.sin(3 * a + ph)) * (0.97 + 0.07 * u);
      pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr * 0.94]);
    }
    return line(pts);
  }
  function wrap(ctx, text, maxW) {
    const rows = [];
    let cur = "";
    for (const w of text.split(/\s+/).filter(Boolean)) {
      const next = cur ? cur + " " + w : w;
      if (cur && ctx.measureText(next).width > maxW) { rows.push(cur); cur = w; } else cur = next;
    }
    if (cur) rows.push(cur);
    return rows;
  }
  // a row of text, with the width of every prefix so the hand can stop inside a letter
  function row(ctx, font, text, x, y, color) {
    ctx.font = font;
    const chars = [...text], cum = [0];
    for (let i = 1; i <= chars.length; i++) cum.push(ctx.measureText(chars.slice(0, i).join("")).width);
    return { text, font, x, y, color, cum, n: chars.length, size: parseFloat(font.split("px")[0]) };
  }

  async function setup() {
    const cfg = await (await fetch("helm.json")).json();
    const o = cfg.options || {}, tx = cfg.texts || {};
    const W = cfg.width, H = cfg.height, DUR = cfg.duration_s;
    const canvas = document.getElementById("c");
    canvas.width = W;
    canvas.height = H;
    for (const [name, file] of [[HEAD, "Caveat-Bold.ttf"], [HAND, "Mali-Medium.ttf"]])
      document.fonts.add(await new FontFace(name, `url(fonts/${file})`).load());
    const boardName = BOARDS[o.board] ? o.board : "Chalk";
    const B = BOARDS[boardName];
    const accent = B[o.accent] || B.Sun;
    const cps = o.pace === "Brisk" ? 17 : 10; // letters a second
    const perPage = Math.max(1, Math.min(6, Math.round(o.per_page || 3)));
    const wear = o.wear === undefined ? 0.4 : clamp(o.wear);
    const diagram = o.diagram === undefined ? true : !!o.diagram;
    const r = rng(cfg.seed || 1);
    const m = document.createElement("canvas").getContext("2d"); // for measuring

    // the board: base, mottle, ghosts of old erasures (wear), dust; made once
    const board = document.createElement("canvas");
    board.width = W;
    board.height = H;
    const b = board.getContext("2d");
    b.fillStyle = B.board;
    b.fillRect(0, 0, W, H);
    const light = boardName === "Whiteboard" ? "255,255,255" : B.residue;
    for (let i = 0; i < 40; i++) { // low mottle
      const x = r() * W, y = r() * H, rad = (0.08 + r() * 0.2) * W;
      const g = b.createRadialGradient(x, y, 0, x, y, rad);
      const dark = r() < 0.5;
      g.addColorStop(0, dark ? `rgba(0,0,0,${boardName === "Whiteboard" ? 0.025 : 0.05})` : `rgba(${light},${boardName === "Glass" ? 0.012 : 0.025})`);
      g.addColorStop(1, "rgba(0,0,0,0)");
      b.fillStyle = g;
      b.fillRect(x - rad, y - rad, rad * 2, rad * 2);
    }
    b.lineCap = "round";
    b.filter = `blur(${Math.round(H * 0.012)}px)`; // ghost sweeps of earlier lessons, soft-edged
    for (let i = 0, n = Math.round(10 + 50 * wear); i < n; i++) {
      const y = r() * H, x = r() * W, len = (0.15 + r() * 0.4) * W;
      b.strokeStyle = `rgba(${B.residue},${(0.012 + r() * 0.03) * (0.5 + wear) * (boardName === "Whiteboard" ? 0.4 : 1)})`; // a whiteboard stays white
      b.lineWidth = (0.03 + r() * 0.07) * H;
      b.beginPath();
      b.moveTo(x - len / 2, y);
      b.quadraticCurveTo(x, y + (r() - 0.5) * 0.1 * H, x + len / 2, y + (r() - 0.5) * 0.05 * H);
      b.stroke();
    }
    b.filter = "none";
    for (let i = 0, n = Math.round(4000 * wear); i < n; i++) { // dust
      b.fillStyle = `rgba(${B.residue},${0.04 + r() * 0.12})`;
      const s = (0.5 + r() * 1.5) * (W / 1920);
      b.fillRect(r() * W, r() * H, s, s);
    }
    if (boardName === "Chalk") { // chalk dust gathered along the tray at the bottom
      const g = b.createLinearGradient(0, H * 0.9, 0, H);
      g.addColorStop(0, "rgba(226,228,220,0)");
      g.addColorStop(1, `rgba(226,228,220,${0.05 + 0.12 * wear})`);
      b.fillStyle = g;
      b.fillRect(0, H * 0.9, W, H * 0.1);
    }
    if (boardName !== "Chalk") { // a soft diagonal sheen on the glossy boards
      const g = b.createLinearGradient(0, 0, W, H);
      const a = boardName === "Glass" ? 0.045 : 0.5;
      g.addColorStop(0.2, "rgba(255,255,255,0)");
      g.addColorStop(0.42, `rgba(255,255,255,${a})`);
      g.addColorStop(0.62, "rgba(255,255,255,0)");
      b.fillStyle = g;
      b.fillRect(0, 0, W, H);
    }
    const vg = b.createRadialGradient(W / 2, H / 2, H * 0.35, W / 2, H / 2, W * 0.7); // darker edges
    vg.addColorStop(0, "rgba(0,0,0,0)");
    vg.addColorStop(1, `rgba(0,0,0,${boardName === "Whiteboard" ? 0.1 : 0.35})`);
    b.fillStyle = vg;
    b.fillRect(0, 0, W, H);

    // the smear an eraser leaves: streaks along its sweeps, shown where it has passed
    const residue = document.createElement("canvas");
    residue.width = W;
    residue.height = H;
    const rc = residue.getContext("2d");
    rc.lineCap = "round";
    for (let i = 0; i < 500; i++) {
      const y = H * (0.18 + r() * 0.8), x = r() * W, len = (0.06 + r() * 0.3) * W;
      rc.strokeStyle = `rgba(${B.residue},${0.03 + r() * 0.12})`;
      rc.lineWidth = (0.003 + r() * 0.025) * H;
      rc.beginPath();
      rc.moveTo(x, y);
      rc.quadraticCurveTo(x + len / 2, y + (r() - 0.5) * 0.04 * H, x + len, y + (r() - 0.5) * 0.02 * H);
      rc.stroke();
    }
    // chalk grain: specks the board shows through
    let grain = null;
    if (B.grain) {
      const gt = document.createElement("canvas");
      gt.width = gt.height = 256;
      const gc = gt.getContext("2d");
      for (let i = 0; i < 9000; i++) {
        gc.fillStyle = `rgba(0,0,0,${0.3 + r() * 0.7})`;
        const s = r() < 0.85 ? 1 : 2;
        gc.fillRect(Math.floor(r() * 256), Math.floor(r() * 256), s * (1 + Math.floor(r() * 3)), s);
      }
      grain = m.createPattern(gt, "repeat");
    }

    // the words: title on top, steps (one a row of the list) in pages of `per_page`
    const title = String(tx.title || "").trim();
    const steps = [].concat(tx.steps || []).flatMap((s) => String(s).split("\n")).map((s) => s.trim()).filter(Boolean);
    const pages = [];
    for (let i = 0; i < steps.length; i += perPage) pages.push({ steps: steps.slice(i, i + perPage).map((text, k) => ({ text, no: i + k + 1 })) });
    let tsize = H * 0.11;
    m.font = `${tsize}px ${HEAD}`;
    tsize = Math.min(tsize, (tsize * W * 0.86) / Math.max(1, m.measureText(title).width));
    const T = title ? row(m, `${tsize}px ${HEAD}`, title, W * 0.07, H * 0.15, B.ink) : null;
    const under = T ? curve(r, [T.x - W * 0.005, T.y + H * 0.03], [T.x + T.cum[T.n] + W * 0.01, T.y + H * 0.022], -0.01, H * 0.003) : null;

    const top = T ? H * 0.25 : H * 0.1, bottom = H * 0.92;
    for (const pg of pages) {
      const draws = diagram && pg.steps.length <= 4 && W >= H; // a tall frame keeps the whole width for the list
      const x0 = W * 0.07, x1 = draws ? W * 0.56 : W * 0.93;
      let size = Math.min(H * 0.058, W * 0.045), rows;
      for (;;) { // shrink the hand until the page fits
        m.font = `${size}px ${HAND}`;
        const num = size * 1.5;
        rows = pg.steps.map((s) => wrap(m, s.text, x1 - x0 - num));
        const need = rows.reduce((n, rr) => n + rr.length * size * 1.3, 0) + (pg.steps.length - 1) * size * 0.6;
        if (need <= bottom - top || size < H * 0.028) { pg.need = need; break; }
        size *= 0.93;
      }
      let y = top + Math.max(0, (bottom - top - pg.need) * 0.25) + size;
      pg.steps.forEach((s, k) => {
        s.num = row(m, `${size * 1.15}px ${HEAD}`, `${s.no}.`, x0, y, accent);
        s.rows = rows[k].map((t, j) => row(m, `${size}px ${HAND}`, t, x0 + size * 1.5, y + j * size * 1.3, B.ink));
        s.y = y;
        y += rows[k].length * size * 1.3 + size * 0.6;
      });
      if (draws) { // a flow of numbered rings down the right of the board, joined by arrows
        const n = pg.steps.length, dx0 = W * 0.6, dx1 = W * 0.93, slot = (bottom - top) / n;
        const rad = Math.min(H * 0.065, slot * 0.32);
        pg.steps.forEach((s, k) => {
          const cx = n === 1 ? (dx0 + dx1) / 2 : (dx0 + dx1) / 2 + (k % 2 ? 1 : -1) * W * 0.075;
          const cy = top + slot * (k + 0.5);
          s.node = { cx, cy, rad, ring: ring(r, cx, cy, rad), label: row(m, `${rad * 1.1}px ${HEAD}`, String(s.no), 0, cy + rad * 0.36, B.ink) };
          s.node.label.x = cx - s.node.label.cum[s.node.label.n] / 2;
          if (k) {
            const p = pg.steps[k - 1].node, dx = cx - p.cx, dy = cy - p.cy, d = Math.hypot(dx, dy);
            const a = [p.cx + (dx / d) * p.rad * 1.25, p.cy + (dy / d) * p.rad * 1.25], e = [cx - (dx / d) * rad * 1.25, cy - (dy / d) * rad * 1.25];
            const shaft = curve(r, a, e, k % 2 ? 0.12 : -0.12, H * 0.002, 24);
            const q = shaft.pts, l = q.length - 1, ang = Math.atan2(q[l][1] - q[l - 3][1], q[l][0] - q[l - 3][0]), hl = rad * 0.45;
            const barb = (s2) => line([[e[0] + Math.cos(ang + Math.PI - s2) * hl, e[1] + Math.sin(ang + Math.PI - s2) * hl], e]);
            s.node.arrow = [shaft, barb(0.5), barb(-0.5)];
          }
        });
      }
    }

    // the timeline: written at `cps`, sped up when the shot is short; holds share what is left; a wipe between pages
    const wipeD = Math.min(2, DUR * 0.1), gap = 0.3;
    const nodeD = (s) => (s.node ? (s.node.arrow ? 0.4 : 0) + 0.55 + 0.25 : 0);
    let writing = T ? (T.n / cps) * 1.1 + 0.5 + 0.3 : 0;
    for (const pg of pages) for (const s of pg.steps) writing += [...s.text].length / cps + nodeD(s) + gap;
    const minHold = pages.map((pg) => Math.max(1, 0.3 * pg.steps[pg.steps.length - 1].text.split(/\s+/).length));
    const fixed = 0.3 + Math.max(0, pages.length - 1) * (wipeD + 0.2) + minHold.reduce((a, x) => a + x, 0);
    const sp = Math.max(0.2, Math.min(1, (DUR - fixed) / Math.max(0.01, writing)));
    const spare = Math.max(0, DUR - fixed - writing * sp) / Math.max(1, pages.length);
    let c = 0.3;
    const focus = [];
    if (T) {
      T.from = c; T.dur = (T.n / cps) * 1.1 * sp; c += T.dur;
      under.from = c; under.dur = 0.5 * sp; c += under.dur + 0.3 * sp;
      focus.push({ t: T.from, y: T.y });
    }
    pages.forEach((pg, k) => {
      pg.from = c;
      for (const s of pg.steps) {
        s.from = c;
        focus.push({ t: c, y: s.y });
        const chars = s.rows.reduce((n, rr) => n + rr.n, 0) || 1, d = ([...s.text].length / cps) * sp;
        s.num.from = c; s.num.dur = Math.min(0.25, d * 0.3);
        let rc2 = c + s.num.dur;
        for (const rr of s.rows) { rr.from = rc2; rr.dur = (d * rr.n) / chars; rc2 += rr.dur; }
        c = rc2;
        if (s.node) {
          if (s.node.arrow) { s.node.arrow.forEach((a, i) => { a.from = c + i * 0.25 * sp; a.dur = (i ? 0.08 : 0.25) * sp; }); c += 0.4 * sp; }
          s.node.ring.from = c; s.node.ring.dur = 0.55 * sp; c += 0.55 * sp;
          s.node.label.from = c; s.node.label.dur = 0.25 * sp; c += 0.25 * sp;
        }
        c += gap * sp;
      }
      c += minHold[k] + spare;
      if (k < pages.length - 1) {
        pg.wipeFrom = c; pg.to = c + wipeD; c = pg.to + 0.2;
        focus.push({ t: pg.wipeFrom, y: H * 0.5 });
      } else { pg.wipeFrom = Infinity; pg.to = Infinity; }
    });
    const k = Math.max(1, c / (DUR - 0.05)); // too many words for the shot: everything runs k× faster to fit

    Object.assign(helm, { cfg, W, H, DUR, B, boardName, accent, ctx: canvas.getContext("2d"), board, residue, grain, T, under,
      pages, wipeD, wear, focus, title, steps, k });
    // the ink layer (the board's writing, before grain and erasing) and two small copies for the glass's glow
    const mk = (w, h) => { const cv = document.createElement("canvas"); cv.width = w; cv.height = h; return cv; };
    helm.ink = mk(W, H);
    helm.glow = B.glow ? [mk(Math.round(W / 4), Math.round(H / 4)), mk(Math.round(W / 10), Math.round(H / 10))] : null;
    window.DUR = DUR;
    const write = boardName === "Chalk" ? "chalk" : "marker";
    window.EV = (T ? [{ t: T.from / k, type: write }] : [])
      .concat(pages.flatMap((pg) => pg.steps.map((s) => ({ t: s.from / k, type: write }))))
      .concat(pages.filter((pg) => pg.wipeFrom < Infinity).map((pg) => ({ t: pg.wipeFrom / k, type: "wipe" }))).sort((a, b3) => a.t - b3.t);
    window.READY = true;
  }

  // the first part of a text row the hand has written by t; returns the hand's place while it writes
  function writeRow(g, rw, t) {
    const p = clamp((t - rw.from) / rw.dur);
    if (p <= 0) return null;
    g.font = rw.font;
    g.fillStyle = rw.color;
    if (p >= 1) { g.fillText(rw.text, rw.x, rw.y); return null; }
    const k = p * rw.n, i = Math.floor(k), w = rw.cum[i] + (rw.cum[Math.min(rw.n, i + 1)] - rw.cum[i]) * (k - i);
    g.save();
    g.beginPath();
    g.rect(rw.x - rw.size * 0.2, rw.y - rw.size * 1.3, w + rw.size * 0.2, rw.size * 1.8);
    g.clip();
    g.fillText(rw.text, rw.x, rw.y);
    g.restore();
    return [rw.x + w, rw.y - rw.size * 0.3];
  }
  // the first part of a drawn line by t
  function drawLine(g, ln, t, color, width) {
    const p = clamp((t - ln.from) / ln.dur);
    if (p <= 0) return null;
    const want = p * ln.total, q = ln.pts;
    g.strokeStyle = color;
    g.lineWidth = width;
    g.beginPath();
    g.moveTo(q[0][0], q[0][1]);
    let head = q[0];
    for (let i = 1; i < q.length; i++) {
      if (ln.len[i] <= want) { g.lineTo(q[i][0], q[i][1]); head = q[i]; continue; }
      const k = (want - ln.len[i - 1]) / (ln.len[i] - ln.len[i - 1]);
      head = [q[i - 1][0] + (q[i][0] - q[i - 1][0]) * k, q[i - 1][1] + (q[i][1] - q[i - 1][1]) * k];
      g.lineTo(head[0], head[1]);
      break;
    }
    g.stroke();
    return p < 1 ? head : null;
  }
  // where the eraser has been by p (0..1) of a wipe: six sweeps, left to right then back, top to bottom
  function swept(h, p) {
    const { W, H } = h, n = 6, x0 = -W * 0.04, x1 = W * 1.04, y0 = h.T ? H * 0.205 : H * 0.03, y1 = H * 0.97;
    const bh = (y1 - y0) / n, ew = bh * 2.7, path = new Path2D();
    const k = Math.min(n - 1, Math.floor(p * n)), f = p * n - k;
    for (let j = 0; j < k; j++) path.roundRect(x0, y0 + j * bh - bh * 0.1, x1 - x0, bh * 1.2, bh * 0.3);
    const ltr = k % 2 === 0, hx = ltr ? x0 + (x1 - x0) * f : x1 - (x1 - x0) * f;
    const a = ltr ? x0 : hx - ew / 2, w = ltr ? hx + ew / 2 - x0 : x1 - a;
    if (p < 1) path.roundRect(a, y0 + k * bh - bh * 0.1, Math.max(1, w), bh * 1.2, bh * 0.3);
    else path.roundRect(x0, y0 + k * bh - bh * 0.1, x1 - x0, bh * 1.2, bh * 0.3);
    return { path, head: [hx, y0 + (k + 0.5) * bh], bh, ew };
  }

  window.render = function (t0) {
    const h = helm, t = t0 * h.k;
    const { ctx, W, H, B } = h;
    // the camera: front on, 1.04×, leaning a little toward the line being written
    let fy = H * 0.5, prev = H * 0.5;
    for (const e of h.focus) { fy += (e.y - prev) * smooth((t - e.t) / 0.9); prev = e.y; }
    const z = 1.04, lim = ((1 - 1 / z) / 2) * 0.95;
    const cy = H * 0.5 + Math.max(-lim, Math.min(lim, ((fy - H * 0.5) / H) * 0.05)) * H;
    const cx = W * 0.5 + Math.max(-lim, Math.min(lim, (smooth(t0 / h.DUR) - 0.5) * 0.03)) * W;
    const cam = [z, 0, 0, z, W / 2 - z * cx, H / 2 - z * cy];

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
    ctx.setTransform(...cam);
    ctx.drawImage(h.board, 0, 0);
    // the smear of every wipe so far (the one under way only where the eraser has been)
    const page = h.pages.find((pg) => t >= pg.from && t < pg.to + 0.2) || null;
    for (const pg of h.pages) {
      if (t < pg.wipeFrom) continue;
      ctx.save();
      ctx.clip(swept(h, clamp((t - pg.wipeFrom) / h.wipeD)).path);
      ctx.globalAlpha = B.smear * (0.4 + 0.6 * h.wear);
      ctx.drawImage(h.residue, 0, 0);
      ctx.restore();
    }

    // the ink layer: the title, the page being written, cut by the eraser, then grained
    const g = h.ink.getContext("2d");
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = "source-over";
    g.globalAlpha = 1;
    g.clearRect(0, 0, W, H);
    g.textBaseline = "alphabetic";
    g.lineCap = g.lineJoin = "round";
    let hand = null;
    const lw = H * (h.boardName === "Chalk" ? 0.0058 : 0.005);
    if (h.T) {
      hand = writeRow(g, h.T, t) || hand;
      hand = drawLine(g, h.under, t, h.accent, lw * 1.3) || hand;
    }
    if (page && t < page.to) {
      for (const s of page.steps) {
        hand = writeRow(g, s.num, t) || hand;
        for (const rw of s.rows) hand = writeRow(g, rw, t) || hand;
        if (s.node) {
          if (s.node.arrow) for (const a of s.node.arrow) hand = drawLine(g, a, t, B.ink, lw) || hand;
          hand = drawLine(g, s.node.ring, t, B.ink, lw) || hand;
          hand = writeRow(g, s.node.label, t) || hand;
        }
      }
    }
    let wipe = null;
    if (page && t >= page.wipeFrom) {
      wipe = swept(h, clamp((t - page.wipeFrom) / h.wipeD));
      g.globalCompositeOperation = "destination-out";
      g.fill(wipe.path);
    }
    if (h.grain) {
      g.globalCompositeOperation = "destination-out";
      g.globalAlpha = B.grain;
      g.fillStyle = h.grain;
      g.fillRect(0, 0, W, H);
    }
    ctx.globalAlpha = h.boardName === "Whiteboard" ? 0.94 : 1;
    ctx.drawImage(h.ink, 0, 0);
    ctx.globalAlpha = 1;
    if (h.glow) { // the glass's fluorescent inks: two soft copies added on top
      const [a, b2] = h.glow;
      const ga = a.getContext("2d"), gb = b2.getContext("2d");
      ga.clearRect(0, 0, a.width, a.height);
      ga.drawImage(h.ink, 0, 0, a.width, a.height);
      gb.clearRect(0, 0, b2.width, b2.height);
      gb.drawImage(a, 0, 0, b2.width, b2.height);
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = B.glow * 0.55;
      ctx.drawImage(a, 0, 0, W, H);
      ctx.globalAlpha = B.glow * 0.6;
      ctx.drawImage(b2, 0, 0, W, H);
      ctx.globalCompositeOperation = "source-over";
      ctx.globalAlpha = 1;
    }

    // the tools: a stub of chalk or a marker at the hand while it writes; the felt eraser while it wipes
    if (hand && !wipe) {
      const u = Math.min(W, H);
      ctx.save();
      ctx.translate(hand[0], hand[1]);
      ctx.rotate(-0.75);
      if (h.boardName === "Chalk") {
        ctx.fillStyle = B.ink;
        ctx.beginPath();
        ctx.roundRect(0, -u * 0.007, u * 0.06, u * 0.014, u * 0.006);
        ctx.fill();
        ctx.fillStyle = "rgba(0,0,0,0.12)";
        ctx.fillRect(u * 0.004, u * 0.002, u * 0.054, u * 0.004);
      } else {
        ctx.fillStyle = h.boardName === "Glass" ? "#2A2F35" : "#D9DCE0";
        ctx.beginPath();
        ctx.roundRect(u * 0.012, -u * 0.012, u * 0.14, u * 0.024, u * 0.006);
        ctx.fill();
        ctx.fillStyle = B.ink === "#F4F7F5" ? h.accent : B.ink;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(u * 0.014, -u * 0.009);
        ctx.lineTo(u * 0.014, u * 0.009);
        ctx.fill();
        ctx.fillRect(u * 0.12, -u * 0.013, u * 0.035, u * 0.026);
      }
      ctx.restore();
    }
    if (wipe && t < page.to) {
      const { head, bh, ew } = wipe, eh = bh * 1.15; // the eraser seen from behind: a wooden back on a felt pad
      ctx.save();
      ctx.translate(head[0], head[1]);
      ctx.rotate(0.05 * Math.sin(t * 7));
      ctx.fillStyle = "rgba(0,0,0,0.28)"; // its shadow on the board
      ctx.beginPath();
      ctx.roundRect(-ew / 2 + eh * 0.08, -eh / 2 + eh * 0.12, ew, eh, eh * 0.2);
      ctx.fill();
      ctx.fillStyle = "#4A4744"; // the felt, showing round the edge
      ctx.beginPath();
      ctx.roundRect(-ew / 2, -eh / 2, ew, eh, eh * 0.2);
      ctx.fill();
      ctx.fillStyle = "#B48759"; // the wood
      ctx.beginPath();
      ctx.roundRect(-ew / 2 + eh * 0.07, -eh / 2 + eh * 0.07, ew - eh * 0.14, eh * 0.86, eh * 0.16);
      ctx.fill();
      ctx.strokeStyle = "rgba(70,45,20,0.35)"; // the grip's grooves
      ctx.lineWidth = eh * 0.05;
      for (const k of [-0.18, 0, 0.18]) {
        ctx.beginPath();
        ctx.moveTo(-ew * 0.36, eh * k);
        ctx.lineTo(ew * 0.36, eh * k);
        ctx.stroke();
      }
      ctx.restore();
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  };

  window.TEXTS = (t0) => {
    const h = helm, out = [], t = t0 * h.k;
    if (h.T && t >= h.T.from) out.push({ text: h.title });
    const page = h.pages.find((pg) => t >= pg.from && t < pg.to);
    if (page) for (const s of page.steps) if (t >= s.from) out.push({ text: s.text });
    return out;
  };

  setup().catch((e) => {
    console.error("Chalkline setup: " + e);
  });
})();
