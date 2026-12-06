// Cutline (helmstudio code-styles pack, Apache-2.0): titles and credits as a 1960s screen print. The starter page:
// it already draws the user's title and credits; the writer changes scenes, shapes and moves, never the contract.
// Contract (contracts/README.md, Code shots): DUR, render(t) pure (any t, any order, no clock, no state between
// frames), READY once fonts and pictures load, TEXTS(t), EV. Everything is drawn in fractions of the size.
(function () {
  const helm = { ready: false };
  window.helm = helm;
  const PALETTES = {
    Newsprint: { key: "#15161A", stock: "#F1EBDD", field: "#E8B23A", spot: "#D9412B" },
    Lagoon: { key: "#10202A", stock: "#EAF0EC", field: "#3FA7A3", spot: "#F08A5D" },
    Plum: { key: "#1E1424", stock: "#F4EEE6", field: "#7D4E8C", spot: "#9FD36B" },
  };
  const FONT = "CutlineType";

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
  const easeOut = (x) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);

  async function setup() {
    const cfg = await (await fetch("helm.json")).json();
    const o = cfg.options || {};
    const W = cfg.width, H = cfg.height;
    const canvas = document.getElementById("c");
    canvas.width = W;
    canvas.height = H;
    const face = new FontFace(FONT, "url(fonts/Inter.woff2)", { weight: "100 900" });
    document.fonts.add(await face.load());
    let logo = null;
    if (cfg.inputs && cfg.inputs.logo) {
      logo = new Image();
      logo.src = cfg.inputs.logo;
      await logo.decode();
    }
    const pal = PALETTES[o.palette] || PALETTES.Newsprint;
    const beat = 60 / (o.tempo || 120);
    const misprint = o.misprint === undefined ? 0.4 : o.misprint;
    const per = Math.max(1, Math.min(3, o.per_screen || 1));
    const title = String((cfg.texts && cfg.texts.title) || "Untitled");
    const lines = [].concat((cfg.texts && cfg.texts.credits) || []).map(String).filter((s) => s.trim());
    const credits = lines.map((s) => {
      const m = s.split(/\s*[:—–]\s*/);
      return m.length > 1 ? { role: m[0], name: m.slice(1).join(" ") } : { role: "", name: s };
    });
    const groups = [];
    for (let i = 0; i < credits.length; i += per) groups.push(credits.slice(i, i + per));
    const DUR = cfg.duration_s;
    const roll = o.mode === "End roll";
    // scenes start on beats: credit scenes, then the title, which lands on a hit and holds to the end
    const titleBeats = Math.max(4, Math.round((DUR * 0.25) / beat));
    const sceneBeats = groups.length
      ? Math.max(2, Math.floor((DUR / beat - titleBeats) / groups.length))
      : 0;
    const scenes = groups.map((g, i) => ({ from: i * sceneBeats * beat, to: (i + 1) * sceneBeats * beat, credits: g }));
    const titleFrom = roll ? 0 : Math.min(DUR - 1, scenes.length ? scenes[scenes.length - 1].to : 0);
    const r = rng(cfg.seed || 1);
    // each ink is a layer nudged off register by the shape's own seed: it holds still while the shape moves
    const nudge = () => [(r() - 0.5) * 6 * misprint * (W / 1920), (r() - 0.5) * 6 * misprint * (W / 1920)];
    scenes.forEach((s, i) => {
      s.ink = { field: nudge(), spot: nudge(), key: nudge() };
      s.bars = 3 + Math.floor(r() * 3);
      s.side = i % 2 ? -1 : 1;
      // the spot sits beside the names, never on them
      s.spot = { x: r() < 0.5 ? 0.1 + r() * 0.12 : 0.78 + r() * 0.12, y: 0.25 + r() * 0.5, rad: 0.05 + r() * 0.04 };
    });
    const titleInk = { field: nudge(), spot: nudge(), key: nudge() };
    // the stock's fibre and the inks' mottle, made once
    const fibre = document.createElement("canvas");
    fibre.width = 512;
    fibre.height = 512;
    const fx = fibre.getContext("2d");
    for (let i = 0; i < 900; i++) {
      fx.strokeStyle = `rgba(80,60,40,${0.04 + r() * 0.05})`;
      fx.lineWidth = 0.6;
      fx.beginPath();
      const x = r() * 512, y = r() * 512, a = r() * Math.PI;
      fx.moveTo(x, y);
      fx.lineTo(x + Math.cos(a) * 18, y + Math.sin(a) * 18);
      fx.stroke();
    }
    Object.assign(helm, { cfg, W, H, ctx: canvas.getContext("2d"), pal, beat, scenes, titleFrom, titleInk, title,
      credits, roll, logo, fibre, DUR });
    window.DUR = DUR;
    window.EV = scenes.map((s) => ({ t: s.from, type: "hit" })).concat([{ t: titleFrom, type: "hit" }]);
    helm.ready = true;
    window.READY = true;
  }

  function text(ctx, s, x, y, size, weight, color, align) {
    ctx.font = `${weight} ${size}px ${FONT}`;
    const fit = Math.min(1, (ctx.canvas.width * 0.9) / (ctx.measureText(s).width * 0.82)); // never off the frame
    ctx.font = `${weight} ${size * fit}px ${FONT}`;
    ctx.fillStyle = color;
    ctx.textAlign = align || "center";
    ctx.textBaseline = "middle";
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(0.82, 1); // a condensed cut of the type
    ctx.fillText(s, 0, 0);
    ctx.restore();
  }

  function scene(h, s, t) {
    const { ctx, W, H, pal, beat } = h;
    const k = (t - s.from) / beat; // beats into the scene
    const inT = easeOut(k * 2); // half a beat in
    // field: bars slide in from the scene's side; the gap between them holds the names
    for (let b = 0; b < s.bars; b++) {
      const y = (b + 0.5) / s.bars;
      const enter = easeOut((k - b * 0.25) * 2);
      const x0 = s.side > 0 ? -W + enter * W : W - enter * W;
      ctx.fillStyle = pal.field;
      ctx.fillRect(x0 + s.ink.field[0], y * H - H * 0.06 + s.ink.field[1], W, H * 0.04);
    }
    ctx.fillStyle = pal.spot; // one spot shape: what the scene is about
    ctx.beginPath();
    ctx.arc((s.spot.x + s.ink.spot[0] / W) * W, s.spot.y * H + s.ink.spot[1], s.spot.rad * W * inT, 0, Math.PI * 2);
    ctx.fill();
    // names drop into the gap and lock with a two-frame jolt
    const lock = k >= 0.5 && k < 0.5 + (2 / h.cfg.fps) / beat ? H * 0.01 : 0;
    s.credits.forEach((c, i) => {
      const y = H * (0.5 + (i - (s.credits.length - 1) / 2) * 0.2);
      const drop = (1 - inT) * -H * 0.3 + lock;
      if (c.role) text(ctx, c.role.toUpperCase(), W / 2 + s.ink.key[0], y - H * 0.055 + drop, H * 0.032, 500, pal.key);
      text(ctx, c.name.toUpperCase(), W / 2 + s.ink.key[0], y + drop + s.ink.key[1], H * 0.085, 900, pal.key);
    });
  }

  function blind(h, t, at) {
    // blind cut: 8 slats flip one after another over one beat at a scene's start
    const { ctx, W, H, pal, beat } = h;
    const k = (t - at) / beat;
    if (k < 0 || k >= 1) return;
    for (let i = 0; i < 8; i++) {
      const f = Math.min(1, Math.max(0, k * 8 - i));
      const w = (W / 8) * Math.abs(Math.cos(f * Math.PI));
      if (f < 1) {
        ctx.fillStyle = f < 0.5 ? pal.key : pal.stock;
        ctx.fillRect((i + 0.5) * (W / 8) - w / 2, 0, w, H);
      }
    }
  }

  function titleCard(h, t) {
    const { ctx, W, H, pal, beat, titleInk: ink } = h;
    const k = (t - h.titleFrom) / beat;
    ctx.fillStyle = pal.field;
    ctx.fillRect(ink.field[0], H * 0.3 + ink.field[1], W, H * 0.4);
    // press run: one ink a pass; the last pass snaps every ink into line on the hit
    const snapped = k >= 2;
    const off = snapped ? [0, 0] : ink.key;
    if (k >= 1 || snapped) text(ctx, h.title.toUpperCase(), W / 2 + (snapped ? 0 : ink.spot[0] * 2), H / 2 + (snapped ? 0 : ink.spot[1] * 2), H * 0.16, 900, pal.spot);
    text(ctx, h.title.toUpperCase(), W / 2 + off[0], H / 2 + off[1], H * 0.16, 900, pal.key);
    if (h.logo) {
      const s = H * 0.12;
      ctx.drawImage(h.logo, W / 2 - s / 2, H * 0.78 - s / 2, s, (s * h.logo.naturalHeight) / h.logo.naturalWidth);
    }
  }

  function endRoll(h, t) {
    const { ctx, W, H, pal, credits, DUR } = h;
    const rowH = H * 0.12;
    const total = H + rowH * (credits.length + 2);
    const y0 = H - (t / DUR) * total; // the roll's speed fits the length
    text(ctx, h.title.toUpperCase(), W / 2, y0 + rowH, H * 0.09, 900, pal.key);
    credits.forEach((c, i) => {
      const y = y0 + rowH * (i + 3);
      if (y < -rowH || y > H + rowH) return;
      if (c.role) text(ctx, c.role.toUpperCase(), W / 2, y - H * 0.03, H * 0.026, 500, pal.spot);
      text(ctx, c.name.toUpperCase(), W / 2, y + H * 0.015, H * 0.05, 800, pal.key);
    });
  }

  function texts(h, t) {
    if (h.roll) return h.credits.map((c) => c.name).concat([h.title]);
    if (t >= h.titleFrom) return [h.title];
    const s = h.scenes.find((x) => t >= x.from && t < x.to);
    return s ? s.credits.map((c) => c.name) : [];
  }

  window.render = function (t) {
    const h = helm;
    const { ctx, W, H, pal } = h;
    ctx.fillStyle = pal.stock;
    ctx.fillRect(0, 0, W, H);
    if (h.roll) endRoll(h, t);
    else if (t >= h.titleFrom) titleCard(h, t);
    else {
      const s = h.scenes.find((x) => t >= x.from && t < x.to);
      if (s) {
        scene(h, s, t);
        if (s !== h.scenes[0]) blind(h, t, s.from);
      }
    }
    if (!h.roll && h.scenes.length && t >= h.titleFrom) blind(h, t, h.titleFrom);
    ctx.globalAlpha = 1;
    ctx.fillStyle = ctx.createPattern(h.fibre, "repeat");
    ctx.fillRect(0, 0, W, H);
  };
  window.TEXTS = (t) => texts(helm, t).map((s) => ({ text: s }));

  setup().catch((e) => {
    console.error("Cutline setup: " + e);
  });
})();
