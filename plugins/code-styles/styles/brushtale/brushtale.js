// Brushtale (helmstudio code-styles pack, Apache-2.0): a legend told in black ink and a faint indigo wash on warm
// paper, painted while you watch. The starter page: it already paints a river at night, writes the title and the
// narration and presses the seal; the writer changes the scene, never the contract.
// Contract (contracts/README.md, Code shots): DUR, render(t) pure (any t, any order, no clock, no state between
// frames), READY once fonts and pictures load, TEXTS(t), EV. Everything is drawn in fractions of the size.
(function () {
  const helm = {};
  window.helm = helm;
  const INK = { paper: "#EEE6D3", dense: "#1E1B18", mid: "#6B6560", pale: "#B9B2A6", indigo: "#4E6680", seal: "#C0392B" };
  const TITLE = "BrushtaleTitle", LINE = "BrushtaleLine";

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
  const smooth = (x) => { x = clamp(x); return x * x * (3 - 2 * x); }; // slow, fast, slow: a brush's pace
  const sine = (x) => 0.5 - 0.5 * Math.cos(Math.PI * clamp(x)); // the camera's ease

  // a ridge line across the frame (fractions): a few seeded peaks over a gentle roll; `side` keeps the peaks to one side
  function ridge(r, y0, rise, rough, side) {
    const peaks = [];
    const n = side ? 2 : 2 + Math.floor(r() * 2);
    for (let i = 0; i < n; i++) {
      const c = side ? 0.9 + r() * 0.2 : -0.05 + r() * 1.1;
      peaks.push({ c, h: rise * (0.5 + r() * 0.6), w: side ? 0.05 + r() * 0.06 : 0.07 + r() * 0.12 });
    }
    const ph = [r() * 6, r() * 6, r() * 6], pts = [];
    for (let i = 0; i <= 140; i++) {
      const x = side ? 0.66 + (i / 140) * 0.5 : -0.1 + (i / 140) * 1.2;
      let y = y0 - rise * 0.12;
      for (const p of peaks) y -= p.h * Math.exp(-Math.pow((x - p.c) / p.w, 2));
      y -= rough * (Math.sin(x * 11 + ph[0]) * 0.5 + Math.sin(x * 29 + ph[1]) * 0.3 + Math.sin(x * 61 + ph[2]) * 0.2);
      pts.push([x, side ? y + 1.2 * Math.max(0, 0.86 - x) : y]); // a cliff falls steeply into the water at its left
    }
    return side ? pts.filter((p) => p[1] < y0) : pts;
  }

  // a stroke: a path (px), its pressure along it, and 6 bristles as outlines; a dry brush ends some bristles early
  function stroke(r, pts, width, color, alpha, from, dur, dry, base) {
    const n = pts.length, nb = 6, bristles = [], ph = [r() * 6, r() * 6];
    const press = pts.map((_, i) => {
      const u = i / (n - 1), wave = 0.65 + 0.35 * Math.sin(u * 7 + ph[0]) * Math.sin(u * 3 + ph[1]);
      return width * (0.3 + 0.7 * Math.pow(Math.sin(Math.PI * Math.min(1, u * 1.25 + 0.04)), 0.5)) * wave;
    });
    const norm = pts.map((p, i) => {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
      const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
      return [-dy / l, dx / l];
    });
    for (let k = 0; k < nb; k++) {
      const off = k / (nb - 1) - 0.5, bw = 1.35 / nb, left = [], right = [];
      pts.forEach((p, i) => {
        const w = press[i];
        left.push([p[0] + norm[i][0] * w * (off - bw / 2), p[1] + norm[i][1] * w * (off - bw / 2)]);
        right.push([p[0] + norm[i][0] * w * (off + bw / 2), p[1] + norm[i][1] * w * (off + bw / 2)]);
      });
      bristles.push({ left, right, end: 1 - dry * r() * 0.6 * (Math.abs(off) + 0.3) });
    }
    return { pts, color, alpha, from, dur, bristles, base, top: Math.min(...pts.map((p) => p[1])) };
  }

  async function setup() {
    const cfg = await (await fetch("helm.json")).json();
    const o = cfg.options || {};
    const W = cfg.width, H = cfg.height, DUR = cfg.duration_s;
    const canvas = document.getElementById("c");
    canvas.width = W;
    canvas.height = H;
    for (const [name, file] of [[TITLE, "YujiBoku-Regular.ttf"], [LINE, "CormorantGaramond-Italic.ttf"]])
      document.fonts.add(await new FontFace(name, `url(fonts/${file})`).load());
    let photo = null;
    if (cfg.inputs && cfg.inputs.photo) {
      photo = new Image();
      photo.src = cfg.inputs.photo;
      await photo.decode();
    }
    const ink = o.ink === undefined ? 0.6 : o.ink;
    const dry = o.dry_brush === undefined ? 0.4 : o.dry_brush;
    const indigo = o.indigo === undefined ? true : !!o.indigo;
    const vertical = (o.layout || "Vertical") === "Vertical";
    const span = DUR * (o.pace === "Very slow" ? 0.7 : 0.55); // the painting's share of the shot
    const r = rng(cfg.seed || 1);
    const horizon = 0.64;

    // the paper: a sheet 1.2× the frame (the camera drifts over it), fibres and a few watermarks of darker pulp
    const paper = document.createElement("canvas");
    paper.width = Math.round(W * 1.2);
    paper.height = Math.round(H * 1.2);
    const px = paper.getContext("2d");
    px.fillStyle = INK.paper;
    px.fillRect(0, 0, paper.width, paper.height);
    for (let i = 0; i < 6; i++) {
      const x = r() * paper.width, y = r() * paper.height, rad = (0.05 + r() * 0.12) * W;
      const g = px.createRadialGradient(x, y, 0, x, y, rad);
      g.addColorStop(0, "rgba(120,100,70,0.06)");
      g.addColorStop(1, "rgba(120,100,70,0)");
      px.fillStyle = g;
      px.fillRect(x - rad, y - rad, rad * 2, rad * 2);
    }
    for (let i = 0; i < 2600; i++) {
      px.strokeStyle = `rgba(90,70,45,${0.03 + r() * 0.05})`;
      px.lineWidth = Math.max(0.5, W / 3000);
      const x = r() * paper.width, y = r() * paper.height, a = r() * Math.PI, len = (0.004 + r() * 0.01) * W;
      px.beginPath();
      px.moveTo(x, y);
      px.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len);
      px.stroke();
    }

    // the mountains, far to near: each a ridge stroke and the wash below it; depth sets ink, width and drift
    const layers = [
      { depth: 0.3, color: INK.pale, alpha: 0.6, ridges: 2, y: horizon - 0.03, rise: 0.34, rough: 0.008, width: 0.006 },
      { depth: 0.6, color: INK.mid, alpha: 0.75, ridges: 2, y: horizon - 0.005, rise: 0.2, rough: 0.012, width: 0.009 },
      { depth: 1.0, color: INK.dense, alpha: 0.95, ridges: 1, y: horizon + 0.005, rise: 0.3, rough: 0.012, width: 0.011 },
    ];
    const strokes = [];
    const count = layers.reduce((n, l) => n + l.ridges, 0) + 1; // + the boat
    const slot = (span * 0.92) / count;
    let k = 0;
    for (const l of layers) {
      for (let i = 0; i < l.ridges; i++) {
        const pts = ridge(r, l.y, l.rise * (0.7 + r() * 0.5), l.rough, l.depth === 1).map((p) => [p[0] * W, p[1] * H]);
        const s = stroke(r, pts, l.width * W, l.color, l.alpha * (0.45 + ink * 0.65), DUR * 0.03 + k * slot, slot * 1.6, dry, l.y * H);
        s.depth = l.depth;
        strokes.push(s);
        k++;
      }
    }
    const boat = { x: 0.24 + r() * 0.08, from: DUR * 0.03 + k * slot, dur: slot * 1.4 };
    // narration lines: each gets an equal share of the shot, written in, held, then paled away
    const lines = [].concat((cfg.texts && cfg.texts.narration) || []).map(String).filter((s) => s.trim());
    const title = String((cfg.texts && cfg.texts.title) || "").trim();
    const titleFrom = Math.min(DUR - 1.5, span + DUR * 0.02);
    const titleTo = Math.min(DUR - 0.8, titleFrom + Math.max(1.2, DUR * 0.18));
    const sealAt = Math.min(DUR - 0.4, titleTo + 0.4);
    // streaks of bare water that break the reflections: short bands, close under the horizon, sparse further down
    const streaks = new Path2D();
    for (let y = horizon + 0.004; y < 1; ) {
      const h = (0.003 + r() * 0.007) * H;
      for (let x = -0.1; x < 1.1; ) {
        const len = 0.08 + r() * 0.35;
        streaks.rect(x * W, y * H, len * W, h * (0.6 + r() * 0.8));
        x += len + 0.01 + r() * 0.08;
      }
      y += (h * (1.4 + (y - horizon) * 9 * r())) / H;
    }
    const moon = new Path2D(); // a disc of bare paper with a slightly uneven edge (never a perfect circle)
    for (let i = 0, ph = r() * 6; i <= 72; i++) {
      const a = (i / 72) * Math.PI * 2, rad = H * 0.06 * (1 + 0.025 * Math.sin(a * 3 + ph) + 0.012 * Math.sin(a * 7));
      if (i) moon.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
      else moon.moveTo(rad, 0);
    }
    let pale = null; // the photo washed in pale ink, laid in with the middle ground
    if (photo) {
      pale = document.createElement("canvas");
      pale.width = W;
      pale.height = Math.round(H * horizon);
      const g = pale.getContext("2d");
      g.filter = "grayscale(1) contrast(1.4) brightness(1.1)";
      const s = Math.max(pale.width / photo.naturalWidth, pale.height / photo.naturalHeight);
      g.drawImage(photo, (pale.width - photo.naturalWidth * s) / 2, (pale.height - photo.naturalHeight * s) / 2,
        photo.naturalWidth * s, photo.naturalHeight * s);
    }
    Object.assign(helm, { cfg, W, H, DUR, ctx: canvas.getContext("2d"), paper, strokes, boat, lines, title, titleFrom,
      titleTo, sealAt, vertical, indigo, horizon, streaks, pale, span, moon, lineSize: H * 0.04, lineY: H * 0.9 });
    layTitle(helm.ctx, helm);
    window.DUR = DUR;
    window.EV = strokes.map((s) => ({ t: s.from, type: "brush" })).concat([{ t: sealAt, type: "seal" }]);
    window.READY = true;
  }

  // how much of a stroke shows at t (0..1)
  const shown = (s, t) => smooth((t - s.from) / s.dur);

  function drawStroke(ctx, h, s, p, flip) {
    const n = s.pts.length, head = Math.floor(p * (n - 1));
    if (head < 1) return;
    const H2 = 2 * h.horizon * h.H;
    const Y = (v) => (flip ? H2 - v : v);
    // the wash under the ridge, darkest at the peaks and gone into mist below them, as far as the brush has gone
    const fade = h.H * 0.3;
    const g = ctx.createLinearGradient(0, Y(s.top), 0, Y(Math.min(s.base, s.top + fade)));
    g.addColorStop(0, s.color);
    g.addColorStop(1, "rgba(238,230,211,0)");
    ctx.globalAlpha = s.alpha * 0.8;
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(s.pts[0][0], Y(s.base));
    for (let i = 0; i <= head; i++) ctx.lineTo(s.pts[i][0], Y(s.pts[i][1]));
    ctx.lineTo(s.pts[head][0], Y(s.base));
    ctx.fill();
    // the bristles, each an outline cut where the brush has got to (a dry one ends early: streaks)
    ctx.globalAlpha = s.alpha;
    ctx.fillStyle = s.color;
    for (const b of s.bristles) {
      const last = Math.min(head, Math.floor(b.end * (n - 1)));
      if (last < 1) continue;
      ctx.beginPath();
      ctx.moveTo(b.left[0][0], Y(b.left[0][1]));
      for (let i = 1; i <= last; i++) ctx.lineTo(b.left[i][0], Y(b.left[i][1]));
      for (let i = last; i >= 0; i--) ctx.lineTo(b.right[i][0], Y(b.right[i][1]));
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function drawBoat(ctx, h, t, flip) {
    const { W, H, boat } = h;
    const p = smooth((t - boat.from) / boat.dur);
    if (p <= 0) return;
    const x = (boat.x + 0.05 * (t / h.DUR)) * W, y = h.horizon * H + H * 0.03;
    const sy = flip ? -1 : 1;
    ctx.save();
    ctx.translate(x, flip ? 2 * h.horizon * H - y : y);
    ctx.scale(1, sy);
    ctx.globalAlpha = p * (flip ? 0.3 : 0.9);
    ctx.strokeStyle = ctx.fillStyle = INK.dense;
    ctx.lineCap = "round";
    ctx.lineWidth = H * 0.006;
    ctx.beginPath(); // the hull, a low arc
    ctx.moveTo(-W * 0.04, 0);
    ctx.quadraticCurveTo(0, H * 0.018, W * 0.045, -H * 0.004);
    ctx.stroke();
    ctx.beginPath(); // the fisherman, a few strokes, and his pole
    ctx.arc(-W * 0.004, -H * 0.03, H * 0.006, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = H * 0.005;
    ctx.beginPath();
    ctx.moveTo(-W * 0.004, -H * 0.024);
    ctx.lineTo(-W * 0.001, -H * 0.002);
    ctx.moveTo(W * 0.002, -H * 0.018);
    ctx.lineTo(W * 0.03, -H * 0.06);
    ctx.stroke();
    ctx.restore();
    ctx.globalAlpha = 1;
  }

  // the title laid out once, measured (fonts loaded): Vertical, a character a row, in columns (a word never split)
  // that end above the narration's band with a margin, smaller and then more columns as the title grows; Horizontal,
  // one row scaled to 80 % of the width (less in a narrow frame, so its seal fits). Cells in writing order; the seal
  // goes beside the last one. Both keep the columns or the row and the seal inside the frame.
  function layTitle(ctx, h) {
    const { W, H, title } = h;
    if (!title) return;
    ctx.font = `100px ${TITLE}`;
    ctx.textBaseline = "top";
    if (!h.vertical) {
      const room = Math.min(W * 0.8, W * 0.9 - H * 0.15); // the seal beside it stays in the frame
      const size = Math.min(H * 0.07, (room * 100) / ctx.measureText(title).width);
      ctx.font = `${size}px ${TITLE}`;
      let x = W * 0.5 - ctx.measureText(title).width / 2;
      h.titleSize = size;
      h.cells = [...title].map((c) => { const cell = { c, x, y: H * 0.1 }; x += ctx.measureText(c).width; return cell; });
      h.titleEnd = [x + size * 0.3, H * 0.1];
      return;
    }
    const top = H * 0.1, bottom = h.lineY - h.lineSize - H * 0.03; // the narration's cap line, less a margin
    const foot = Math.max(...[...title].map((c) => ctx.measureText(c).actualBoundingBoxDescent)) / 100; // a glyph's depth
    const step = (c) => (/[\p{L}\p{N}]/u.test(c) ? 1.05 : 0.5); // a space or a mark is half a row
    const units = (ws) => { const cs = [...ws.join(" ")]; return cs.reduce((n, c) => n + step(c), 0) - step(cs.at(-1)) + foot; };
    const words = title.split(/\s+/);
    let cols, size;
    for (let n = 1; ; n++) { // the fewest columns (up to 6) that keep the type at least 4.5 % of the height
      for (size = H * 0.075; size >= (n < 6 ? H * 0.045 : 0); size *= 0.97) {
        cols = [[]]; // words packed into columns as tall as the band
        for (const w of words) {
          if (cols.at(-1).length && units(cols.at(-1).concat(w)) * size > bottom - top) cols.push([]);
          cols.at(-1).push(w);
        }
        const wide = W * 0.09 + (cols.length - 1) * size * 1.35 + size * 0.7 + H * 0.055; // the columns and the seal
        if (cols.length <= n && Math.max(...cols.map(units)) * size <= bottom - top && wide <= W * 0.95) break;
      }
      if (size >= (n < 6 ? H * 0.045 : 0)) break;
    }
    h.titleSize = size;
    h.cells = [];
    cols.forEach((ws, k) => {
      const x = W * 0.09 + k * size * 1.35;
      let y = top;
      [...ws.join(" ")].forEach((c) => { h.cells.push({ c, x, y }); y += size * step(c); });
    });
    const last = h.cells[h.cells.length - 1];
    h.titleEnd = [last.x + size * 0.7, Math.min(last.y + size * 0.15, bottom - H * 0.055)];
  }

  function writeTitle(ctx, h, t) {
    if (!h.title || t < h.titleFrom) return;
    const size = h.titleSize, each = (h.titleTo - h.titleFrom) / h.cells.length;
    ctx.font = `${size}px ${TITLE}`;
    ctx.fillStyle = INK.dense;
    ctx.textBaseline = "top";
    ctx.textAlign = h.vertical ? "center" : "left";
    h.cells.forEach(({ c, x, y }, i) => {
      const p = smooth((t - h.titleFrom - i * each) / (each * 1.4)); // each character from its first stroke down
      if (p <= 0 || !c.trim()) return;
      ctx.save();
      ctx.beginPath();
      if (h.vertical) ctx.rect(x - size, y, size * 2, size * 1.1 * p);
      else ctx.rect(x, y - size * 0.1, ctx.measureText(c).width * p, size * 1.3);
      ctx.clip();
      ctx.fillText(c, x, y);
      ctx.restore();
    });
  }

  function seal(ctx, h, t) {
    if (!h.title || t < h.sealAt) return;
    const { H } = h;
    const s = H * 0.055, [x, y] = h.titleEnd || [h.W * 0.8, h.H * 0.6];
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(-0.04);
    ctx.fillStyle = INK.seal;
    ctx.globalAlpha = 0.92;
    ctx.beginPath(); // a square with soft, uneven corners
    ctx.moveTo(s * 0.08, 0);
    ctx.lineTo(s * 0.95, s * 0.03);
    ctx.lineTo(s, s * 0.92);
    ctx.lineTo(s * 0.06, s);
    ctx.closePath();
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.fillStyle = INK.paper; // the first character cut out of the red
    ctx.font = `${s * 0.7}px ${TITLE}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText([...h.title][0], s / 2, s / 2);
    ctx.restore();
  }

  function narration(ctx, h, t) {
    const { W, H, lines, DUR } = h;
    if (!lines.length) return null;
    const from = DUR * 0.08, share = (DUR * 0.84) / lines.length;
    const i = Math.floor((t - from) / share);
    if (i < 0 || i >= lines.length) return null;
    const k = (t - from - i * share) / share;
    const chars = [...lines[i]];
    const n = Math.ceil(chars.length * clamp(k / 0.4)); // written in over the first 40 %, paled over the last 20 %
    ctx.globalAlpha = 0.85 * (1 - smooth((k - 0.8) / 0.2));
    ctx.fillStyle = INK.dense;
    const x = W * (h.vertical ? 0.2 : 0.07);
    ctx.font = `${h.lineSize}px ${LINE}`;
    const fit = Math.min(1, (W * 0.95 - x) / ctx.measureText(lines[i]).width); // a long line gets smaller, never off the frame
    ctx.font = `${h.lineSize * fit}px ${LINE}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.fillText(chars.slice(0, n).join(""), x, h.lineY);
    ctx.globalAlpha = 1;
    return lines[i];
  }

  window.render = function (t) {
    const h = helm;
    const { ctx, W, H, DUR } = h;
    const cam = sine(t / DUR);
    // a small paper shake for three frames when the seal lands
    const f = Math.round((t - h.sealAt) * h.cfg.fps);
    const shake = h.title && f >= 0 && f < 3 ? [((f % 2) * 2 - 1) * H * 0.002, H * 0.0015] : [0, 0];
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = "source-over";
    ctx.drawImage(h.paper, -W * 0.1 - cam * W * 0.02 + shake[0], -H * 0.1 + shake[1]);
    ctx.globalCompositeOperation = "multiply"; // ink darkens the paper under it
    if (h.indigo) { // a night sky and the water, low indigo washes; the big quiet areas stay paper
      const g = ctx.createLinearGradient(0, 0, 0, H * h.horizon);
      g.addColorStop(0, "rgba(78,102,128,0.22)");
      g.addColorStop(1, "rgba(78,102,128,0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H * h.horizon);
      const w = ctx.createLinearGradient(0, H * h.horizon, 0, H);
      w.addColorStop(0, "rgba(78,102,128,0.16)");
      w.addColorStop(1, "rgba(78,102,128,0.03)");
      ctx.fillStyle = w;
      ctx.fillRect(0, H * h.horizon, W, H);
    }
    // the moon: a disc of bare paper rising slowly, a pale ring around it
    ctx.globalCompositeOperation = "source-over";
    const my = H * (0.42 - 0.2 * sine(t / DUR)), mx = W * 0.68 - cam * W * 0.006;
    ctx.fillStyle = INK.paper;
    ctx.translate(mx, my);
    ctx.fill(h.moon);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = "multiply";
    if (h.indigo) { // a soft indigo halo, never a drawn ring
      const halo = ctx.createRadialGradient(mx, my, H * 0.06, mx, my, H * 0.16);
      halo.addColorStop(0, "rgba(78,102,128,0.18)");
      halo.addColorStop(1, "rgba(78,102,128,0)");
      ctx.fillStyle = halo;
      ctx.fillRect(mx - H * 0.16, my - H * 0.16, H * 0.32, H * 0.32);
    }
    // the push-in (at most 1.08×) about the centre; each depth drifts at its own speed
    const zoom = 1 + 0.08 * cam;
    for (const s of h.strokes) {
      const p = shown(s, t);
      if (p <= 0) continue;
      ctx.setTransform(zoom, 0, 0, zoom, W / 2 - (W / 2) * zoom - cam * W * 0.03 * s.depth + shake[0], H / 2 - (H / 2) * zoom + shake[1]);
      drawStroke(ctx, h, s, p, false);
      ctx.save(); // the mirror: paler, broken by streaks of bare water
      ctx.clip(h.streaks);
      drawStroke(ctx, h, { ...s, alpha: s.alpha * 0.28 }, p, true);
      ctx.restore();
      if (s.depth === 0.6 && h.pale) { // the photo comes in with the middle ground
        ctx.globalAlpha = 0.22 * p;
        ctx.drawImage(h.pale, 0, 0);
        ctx.globalAlpha = 1;
      }
    }
    ctx.setTransform(zoom, 0, 0, zoom, W / 2 - (W / 2) * zoom - cam * W * 0.03 + shake[0], H / 2 - (H / 2) * zoom + shake[1]);
    drawBoat(ctx, h, t, false);
    ctx.save();
    ctx.clip(h.streaks);
    drawBoat(ctx, h, t, true);
    ctx.restore();
    ctx.setTransform(1, 0, 0, 1, shake[0], shake[1]);
    writeTitle(ctx, h, t);
    ctx.globalCompositeOperation = "source-over";
    seal(ctx, h, t);
    ctx.globalCompositeOperation = "multiply";
    narration(ctx, h, t);
    ctx.globalCompositeOperation = "source-over";
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  };
  window.TEXTS = (t) => {
    const out = [];
    const h = helm;
    if (h.lines.length) {
      const share = (h.DUR * 0.84) / h.lines.length, i = Math.floor((t - h.DUR * 0.08) / share);
      if (i >= 0 && i < h.lines.length) out.push({ text: h.lines[i] });
    }
    if (h.title && t >= h.titleTo) out.push({ text: h.title });
    return out;
  };

  setup().catch((e) => {
    console.error("Brushtale setup: " + e);
  });
})();
