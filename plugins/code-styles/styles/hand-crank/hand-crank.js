// Hand Crank (helmstudio code-styles pack, Apache-2.0): a silent-era scene in a modern film: a worn tinted print,
// hand-cranked motion and title cards in place of dialogue. The starter page: it already plays a street scene between
// the user's cards, with the print's wear on top; the writer changes the scenes, never the contract.
// Contract (contracts/README.md, Code shots): DUR, render(t) pure (any t, any order, no clock, no state between
// frames), READY once fonts and pictures load, TEXTS(t), EV. Everything is drawn in fractions of the picture.
(function () {
  const helm = {};
  window.helm = helm;
  const PRINT = { black: "#0E0D0B", white: "#E9E4D8" };
  const TINTS = { None: null, Sepia: "#8A6A45", Straw: "#C9B068", Sea: "#3F7A74", Dusk: "#6A4E78" };
  const SHOUT = "CrankShout", STORY = "CrankStory";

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
  const grey = (v) => `rgb(${v},${v},${v})`;

  async function setup() {
    const cfg = await (await fetch("helm.json")).json();
    const o = cfg.options || {};
    const W = cfg.width, H = cfg.height, DUR = cfg.duration_s;
    const canvas = document.getElementById("c");
    canvas.width = W;
    canvas.height = H;
    for (const [name, file] of [[SHOUT, "CinzelDecorative-Bold.ttf"], [STORY, "LibreCaslonText-Italic.ttf"]])
      document.fonts.add(await new FontFace(name, `url(fonts/${file})`).load());
    let photo = null;
    if (cfg.inputs && cfg.inputs.photo) {
      photo = new Image();
      photo.src = cfg.inputs.photo;
      await photo.decode();
    }
    // the picture: 4:3 in the middle of the frame, black at its sides
    const pw = Math.min(W, (H * 4) / 3), ph = Math.min(H, (W * 3) / 4);
    const pic = { x: (W - pw) / 2, y: (H - ph) / 2, w: pw, h: ph };
    const r = rng(cfg.seed || 1);
    const crank = Math.min(26, Math.max(14, o.crank || 18)); // defaults as plugin.json: helm.json holds only the options picked
    const wear = o.wear === undefined ? 0.4 : o.wear;
    const iris = o.iris === undefined ? true : !!o.iris;
    // the reel: the title card, then shots with the user's cards between them (at most `cards`, 15 words each)
    const cards = [].concat((cfg.texts && cfg.texts.cards) || []).map(String).filter((s) => s.trim())
      .slice(0, o.cards === undefined ? 3 : o.cards)
      .map((s) => s.trim().split(/\s+/).slice(0, 15).join(" "));
    const title = String((cfg.texts && cfg.texts.title) || "").trim();
    const hold = (s) => 1 + 0.3 * s.split(/\s+/).length; // a card holds 1 s plus 0.3 s a word
    const items = [];
    if (title) items.push({ kind: "card", text: title, shout: true, len: hold(title) });
    cards.forEach((c) => {
      items.push({ kind: "shot" });
      items.push({ kind: "card", text: c, len: hold(c) });
    });
    items.push({ kind: "shot" });
    const shots = items.filter((x) => x.kind === "shot");
    let cardTime = items.reduce((n, x) => n + (x.len || 0), 0);
    const fit = Math.min(1, (DUR * 0.55) / Math.max(cardTime, 0.001)); // cards never take more than 55 % of the reel
    cardTime *= fit;
    let at = 0;
    for (const x of items) {
      x.len = x.kind === "card" ? x.len * fit : (DUR - cardTime) / shots.length;
      x.from = at;
      at += x.len;
    }
    // each shot: a street of its own (house fronts, a lamp post) and a player crossing it, from left or right
    shots.forEach((s, i) => {
      s.houses = [];
      for (let x = -0.05; x < 1.05; ) {
        const w = 0.12 + r() * 0.16;
        s.houses.push({ x, w, h: 0.35 + r() * 0.3, tone: 70 + Math.floor(r() * 60), windows: 1 + Math.floor(r() * 3) });
        x += w + 0.01;
      }
      s.lamp = 0.2 + r() * 0.6;
      s.dir = i % 2 ? -1 : 1;
      s.players = 1 + (i % 2); // the second shot has a chaser
    });
    // the print: grain tiles, made once; each output frame picks one at a seeded offset
    const grain = [];
    for (let k = 0; k < 4; k++) {
      const g = document.createElement("canvas");
      g.width = g.height = 256;
      const gx = g.getContext("2d"), img = gx.createImageData(256, 256);
      for (let i = 0; i < img.data.length; i += 4) {
        const v = 128 + (r() - 0.5) * 120;
        img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
        img.data[i + 3] = 255;
      }
      gx.putImageData(img, 0, 0);
      grain.push(g);
    }
    const vignette = document.createElement("canvas");
    vignette.width = Math.round(pic.w);
    vignette.height = Math.round(pic.h);
    const vx = vignette.getContext("2d");
    const vg = vx.createRadialGradient(pic.w / 2, pic.h / 2, pic.h * 0.35, pic.w / 2, pic.h / 2, pic.w * 0.72);
    vg.addColorStop(0, "rgba(0,0,0,0)");
    vg.addColorStop(1, "rgba(0,0,0,0.75)");
    vx.fillStyle = vg;
    vx.fillRect(0, 0, pic.w, pic.h);
    Object.assign(helm, { cfg, W, H, DUR, ctx: canvas.getContext("2d"), pic, crank, wear, iris, items, grain, vignette,
      photo, tint: TINTS[o.tint === undefined ? "Straw" : o.tint], seed: cfg.seed || 1 });
    window.DUR = DUR;
    window.EV = items.map((x) => ({ t: x.from, type: x.kind === "card" ? "card" : "cut" }));
    window.READY = true;
  }

  const itemAt = (h, t) => h.items.find((x) => t >= x.from && t < x.from + x.len) || h.items[h.items.length - 1];

  // a player: hat, coat, legs and arms swinging at the crank's pace; big, readable from the back of a hall
  function player(ctx, x, y, s, tc, dir, tone) {
    const swing = Math.sin(tc * Math.PI * 3.2) * 0.5;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(dir * s, s);
    ctx.fillStyle = ctx.strokeStyle = grey(tone);
    ctx.lineCap = "round";
    ctx.lineWidth = 0.09;
    for (const k of [1, -1]) { // legs
      ctx.beginPath();
      ctx.moveTo(0, -0.95);
      ctx.lineTo(Math.sin(swing * k) * 0.35, 0);
      ctx.stroke();
    }
    ctx.beginPath(); // the coat
    ctx.moveTo(-0.18, -0.95);
    ctx.lineTo(0.18, -0.95);
    ctx.lineTo(0.13, -1.6);
    ctx.lineTo(-0.13, -1.6);
    ctx.fill();
    for (const k of [1, -1]) { // arms
      ctx.beginPath();
      ctx.moveTo(0, -1.52);
      ctx.lineTo(Math.sin(-swing * k + 0.2) * 0.4, -1.05);
      ctx.stroke();
    }
    ctx.beginPath(); // the head and its bowler
    ctx.arc(0, -1.75, 0.13, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(-0.2, -1.87, 0.4, 0.04);
    ctx.beginPath();
    ctx.arc(0, -1.87, 0.12, Math.PI, 0);
    ctx.fill();
    ctx.restore();
  }

  function shot(ctx, h, s, t) {
    const { pic } = h;
    const tc = Math.floor((t - s.from) * h.crank) / h.crank; // the scene moves at the crank's rate
    const k = tc / s.len;
    const X = (v) => pic.x + v * pic.w, Y = (v) => pic.y + v * pic.h;
    const sky = ctx.createLinearGradient(0, pic.y, 0, Y(0.7));
    sky.addColorStop(0, grey(205));
    sky.addColorStop(1, grey(170));
    ctx.fillStyle = sky;
    ctx.fillRect(pic.x, pic.y, pic.w, pic.h);
    if (h.photo) { // the user's picture as the set, in greys
      ctx.save();
      ctx.filter = "grayscale(1) contrast(1.2)";
      const sc = Math.max(pic.w / h.photo.naturalWidth, pic.h / h.photo.naturalHeight);
      ctx.drawImage(h.photo, pic.x + (pic.w - h.photo.naturalWidth * sc) / 2, pic.y + (pic.h - h.photo.naturalHeight * sc) / 2,
        h.photo.naturalWidth * sc, h.photo.naturalHeight * sc);
      ctx.restore();
    } else {
      for (const b of s.houses) { // house fronts, painted flats
        ctx.fillStyle = grey(b.tone);
        ctx.fillRect(X(b.x), Y(0.72 - b.h), b.w * pic.w, b.h * pic.h);
        ctx.fillStyle = grey(b.tone + 70);
        for (let i = 0; i < b.windows; i++)
          ctx.fillRect(X(b.x + ((i + 0.5) / b.windows) * b.w - 0.015), Y(0.72 - b.h * 0.7), pic.w * 0.03, pic.h * 0.06);
      }
      ctx.fillStyle = grey(110); // the pavement
      ctx.fillRect(pic.x, Y(0.72), pic.w, pic.h * 0.28);
      ctx.fillStyle = grey(40); // the lamp post
      ctx.fillRect(X(s.lamp), Y(0.3), pic.w * 0.008, pic.h * 0.45);
      ctx.fillRect(X(s.lamp) - pic.w * 0.012, Y(0.29), pic.w * 0.032, pic.h * 0.03);
    }
    // the players cross the street, head to toe in frame; a chaser a step behind
    for (let i = 0; i < s.players; i++) {
      const p = -0.1 + 1.2 * k - i * 0.22;
      const x = s.dir > 0 ? p : 1 - p;
      player(ctx, X(x), Y(0.9), pic.h * 0.2, tc + i * 0.3, s.dir, 25 + i * 30);
    }
    return { x: X(s.dir > 0 ? -0.1 + 1.2 * k : 1.1 - 1.2 * k), y: Y(0.72) };
  }

  function wrap(ctx, text, max) {
    const out = [];
    let line = "";
    for (const w of text.split(/\s+/)) {
      const next = line ? line + " " + w : w;
      if (ctx.measureText(next).width > max && line) {
        out.push(line);
        line = w;
      } else line = next;
    }
    if (line) out.push(line);
    return out;
  }

  function card(ctx, h, c) {
    const { pic } = h;
    ctx.fillStyle = PRINT.black;
    ctx.fillRect(pic.x, pic.y, pic.w, pic.h);
    ctx.strokeStyle = PRINT.white; // a thin cream rule inset from the edge
    ctx.lineWidth = Math.max(1, pic.h * 0.004);
    const m = pic.h * 0.06;
    ctx.strokeRect(pic.x + m, pic.y + m, pic.w - 2 * m, pic.h - 2 * m);
    ctx.fillStyle = PRINT.white;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const size = pic.h * (c.shout ? 0.09 : 0.065);
    ctx.font = `${size}px ${c.shout ? SHOUT : STORY}`;
    const lines = wrap(ctx, c.text, pic.w * 0.72);
    lines.forEach((l, i) => ctx.fillText(l, pic.x + pic.w / 2, pic.y + pic.h / 2 + (i - (lines.length - 1) / 2) * size * 1.35));
  }

  // the print's wear for output frame f: grain, a brightness pulse, specks, scratches, darker corners
  function print(ctx, h, f, t) {
    const { pic } = h;
    const r = rng(h.seed * 7919 + f * 104729);
    const late = clamp((t - (h.DUR - 3)) / 3); // the reel nears its end: more wear
    const wear = Math.min(1, h.wear * (1 + 0.8 * late));
    ctx.save();
    ctx.beginPath();
    ctx.rect(pic.x, pic.y, pic.w, pic.h);
    ctx.clip();
    ctx.globalCompositeOperation = "overlay";
    ctx.globalAlpha = 0.18 + 0.3 * wear;
    const g = h.grain[f % 4];
    ctx.fillStyle = ctx.createPattern(g, "repeat");
    ctx.translate(-r() * 256, -r() * 256);
    ctx.fillRect(pic.x, pic.y, pic.w + 256, pic.h + 256);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = "source-over";
    const pulse = (r() - 0.5) * 0.08 * (0.4 + wear);
    ctx.globalAlpha = Math.abs(pulse);
    ctx.fillStyle = pulse > 0 ? "#fff" : "#000";
    ctx.fillRect(pic.x, pic.y, pic.w, pic.h);
    ctx.globalAlpha = 1;
    for (let i = 0, n = Math.round(wear * 8 * r()); i < n; i++) { // specks: dust on this frame only
      ctx.fillStyle = r() < 0.7 ? "rgba(10,10,10,0.8)" : "rgba(240,240,240,0.8)";
      ctx.beginPath();
      ctx.arc(pic.x + r() * pic.w, pic.y + r() * pic.h, pic.h * (0.001 + r() * 0.004), 0, Math.PI * 2);
      ctx.fill();
    }
    const block = Math.floor(f / 10), sr = rng(h.seed * 31 + block * 7); // scratches: one a few frames long
    if (sr() < wear * 0.9) {
      const x = pic.x + sr() * pic.w;
      ctx.strokeStyle = "rgba(235,235,235,0.55)";
      ctx.lineWidth = Math.max(1, pic.h * 0.0015);
      ctx.beginPath();
      ctx.moveTo(x, pic.y);
      ctx.lineTo(x + (sr() - 0.5) * pic.w * 0.01, pic.y + pic.h);
      ctx.stroke();
    }
    ctx.drawImage(h.vignette, pic.x, pic.y);
    ctx.restore();
  }

  window.render = function (t) {
    const h = helm;
    const { ctx, W, H, pic } = h;
    const f = Math.floor(t * h.cfg.fps + 1e-6);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = "source-over";
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, W, H);
    const it = itemAt(h, t);
    const since = Math.floor((t - it.from) * h.cfg.fps + 1e-6);
    // gate jump: the picture slips up for two frames after each cut
    const jump = since < 2 && it.from > 0 ? -pic.h * 0.006 : 0;
    ctx.save();
    ctx.translate(0, jump);
    let subject = null;
    if (it.kind === "card") card(ctx, h, it);
    else subject = shot(ctx, h, it, t);
    if (it.kind === "shot") { // iris in at the start, out onto the subject at the end; else a fade through black
      const into = (t - it.from) / 0.6, out = (it.from + it.len - t) / 0.6;
      const k = clamp(Math.min(into, out));
      if (k < 1) {
        if (h.iris) {
          const cx = out < into ? subject.x : pic.x + pic.w / 2, cy = out < into ? subject.y : pic.y + pic.h / 2;
          const rad = k * Math.hypot(pic.w, pic.h);
          const mask = ctx.createRadialGradient(cx, cy, rad * 0.9, cx, cy, rad);
          mask.addColorStop(0, "rgba(0,0,0,0)");
          mask.addColorStop(1, "rgba(0,0,0,1)");
          ctx.fillStyle = k <= 0 ? "#000" : mask;
          ctx.fillRect(pic.x, pic.y, pic.w, pic.h);
        } else {
          ctx.globalAlpha = 1 - k;
          ctx.fillStyle = "#000";
          ctx.fillRect(pic.x, pic.y, pic.w, pic.h);
          ctx.globalAlpha = 1;
        }
      }
    }
    ctx.restore();
    print(ctx, h, f, t);
    if (since === 0 && it.from > 0) { // the splice: a white line flashes once at the cut
      ctx.fillStyle = "rgba(240,236,226,0.9)";
      ctx.fillRect(pic.x, pic.y + pic.h * 0.02, pic.w, Math.max(2, pic.h * 0.006));
    }
    if (h.tint) { // greys only, then the tint over everything
      ctx.globalCompositeOperation = "color";
      ctx.globalAlpha = 0.85;
      ctx.fillStyle = h.tint;
      ctx.fillRect(pic.x, pic.y, pic.w, pic.h);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "source-over";
    }
    ctx.fillStyle = "#000"; // the black sides stay black
    ctx.fillRect(0, 0, pic.x, H);
    ctx.fillRect(pic.x + pic.w, 0, W - pic.x - pic.w, H);
  };
  window.TEXTS = (t) => {
    const it = itemAt(helm, t);
    return it.kind === "card" ? [{ text: it.text }] : [];
  };

  setup().catch((e) => {
    console.error("Hand Crank setup: " + e);
  });
})();
