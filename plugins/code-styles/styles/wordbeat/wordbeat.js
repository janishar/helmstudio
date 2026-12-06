// Wordbeat (helmstudio code-styles pack, Apache-2.0): lyrics, quotes and speech as kinetic type. The starter page:
// it already draws the user's lines word by word; the writer changes timing, layout and moves, never the contract.
// Contract (contracts/README.md, Code shots): DUR, render(t) pure (any t, any order, no clock, no state between
// frames), READY once fonts load, TEXTS(t), EV. Type space is in units of the block width (BW = 1000); the camera
// maps it to the frame, so every size works.
(function () {
  const helm = { ready: false };
  window.helm = helm;
  const PALETTES = {
    Night: { ground: "#0E0F13", type: "#F4F1EA", accent: "#FF5A36", ghost: "#33353D" },
    Paper: { ground: "#F3EFE6", type: "#17171A", accent: "#2D5BFF", ghost: "#D6CFC1" },
    Cobalt: { ground: "#1B2CC1", type: "#FFFFFF", accent: "#FFD23F", ghost: "#3747D0" },
  };
  const SANS = "WordbeatSans", SERIF = "WordbeatSerif";
  const BW = 1000; // a block's width in type space
  const GAP = 0.035 * BW; // between rows
  const HALF_PI = Math.PI / 2;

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
  const clamp01 = (x) => Math.min(1, Math.max(0, x));
  const easeOut = (x) => 1 - Math.pow(1 - clamp01(x), 3);
  const easeInOut = (x) => ((x = clamp01(x)) < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
  const easeSnap = (x) => ((x = clamp01(x)) < 0.5 ? 16 * x ** 5 : 1 - Math.pow(-2 * x + 2, 5) / 2);
  const lerp = (a, b, k) => a + (b - a) * k;
  const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));

  // "0:12.5" or "12.5" → seconds
  function seconds(s) {
    const m = /^(?:(\d+):)?(\d+(?:\.\d+)?)$/.exec(s);
    return m ? (m[1] ? +m[1] * 60 : 0) + +m[2] : null;
  }

  // lines → words. A line may start with "[12.5]" or "0:12.5" (its first word's time); a word may end in "@12.5"
  // (its own time, e.g. from a voice or song take's word timestamps); "*word*" marks a word to stress.
  function parse(lines) {
    const words = [];
    lines.forEach((raw, li) => {
      let s = raw.trim();
      let lineT = null;
      const m = /^(?:\[((?:\d+:)?\d+(?:\.\d+)?)\]|(\d+:\d+(?:\.\d+)?))\s+/.exec(s);
      if (m) {
        lineT = seconds(m[1] || m[2]);
        s = s.slice(m[0].length);
      }
      s.split(/\s+/).filter(Boolean).forEach((w, wi) => {
        let t = null;
        const a = /^(.+)@((?:\d+:)?\d+(?:\.\d+)?)$/.exec(w);
        if (a) {
          w = a[1];
          t = seconds(a[2]);
        }
        if (wi === 0 && t === null) t = lineT;
        const emph = /^\*[^*]+\*\W*$/.test(w);
        w = w.replace(/\*/g, "");
        if (w) words.push({ text: w, emph, t, line: li, given: t !== null });
      });
    });
    return words;
  }

  // fill the times nobody gave: spread by word length between the known ones (a line end is a short pause)
  function timeWords(words, from, to, grid) {
    const n = words.length;
    const cum = [0];
    words.forEach((w, i) => {
      const lineEnd = i === n - 1 || words[i + 1].line !== w.line;
      cum.push(cum[i] + w.text.length + 3 + (lineEnd ? 5 : 0));
    });
    if (words[0].t === null) words[0].t = from;
    let ia = 0;
    for (let i = 1; i <= n; i++) {
      if (i < n && words[i].t === null) continue;
      const ta = words[ia].t;
      const tb = i < n ? words[i].t : Math.max(to, ta + 0.3 * (n - ia));
      for (let j = ia + 1; j < i; j++) words[j].t = ta + ((tb - ta) * (cum[j] - cum[ia])) / (cum[i] - cum[ia]);
      ia = i;
    }
    // no times given: land the words on the tempo's eighth notes when they fit
    if (grid && !words.some((w) => w.given) && n * grid <= to - from) {
      words.forEach((w, i) => {
        w.t = Math.round(w.t / grid) * grid;
        if (i) w.t = Math.max(w.t, words[i - 1].t + grid);
      });
    }
    words.forEach((w, i) => {
      if (i) w.t = Math.max(w.t, words[i - 1].t + 0.04);
    });
  }

  async function setup() {
    const cfg = await (await fetch("helm.json")).json();
    const o = cfg.options || {};
    const W = cfg.width, H = cfg.height, DUR = cfg.duration_s;
    const canvas = document.getElementById("c");
    canvas.width = W;
    canvas.height = H;
    for (const [name, file] of [[SANS, "ArchivoBlack-Regular.ttf"], [SERIF, "DMSerifDisplay-Italic.ttf"]]) {
      document.fonts.add(await new FontFace(name, `url(fonts/${file})`).load());
    }
    // a CPU canvas: big scaled type on the GPU path can differ by a level in a few pixels from frame order alone
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.textAlign = "center"; // measured as drawn
    const pal = PALETTES[o.palette] || PALETTES.Night;
    const mode = ["Lyric", "Quote", "Speech"].includes(o.mode) ? o.mode : "Lyric";
    const camera = ["Glide", "Snap", "Still"].includes(o.camera) ? o.camera : "Snap";
    const stack = Math.max(1, Math.min(6, o.stack || 2));
    const turn = o.turn === undefined ? 0.5 : clamp01(o.turn);
    const beat = 60 / (o.tempo || 104);
    const tx = cfg.texts || {};
    const lines = [].concat(tx.lines || []).flatMap((s) => String(s).split("\n")).filter((s) => s.trim());
    const by = String(tx.by || "").trim();
    const r = rng(cfg.seed || 1);

    // timing: words fill the shot up to the closing pull-back, which needs ~2.6 s at the end
    const words = parse(lines);
    const room = DUR - 2.6 > DUR * 0.6;
    if (!words.length) {
      // no lines typed: only the ground and the grid (never words the user did not write)
      Object.assign(helm, { cfg, W, H, DUR, ctx, pal, mode, camera, beat, words, blocks: [], by: "", revealAt: Infinity, byAt: Infinity });
      Object.assign(window, { DUR, EV: [] });
      helm.ready = true;
      window.READY = true;
      return;
    }
    timeWords(words, 0, room ? DUR - 2.6 : DUR * 0.92, mode === "Lyric" ? beat / 2 : 0);

    // blocks: up to `stack` words of one line, each word a row fitted to the block's width
    const blocks = [];
    let cur = null;
    words.forEach((w) => {
      if (!cur || cur.words.length >= stack || cur.line !== w.line) blocks.push((cur = { words: [], line: w.line }));
      cur.words.push(w);
    });
    for (const b of blocks) {
      // no stress marked in the block: stress its longest word of 5 letters or more
      if (!b.words.some((w) => w.emph)) {
        const long = b.words.reduce((a, w) => (w.text.length > a.text.length ? w : a));
        if (long.text.length >= 5 && b.words.length > 1) long.emph = true;
      }
      let y = 0;
      for (const w of b.words) {
        w.shown = w.emph ? w.text : w.text.toUpperCase();
        w.font = w.emph ? SERIF : SANS;
        ctx.font = `100px ${w.font}`;
        const m = ctx.measureText(w.shown);
        const ink = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
        let s = BW / Math.max(1, m.actualBoundingBoxLeft + m.actualBoundingBoxRight);
        s = Math.min(s, (0.42 * BW) / ink); // a short word stays a row, not a wall
        w.size = 100 * s;
        w.rowH = ink * s;
        w.base = y + m.actualBoundingBoxAscent * s; // baseline, from the block's top
        w.cx = ((m.actualBoundingBoxLeft - m.actualBoundingBoxRight) / 2) * s; // centres the ink
        w.cy = y + w.rowH / 2;
        y += w.rowH + GAP;
      }
      b.h = y - GAP;
      for (const w of b.words) {
        w.base -= b.h / 2;
        w.cy -= b.h / 2;
      }
      b.start = b.words[0].t;
    }

    // place the blocks in type space: each beside the last, sometimes turned a quarter, never overlapping
    const box = (b) => (Math.round(b.rot / HALF_PI) % 2 ? [b.h, BW] : [BW, b.h]);
    const G = 0.18 * BW;
    const bounds = [Infinity, Infinity, -Infinity, -Infinity];
    const grow = (b) => {
      const [bw, bh] = box(b);
      bounds.splice(0, 4, Math.min(bounds[0], b.x - bw / 2), Math.min(bounds[1], b.y - bh / 2),
        Math.max(bounds[2], b.x + bw / 2), Math.max(bounds[3], b.y + bh / 2));
    };
    blocks.forEach((b, i) => {
      if (!i) return grow(Object.assign(b, { x: 0, y: 0, rot: 0 }));
      const p = blocks[i - 1];
      // turned a quarter either way, never upside down; a turned block often turns back
      if (p.rot) b.rot = r() < 0.6 ? 0 : p.rot;
      else b.rot = r() < turn * 0.7 ? (r() < 0.5 ? 1 : -1) * HALF_PI : 0;
      const [bw, bh] = box(b), [pw, ph] = box(p);
      const dirs = [[1, 0], [0, 1], [-1, 0], [0, -1]];
      for (let k = dirs.length - 1; k > 0; k--) {
        const j = Math.floor(r() * (k + 1));
        [dirs[k], dirs[j]] = [dirs[j], dirs[k]];
      }
      const free = (x, y) =>
        blocks.slice(0, i).every((q) => {
          const [qw, qh] = box(q);
          return Math.abs(q.x - x) * 2 >= qw + bw + G || Math.abs(q.y - y) * 2 >= qh + bh + G;
        });
      // of the free places beside the last block, take the one that keeps the whole layout most compact (so the
      // closing pull-back reads), with a little chance in it
      let at = null, best = Infinity;
      for (const [dx, dy] of dirs) {
        const slide = (r() - 0.5) * 0.5;
        const x = p.x + dx * ((pw + bw) / 2 + G) + (dy ? slide * pw : 0);
        const y = p.y + dy * ((ph + bh) / 2 + G) + (dx ? slide * ph : 0);
        if (!free(x, y)) continue;
        // by the frame's aspect only, so the same text lays out the same at every size
        const spread = Math.max(
          (Math.max(bounds[2], x + bw / 2) - Math.min(bounds[0], x - bw / 2)) / (W / H),
          Math.max(bounds[3], y + bh / 2) - Math.min(bounds[1], y - bh / 2),
        ) / BW + r() * 0.3;
        if (spread < best) [best, at] = [spread, [x, y]];
      }
      if (!at) {
        const right = Math.max(...blocks.slice(0, i).map((q) => q.x + box(q)[0] / 2));
        at = [right + G + bw / 2, p.y];
      }
      [b.x, b.y] = at;
      grow(b);
    });

    // the camera's travel to each block, and the closing pull-back over all of it
    const travel = camera === "Snap" ? 0.24 : 0.7;
    blocks.forEach((b, i) => {
      b.move = i ? Math.min(travel, 0.8 * (b.start - blocks[i - 1].start)) : 0;
    });
    const last = words[words.length - 1];
    const revealAt = room ? Math.max(last.t + 1.0, DUR - 1.8) : Infinity;
    // the name: on the pull-back, or in a short shot (no pull-back) over its last 1.2 s
    const byAt = room ? revealAt + 0.9 : DUR - 1.2;
    const all = bounds;
    // the pull-back keeps the turn most blocks share, so most words read upright
    const turns = {};
    blocks.forEach((b) => (turns[b.rot] = (turns[b.rot] || 0) + 1));
    const overRot = -Object.keys(turns).map(Number).sort((a, b) => turns[b] - turns[a])[0];

    Object.assign(helm, { cfg, W, H, DUR, ctx, pal, mode, camera, beat, words, blocks, by, revealAt, byAt, all, overRot });
    window.DUR = DUR;
    window.EV = blocks
      .slice(1)
      .map((b) => ({ t: Math.max(0, b.start - b.move), type: "move" }))
      .concat(words.filter((w) => w.emph).map((w) => ({ t: w.t, type: "land" })))
      .concat(isFinite(revealAt) ? [{ t: revealAt, type: "move" }] : [])
      .filter((e) => e.t < DUR)
      .sort((a, b) => a.t - b.t);
    helm.ready = true;
    window.READY = true;
  }

  // which block is current at t (the last one started), -1 before the first
  function blockAt(h, t) {
    let i = 0;
    while (i + 1 < h.blocks.length && t >= h.blocks[i + 1].start) i++;
    return i;
  }

  // the camera resting on block i at t: framed on the rows landed so far (it eases down and back as each lands),
  // the block upright, pushing in slowly
  function rest(h, i, t) {
    const b = h.blocks[i];
    const top = b.words[0].cy - b.words[0].rowH / 2;
    let fy = b.words[0].cy, span = b.words[0].rowH;
    for (const w of b.words.slice(1)) {
      const k = easeInOut((t - w.t) / 0.3);
      fy = lerp(fy, (top + w.cy + w.rowH / 2) / 2, k);
      span = lerp(span, w.cy + w.rowH / 2 - top, k);
    }
    const z = Math.min((0.62 * h.H) / span, (0.7 * h.W) / BW);
    return {
      x: b.x - Math.sin(b.rot) * fy,
      y: b.y + Math.cos(b.rot) * fy,
      rot: -b.rot,
      z: z * (1 + 0.025 * Math.max(0, t - b.start)),
    };
  }

  function mix(a, b, k, dip) {
    const z = Math.exp(lerp(Math.log(a.z), Math.log(b.z), k)) * (1 - dip * Math.sin(Math.PI * k));
    return { x: lerp(a.x, b.x, k), y: lerp(a.y, b.y, k), rot: a.rot + wrapAngle(b.rot - a.rot) * k, z };
  }

  function cam(h, t, noReveal) {
    const { blocks, camera } = h;
    if (!blocks.length) return { x: 0, y: 0, rot: 0, z: h.H / BW };
    if (!noReveal && t >= h.revealAt) {
      const from = cam(h, h.revealAt, true);
      const [x0, y0, x1, y1] = h.all;
      const quarter = Math.round(h.overRot / HALF_PI) % 2 !== 0;
      const [aw, ah] = quarter ? [y1 - y0, x1 - x0] : [x1 - x0, y1 - y0];
      // with a name under it, the words fit the top of the frame, clear of the name
      const over = { x: (x0 + x1) / 2, y: (y0 + y1) / 2, rot: h.overRot, z: Math.min((0.84 * h.W) / aw, ((h.by ? 0.72 : 0.8) * h.H) / ah) };
      over.z = Math.min(over.z, from.z); // never push in for the pull-back
      if (h.by) {
        const d = (0.1 * h.H) / over.z; // the centre moves up a tenth of the frame
        over.x += d * Math.sin(over.rot);
        over.y += d * Math.cos(over.rot);
      }
      return mix(from, over, easeInOut((t - h.revealAt) / 1.5), 0);
    }
    const i = blockAt(h, t);
    const n = blocks[i + 1];
    let c;
    if (camera !== "Still" && n && t >= n.start - n.move) {
      const k = (t - (n.start - n.move)) / n.move;
      c = mix(rest(h, i, n.start - n.move), rest(h, i + 1, n.start), camera === "Snap" ? easeSnap(k) : easeInOut(k), camera === "Snap" ? 0.18 : 0.32);
    } else c = rest(h, i, t);
    // Lyric: each word lands with a small kick of the lens
    if (h.mode === "Lyric") {
      const w = blocks[i].words.filter((x) => x.t <= t).pop();
      if (w) c.z *= 1 + 0.03 * Math.exp(-(t - w.t) * 14);
    }
    return c;
  }

  function grid(h, c) {
    // a faint baseline grid in type space: it shows the travel when no words are in view
    const { ctx, W, H, pal } = h;
    const step = 0.25 * BW;
    const rr = Math.hypot(W, H) / 2 / c.z;
    ctx.strokeStyle = pal.ghost;
    ctx.globalAlpha = 0.35;
    ctx.lineWidth = 1 / c.z;
    ctx.beginPath();
    for (let x = Math.floor((c.x - rr) / step) * step; x <= c.x + rr; x += step) {
      ctx.moveTo(x, c.y - rr);
      ctx.lineTo(x, c.y + rr);
    }
    for (let y = Math.floor((c.y - rr) / step) * step; y <= c.y + rr; y += step) {
      ctx.moveTo(c.x - rr, y);
      ctx.lineTo(c.x + rr, y);
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  function word(h, w, t, state) {
    // state: "live" (the current block), "spent" (a block left behind, `fade` 0-1 into ghost), "all" (the pull-back)
    const { ctx, pal, mode } = h;
    if (t < w.t) return;
    const age = t - w.t;
    let scale = 1, dy = 0, alpha = 1;
    if (mode === "Lyric") scale = 1 + 0.18 * (1 - easeOut(age / 0.16)); // punches in, no fade
    else {
      const p = easeOut(age / (mode === "Quote" ? 0.4 : 0.2));
      alpha = p;
      dy = (1 - p) * 0.35 * w.rowH;
    }
    let color = w.emph ? pal.accent : pal.type;
    if (state.kind === "spent") {
      alpha *= 1 - 0.55 * state.fade;
      if (!w.emph && state.fade > 0.5) color = pal.ghost;
    } else if (mode === "Speech" && state.kind === "live" && state.next && t >= state.next.t) {
      alpha *= 0.55; // Speech: the word being said is full, the ones said settle back
    }
    ctx.save();
    ctx.translate(0, w.cy + dy);
    ctx.scale(scale, scale);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    ctx.font = `${w.size}px ${w.font}`;
    ctx.fillText(w.shown, w.cx, w.base - w.cy);
    ctx.restore();
  }

  window.render = function (t) {
    const h = helm;
    const { ctx, W, H, pal, blocks } = h;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.fillStyle = pal.ground;
    ctx.fillRect(0, 0, W, H);
    const c = cam(h, t);
    const revealing = t >= h.revealAt;
    const rk = revealing ? easeInOut((t - h.revealAt) / 1.5) : 0;
    ctx.translate(W / 2, H / 2);
    ctx.rotate(c.rot);
    ctx.scale(c.z, c.z);
    ctx.translate(-c.x, -c.y);
    grid(h, c);
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    const i = blocks.length ? blockAt(h, t) : -1;
    const view = Math.hypot(W, H) / 2 / c.z;
    blocks.forEach((b, j) => {
      if (j > i) return; // blocks ahead are empty space until their first word lands
      if (h.camera === "Still" && j < i && !revealing) return; // Still cuts: one block at a time
      if (Math.abs(b.x - c.x) > view + BW || Math.abs(b.y - c.y) > view + BW) return;
      // live: the current block; spent: left behind (ghost), fading in while the camera travels away; on the
      // pull-back every spent block comes back up
      const n = blocks[j + 1];
      let state = { kind: "live" };
      if (j < i) state = { kind: "spent", fade: revealing ? 1 - rk : 1 };
      else if (n && t >= n.start - n.move) state = { kind: "spent", fade: clamp01((t - (n.start - n.move)) / n.move) };
      ctx.save();
      ctx.translate(b.x, b.y);
      ctx.rotate(b.rot);
      if (h.mode === "Quote" && j === 0) {
        // an opening quote mark hangs beside the first block
        const w0 = b.words[0];
        if (t >= w0.t) {
          ctx.globalAlpha = easeOut((t - w0.t) / 0.4) * (state.kind === "spent" ? 1 - 0.55 * state.fade : 1);
          ctx.fillStyle = pal.accent;
          ctx.font = `${0.5 * BW}px ${SERIF}`;
          ctx.fillText("“", -BW * 0.58, -b.h / 2 + 0.3 * BW);
          ctx.globalAlpha = 1;
        }
      }
      b.words.forEach((w, k) => word(h, w, t, Object.assign({ next: b.words[k + 1] }, state)));
      ctx.restore();
    });
    // the name under the words: only what the user typed
    if (h.by && t >= h.byAt) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = easeOut((t - h.byAt) / 0.5);
      ctx.fillStyle = pal.type;
      ctx.textAlign = "center";
      ctx.font = `${0.05 * Math.min(W, H)}px ${SERIF}`;
      ctx.fillText("— " + h.by, W / 2, H * 0.93);
      ctx.globalAlpha = 1;
    }
  };

  window.TEXTS = (t) => {
    const h = helm;
    const out = [];
    if (h.by && t >= h.byAt) out.push({ text: h.by });
    if (h.blocks.length && t < h.revealAt) {
      const s = h.blocks[blockAt(h, t)].words.filter((w) => w.t <= t).map((w) => w.text).join(" ");
      if (s) out.unshift({ text: s });
    }
    return out;
  };

  setup().catch((e) => {
    console.error("Wordbeat setup: " + e);
  });
})();
