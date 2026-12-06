// Lampshade (helmstudio code-styles pack, Apache-2.0): a myth told by shadow puppets: jointed black cut-outs pressed
// to a paper screen lit from behind by one lamp. The starter page: it already lights the screen, walks a traveller in,
// brings an elder with a lantern, flies a bird across, focuses the title onto the screen and writes the lines below it;
// the writer changes the scene, never the contract.
// Contract (contracts/README.md, Code shots): DUR, render(t) pure (any t, any order, no clock, no state between
// frames), READY once fonts and pictures load, TEXTS(t), EV. Everything is drawn in fractions of the size; puppets
// are built in units of H / 1000.
(function () {
  const helm = {};
  window.helm = helm;
  const LAMPS = {
    Amber: { hot: "#FFE6B0", mid: "#EFA24A", edge: "#6E3410", ink: "#1A1009", frame: "#130B06", cream: "#EBD9B4",
      tints: ["#C8372D", "#2E7F78", "#E0A21C"] },
    Ember: { hot: "#FFCB9C", mid: "#DD6A34", edge: "#561A0C", ink: "#170A06", frame: "#110705", cream: "#F0CFAE",
      tints: ["#D9A23A", "#3B6EA0", "#86A84C"] },
    Moonlight: { hot: "#E6EFF5", mid: "#93AEC2", edge: "#26384B", ink: "#0D131A", frame: "#0A0E13", cream: "#D5DFE8",
      tints: ["#D1AE4C", "#B8473A", "#6FA08A"] },
  };
  const TITLE = "LampshadeTitle", LINE = "LampshadeLine";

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
  const sine = (x) => 0.5 - 0.5 * Math.cos(Math.PI * clamp(x));
  const TAU = Math.PI * 2;

  // a limb: a rounded bar from (0,0) down to (0,len), w wide at the top, w2 at the bottom
  function bar(p, len, w, w2) {
    p.moveTo(-w / 2, 0);
    p.arc(0, 0, w / 2, Math.PI, 0);
    p.lineTo(w2 / 2, len);
    p.arc(0, len, w2 / 2, 0, Math.PI);
    p.closePath();
    return p;
  }
  // punched holes in a cut-out (the light comes through): rows of small circles and diamonds, from the seed
  function holes(r, x0, x1, y0, y1, gap) {
    const p = new Path2D();
    for (let y = y0, row = 0; y < y1; y += gap, row++) {
      const kind = r() < 0.5;
      for (let x = x0 + (row % 2) * gap * 0.5; x < x1; x += gap) {
        const s = gap * (0.18 + r() * 0.08);
        p.moveTo(x + s, y);
        if (kind) p.arc(x, y, s, 0, TAU);
        else { p.lineTo(x, y + s * 1.3); p.lineTo(x - s, y); p.lineTo(x, y - s * 1.3); p.closePath(); }
      }
    }
    return p;
  }

  // a person, facing right (the root is the hip; y down; units of H / 1000). `hat` 0 a tall pointed cap, 1 a wide brim
  function person(r, hat, prop) {
    const torso = new Path2D();
    torso.moveTo(-30, -156);
    torso.quadraticCurveTo(-42, -150, -38, -120); // a rounded back shoulder
    torso.bezierCurveTo(-30, -80, -22, -50, -30, -10);
    torso.lineTo(-62, 74);
    for (let i = 1; i <= 7; i++) torso.lineTo(-62 + i * 19, 74 + (i % 2 ? 8 : 0)); // a cut, zigzag hem
    torso.lineTo(28, -10);
    torso.bezierCurveTo(22, -50, 32, -80, 38, -120);
    torso.quadraticCurveTo(42, -150, 30, -156);
    torso.closePath();
    const punch = holes(r, -20, 20, -132, 58, 17);
    const cut = new Path2D(torso);
    cut.addPath(punch); // filled even-odd: the holes stay open
    const head = [], piece = () => { const p = new Path2D(); head.push(p); return p; }; // one fill each: overlaps never cancel
    let q = piece();
    q.moveTo(-6, 0); // the neck
    q.lineTo(-7, -18);
    q.lineTo(8, -18);
    q.lineTo(7, 0);
    q.closePath();
    piece().ellipse(2, -42, 23, 26, 0, 0, TAU);
    q = piece();
    q.moveTo(20, -52);
    q.lineTo(36, -38); // the nose
    q.lineTo(22, -30);
    q.closePath();
    q = piece();
    if (hat === 0) {
      q.moveTo(-24, -58);
      q.quadraticCurveTo(-10, -150, -48, -176); // a tall cap curling back
      q.quadraticCurveTo(10, -120, 26, -60);
      q.closePath();
    } else {
      q.moveTo(-50, -60); // a wide brim and its crown
      q.lineTo(52, -62);
      q.lineTo(40, -70);
      q.quadraticCurveTo(2, -112, -38, -70);
      q.closePath();
      q = piece();
      q.moveTo(-26, -34); // a long beard
      q.quadraticCurveTo(-14, 30, 24, -24);
      q.lineTo(10, -30);
      q.closePath();
    }
    const eye = new Path2D();
    eye.ellipse(12, -46, 4.5, 3, 0, 0, TAU);
    const upper = bar(new Path2D(), 66, 18, 13);
    const fore = bar(new Path2D(), 58, 13, 10);
    fore.moveTo(-6, 56);
    fore.lineTo(10, 64); // the hand, a mitten with a thumb
    fore.lineTo(8, 76);
    fore.lineTo(-6, 72);
    fore.closePath();
    const thigh = bar(new Path2D(), 70, 24, 18);
    const shin = bar(new Path2D(), 70, 18, 13);
    shin.moveTo(-8, 66);
    shin.lineTo(26, 68); // the foot points the way he faces
    shin.lineTo(24, 78);
    shin.lineTo(-8, 78);
    shin.closePath();
    return { torso: cut, punch, head, eye, upper, fore, thigh, shin, prop };
  }

  // a staff and a lantern: the props a person can hold
  function staff() {
    const p = new Path2D();
    p.rect(-3.5, -150, 7, 330);
    p.moveTo(0, -168);
    p.ellipse(0, -164, 11, 16, 0, 0, TAU);
    return { kind: "staff", body: p };
  }
  function lantern(r) {
    const body = new Path2D(), glass = new Path2D();
    body.rect(-1.5, 0, 3, 40); // the cord
    body.moveTo(-26, 40);
    body.lineTo(26, 40);
    body.lineTo(20, 52);
    body.lineTo(24, 104);
    body.lineTo(-24, 104);
    body.lineTo(-20, 52);
    body.closePath();
    for (let i = 0; i < 3; i++) glass.rect(-17 + i * 12, 58, 8, 38); // windows of tinted skin
    body.moveTo(14, 104);
    body.lineTo(0, 118);
    body.lineTo(-14, 104);
    body.closePath();
    return { kind: "lantern", body, glass, tint: Math.floor(r() * 3) };
  }

  // a bird, facing right: a body, and wings in two joints that flap from t
  function bird() {
    const body = new Path2D();
    body.moveTo(46, -4);
    body.lineTo(62, 0); // the beak
    body.lineTo(44, 6);
    body.bezierCurveTo(30, 22, -20, 20, -44, 6);
    body.lineTo(-78, 16); // a forked tail
    body.lineTo(-62, 0);
    body.lineTo(-80, -12);
    body.lineTo(-44, -6);
    body.bezierCurveTo(-20, -18, 30, -22, 46, -4);
    body.closePath();
    const inner = new Path2D();
    inner.moveTo(-18, 0);
    inner.lineTo(18, 0);
    inner.lineTo(12, -54);
    inner.lineTo(-24, -50);
    inner.closePath();
    const outer = new Path2D();
    outer.moveTo(-12, 0);
    outer.lineTo(12, 0);
    for (let i = 0; i <= 4; i++) outer.lineTo(10 - i * 12, -46 - (i % 2 ? 10 : 22)); // cut feathers
    outer.closePath();
    const eye = new Path2D();
    eye.arc(36, -4, 3, 0, TAU);
    return { body, inner, outer, eye };
  }

  // a cut-out tree for the middle layer: a trunk, and a canopy of leaf shapes with punched veins
  function tree(r, H) {
    const s = H / 1000;
    const trunk = new Path2D();
    trunk.moveTo(-22, 0);
    trunk.bezierCurveTo(-14, -120, -30, -220, -8, -330);
    trunk.lineTo(10, -330);
    trunk.bezierCurveTo(4, -220, 20, -120, 30, 0);
    trunk.closePath();
    for (const [a, l] of [[-0.9, 120], [0.8, 140], [-0.3, 90]]) { // branches
      const y = -200 - r() * 100;
      trunk.moveTo(0, y);
      trunk.lineTo(Math.sin(a) * l, y - Math.cos(a) * l);
      trunk.lineTo(Math.sin(a) * l + 6, y - Math.cos(a) * l + 4);
      trunk.lineTo(10, y + 14);
      trunk.closePath();
    }
    const leaves = [];
    for (let i = 0; i < 30; i++) {
      const a = r() * TAU, d = Math.sqrt(r()) * 150, x = Math.cos(a) * d * 1.25, y = -360 + Math.sin(a) * d * 0.8;
      const leaf = new Path2D(), vein = new Path2D();
      const l = 40 + r() * 30, rot = r() * TAU, c = Math.cos(rot), sn = Math.sin(rot);
      const P = (u, v) => [x + u * c - v * sn, y + u * sn + v * c];
      leaf.moveTo(...P(-l, 0));
      leaf.quadraticCurveTo(...P(0, -l * 0.55), ...P(l, 0));
      leaf.quadraticCurveTo(...P(0, l * 0.55), ...P(-l, 0));
      leaf.closePath();
      vein.moveTo(...P(-l * 0.6, -1.5));
      vein.lineTo(...P(l * 0.6, -1.5));
      vein.lineTo(...P(l * 0.6, 1.5));
      vein.lineTo(...P(-l * 0.6, 1.5));
      vein.closePath();
      leaves.push({ leaf, vein });
    }
    return { trunk, leaves, s };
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
    let backdrop = null;
    if (cfg.inputs && cfg.inputs.backdrop) {
      backdrop = new Image();
      backdrop.src = cfg.inputs.backdrop;
      await backdrop.decode();
    }
    const L = LAMPS[o.lamp] || LAMPS.Amber;
    const figures = o.figures === undefined ? 3 : o.figures;
    const sway = o.sway === undefined ? 0.5 : o.sway;
    const flicker = o.flicker === undefined ? 0.3 : o.flicker;
    const tinted = o.tinted === undefined ? true : !!o.tinted;
    const layers = o.layers === undefined ? 3 : o.layers;
    const r = rng(cfg.seed || 1);
    const S = { x: W * 0.04, y: H * 0.05, w: W * 0.92, h: H * 0.8 }; // the screen inside the stage frame
    const ground = S.y + S.h * 0.9;
    const u = H / 1000;

    // the stage frame: dark wood with a faint grain, a hole for the screen (drawn over everything)
    const frame = document.createElement("canvas");
    frame.width = W;
    frame.height = H;
    const fx = frame.getContext("2d");
    fx.fillStyle = L.frame;
    fx.fillRect(0, 0, W, H);
    for (let i = 0; i < 900; i++) {
      fx.strokeStyle = `rgba(255,220,170,${0.012 + r() * 0.02})`;
      fx.lineWidth = Math.max(1, H / 900);
      const y = r() * H, x = r() * W, len = (0.05 + r() * 0.2) * W;
      fx.beginPath();
      fx.moveTo(x, y);
      fx.lineTo(x + len, y + (r() - 0.5) * H * 0.004);
      fx.stroke();
    }
    fx.clearRect(S.x, S.y, S.w, S.h);
    fx.strokeStyle = "rgba(0,0,0,0.6)";
    fx.lineWidth = H * 0.006;
    fx.strokeRect(S.x, S.y, S.w, S.h);

    // the lamp's glow, larger than the screen so the lamp can sway behind it
    const glow = document.createElement("canvas");
    glow.width = Math.round(S.w * 1.3);
    glow.height = Math.round(S.h * 1.3);
    const gx = glow.getContext("2d");
    const gr = gx.createRadialGradient(glow.width / 2, glow.height * 0.45, 0, glow.width / 2, glow.height * 0.45, glow.width * 0.55);
    gr.addColorStop(0, L.hot);
    gr.addColorStop(0.45, L.mid);
    gr.addColorStop(1, L.edge);
    gx.fillStyle = gr;
    gx.fillRect(0, 0, glow.width, glow.height);

    // the screen's skin (multiplied over the glow): panels sewn together, fibres, darker edges
    const skin = document.createElement("canvas");
    skin.width = Math.round(S.w);
    skin.height = Math.round(S.h);
    const kx = skin.getContext("2d");
    kx.fillStyle = "#fff";
    kx.fillRect(0, 0, skin.width, skin.height);
    for (let i = 1; i < 3; i++) { // two seams across
      const y = (i / 3 + (r() - 0.5) * 0.04) * skin.height;
      kx.fillStyle = "rgba(80,50,30,0.10)";
      kx.fillRect(0, y - H * 0.0015, skin.width, H * 0.003);
      kx.fillStyle = "rgba(80,50,30,0.16)";
      for (let x = r() * 20; x < skin.width; x += H * 0.012) kx.fillRect(x, y - H * 0.004, H * 0.004, H * 0.0015);
    }
    for (let i = 0; i < 3000; i++) {
      kx.strokeStyle = `rgba(90,60,35,${0.03 + r() * 0.06})`;
      kx.lineWidth = Math.max(0.5, W / 3200);
      const x = r() * skin.width, y = r() * skin.height, a = r() * Math.PI, len = (0.003 + r() * 0.008) * W;
      kx.beginPath();
      kx.moveTo(x, y);
      kx.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len);
      kx.stroke();
    }
    const vg = kx.createRadialGradient(skin.width / 2, skin.height / 2, skin.height * 0.35, skin.width / 2, skin.height / 2, skin.width * 0.62);
    vg.addColorStop(0, "rgba(0,0,0,0)");
    vg.addColorStop(1, "rgba(0,0,0,0.55)");
    kx.fillStyle = vg;
    kx.fillRect(0, 0, skin.width, skin.height);

    // the far layer: hills and a stand of trees held away from the screen, so soft and pale (or the backdrop picture)
    const far = document.createElement("canvas");
    far.width = Math.round(S.w * 1.1);
    far.height = Math.round(S.h);
    if (layers >= 3) {
      const sharp = document.createElement("canvas");
      sharp.width = far.width;
      sharp.height = far.height;
      const sx = sharp.getContext("2d");
      sx.fillStyle = L.ink;
      if (backdrop) { // the picture's darks become shadow
        const s = Math.max(sharp.width / backdrop.naturalWidth, sharp.height / backdrop.naturalHeight);
        sx.drawImage(backdrop, (sharp.width - backdrop.naturalWidth * s) / 2, (sharp.height - backdrop.naturalHeight * s) / 2,
          backdrop.naturalWidth * s, backdrop.naturalHeight * s);
        const img = sx.getImageData(0, 0, sharp.width, sharp.height), d = img.data;
        const ink = [1, 3, 5].map((i) => parseInt(L.ink.slice(i, i + 2), 16));
        for (let i = 0; i < d.length; i += 4) {
          const lum = (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) / 255;
          d[i] = ink[0]; d[i + 1] = ink[1]; d[i + 2] = ink[2];
          d[i + 3] = 255 * smooth((0.55 - lum) / 0.2) * (d[i + 3] / 255);
        }
        sx.putImageData(img, 0, 0);
      } else {
        const hy = sharp.height * 0.78, ph = [r() * 6, r() * 6];
        sx.beginPath();
        sx.moveTo(0, sharp.height);
        for (let i = 0; i <= 100; i++) {
          const x = i / 100;
          sx.lineTo(x * sharp.width, hy - sharp.height * (0.1 + 0.08 * Math.sin(x * 5 + ph[0]) + 0.05 * Math.sin(x * 13 + ph[1])));
        }
        sx.lineTo(sharp.width, sharp.height);
        sx.fill();
        for (let i = 0; i < 9; i++) { // far trees: narrow cones on the ridge
          const x = (0.05 + r() * 0.9) * sharp.width, h = sharp.height * (0.12 + r() * 0.1), y = hy - sharp.height * 0.08;
          sx.beginPath();
          sx.moveTo(x - h * 0.18, y);
          sx.lineTo(x, y - h);
          sx.lineTo(x + h * 0.18, y);
          sx.fill();
        }
      }
      const fc = far.getContext("2d");
      fc.filter = `blur(${Math.round(H * 0.006)}px)`;
      fc.globalAlpha = 0.4;
      fc.drawImage(sharp, 0, 0);
    }

    // the middle layer: the ground along the screen's foot, grass tufts, a tree with a canopy that sways
    const mid = document.createElement("canvas");
    mid.width = Math.round(S.w * 1.06);
    mid.height = Math.round(S.h);
    const mx = mid.getContext("2d");
    mx.fillStyle = L.ink;
    const gy = ground - S.y, ph = [r() * 6, r() * 6];
    mx.beginPath();
    mx.moveTo(0, mid.height);
    for (let i = 0; i <= 120; i++) {
      const x = i / 120;
      mx.lineTo(x * mid.width, gy - H * (0.008 * Math.sin(x * 9 + ph[0]) + 0.006 * Math.sin(x * 23 + ph[1])));
    }
    mx.lineTo(mid.width, mid.height);
    mx.fill();
    for (let i = 0; i < 40; i++) {
      const x = r() * mid.width, h = H * (0.015 + r() * 0.025);
      mx.beginPath();
      mx.moveTo(x - h * 0.3, gy + H * 0.01);
      mx.lineTo(x + (r() - 0.5) * h * 0.6, gy - h);
      mx.lineTo(x + h * 0.1, gy + H * 0.01);
      mx.fill();
    }
    const tr = tree(r, H);
    const treeAt = { x: S.x + S.w * 0.86, y: ground + H * 0.004 };
    // the canopy, cut once: leaves in ink, their veins cut out so the glow shows (box: 560 x 460 units, pivot 160 above its foot)
    const canopy = document.createElement("canvas");
    canopy.width = Math.ceil(560 * u);
    canopy.height = Math.ceil(460 * u);
    const cx = canopy.getContext("2d");
    cx.setTransform(u, 0, 0, u, canopy.width / 2, canopy.height - 160 * u);
    cx.translate(0, 300); // tree units: the canopy centres at y -360; the box's pivot is the trunk at -300
    cx.fillStyle = L.ink;
    for (const { leaf, vein } of tr.leaves) { // each vein cut before the next leaf lands on it
      cx.globalCompositeOperation = "source-over";
      cx.fill(leaf);
      cx.globalCompositeOperation = "destination-out";
      cx.fill(vein);
    }

    const hero = person(r, 0, staff());
    const elder = person(r, 1, lantern(r));
    const fowl = bird();
    // the cast and its timing, in fractions of the shot
    const cast = [{ who: hero, dir: 1, from: DUR * 0.03, to: DUR * 0.36, x0: S.x - W * 0.1, x1: S.x + S.w * 0.34,
      lift: [DUR * 0.44, DUR * 0.78], stoop: 0, size: 0.9 }];
    if (figures >= 2)
      cast.push({ who: elder, dir: -1, from: DUR * 0.16, to: DUR * 0.5, x0: S.x + S.w + W * 0.1, x1: S.x + S.w * 0.66,
        lift: [DUR * 0.56, DUR * 0.9], stoop: 0.12, size: 0.86 });
    const flight = figures >= 3 ? { from: DUR * 0.04, to: DUR * 0.4, y: S.y + S.h * 0.3 } : null;
    const title = String((cfg.texts && cfg.texts.title) || "").trim();
    const lines = [].concat((cfg.texts && cfg.texts.lines) || []).map(String).filter((s) => s.trim());
    const titleFrom = DUR * 0.38, titleTo = DUR * 0.48;
    const lamp = { ph: [r() * 6, r() * 6, r() * 6, r() * 6], up: Math.min(1.2, DUR * 0.1), down: Math.min(0.8, DUR * 0.06) };

    Object.assign(helm, { cfg, W, H, DUR, u, L, S, ground, ctx: canvas.getContext("2d"), frame, glow, skin, far, mid,
      tr, canopy, treeAt, cast, fowl, flight, title, lines, titleFrom, titleTo, lamp, sway, flicker, tinted, layers });
    window.DUR = DUR;
    const ev = [];
    for (const c of cast) ev.push({ t: c.from, type: "clack" }, { t: c.lift[0], type: "clack" });
    if (title) ev.push({ t: titleTo, type: "gong" });
    window.EV = ev.sort((a, b) => a.t - b.t);
    window.READY = true;
  }

  // the lamp's brightness at t: up at the start, a soft flicker (sums of seeded sines, so pure), down at the end
  function bright(h, t) {
    const p = h.lamp.ph;
    const n = 0.5 * Math.sin(TAU * 1.3 * t + p[0]) + 0.3 * Math.sin(TAU * 3.7 * t + p[1]) + 0.2 * Math.sin(TAU * 7.9 * t + p[2]);
    const up = 0.3 + 0.7 * smooth(t / h.lamp.up), down = 1 - 0.55 * smooth((t - (h.DUR - h.lamp.down)) / h.lamp.down);
    return up * down * (1 - h.flicker * 0.09 * (1 + n));
  }

  // draw one person at time t; returns the points its rods hold (in canvas px)
  function drawPerson(ctx, h, c, t) {
    const { u, L } = h, P = c.who, sw = 0.4 + h.sway;
    const k = (t - c.from) / (c.to - c.from);
    if (k <= 0) return [];
    const x = c.x0 + (c.x1 - c.x0) * sine(k);
    const walking = k < 1 ? Math.sin(Math.PI * clamp(k)) : 0; // stride swells and settles with the walk's ease
    const ph = (Math.abs(x - c.x0) / (u * 110)) * Math.PI; // the legs keep step with the ground covered
    const lift = smooth((t - c.lift[0]) / 0.6) * (1 - smooth((t - c.lift[1]) / 0.8)); // the gesture, raised and lowered
    const breathe = Math.sin(TAU * 0.35 * t + c.dir) * 0.02;
    const legA = 0.38 * sw * walking * Math.sin(ph), legB = -legA;
    const kneeA = 0.5 * sw * walking * Math.max(0, Math.sin(ph + 1.2)), kneeB = 0.5 * sw * walking * Math.max(0, Math.sin(ph + 1.2 + Math.PI));
    const bob = -Math.abs(Math.sin(ph)) * 6 * walking;
    const rods = [];
    ctx.save();
    ctx.translate(x, h.ground - 196 * c.size * u + bob * u);
    ctx.scale(c.dir * u * c.size, u * c.size);
    ctx.fillStyle = L.ink;
    const limb = (px, py, a, path, fn) => { ctx.save(); ctx.translate(px, py); ctx.rotate(a); for (const q of [].concat(path)) ctx.fill(q); if (fn) fn(); ctx.restore(); };
    const pt = (x2, y2) => { const m = ctx.getTransform(); return [m.a * x2 + m.c * y2 + m.e, m.b * x2 + m.d * y2 + m.f]; };
    // the back leg and the back arm first (all one ink: order only matters for the holes)
    limb(-4, 40, legB, P.thigh, () => limb(0, 68, kneeB, P.shin));
    ctx.save();
    ctx.rotate(c.stoop + breathe);
    limb(-14, -140, -0.15 + 0.3 * sw * walking * Math.sin(ph) - 0.2 * lift, P.upper, () => limb(0, 64, -0.3, P.fore));
    ctx.restore();
    limb(4, 40, legA, P.thigh, () => limb(0, 68, kneeA, P.shin));
    ctx.save();
    ctx.rotate(c.stoop + breathe);
    ctx.fill(P.torso, "evenodd");
    if (h.tinted) { // the punched holes take a tint: the light through dyed skin
      ctx.fillStyle = L.tints[c.dir > 0 ? 0 : 1];
      ctx.globalAlpha = 0.6;
      ctx.fill(P.punch);
      ctx.globalAlpha = 1;
      ctx.fillStyle = L.ink;
    }
    rods.push(pt(0, -60));
    const nod = 0.12 * lift * Math.sin(TAU * 0.6 * (t - c.lift[0])) - 0.05 * lift;
    limb(2, -148, nod, P.head);
    ctx.save(); // the eye: a pin of light
    ctx.translate(2, -148);
    ctx.rotate(nod);
    ctx.fillStyle = h.tinted ? L.tints[2] : L.mid;
    ctx.fill(P.eye);
    ctx.restore();
    // the front arm: it swings with the walk, then lifts the prop for the gesture
    const shoulder = -0.1 - 0.3 * sw * walking * Math.sin(ph) - 1.25 * lift;
    const elbow = -0.5 - 0.4 * lift + 0.1 * Math.sin(TAU * 0.5 * t) * sw;
    ctx.save();
    ctx.translate(14, -140);
    ctx.rotate(shoulder);
    ctx.fill(P.upper);
    ctx.translate(0, 64);
    ctx.rotate(elbow);
    ctx.fill(P.fore);
    ctx.translate(2, 64);
    rods.push(pt(0, 0));
    const world = c.stoop + breathe + shoulder + elbow; // props hang or stand by the world, not the hand
    if (P.prop.kind === "staff") {
      ctx.rotate(-world + 0.08 + 0.05 * Math.sin(ph) * walking);
      ctx.fill(P.prop.body);
    } else {
      ctx.rotate(-world + 0.25 * sw * Math.sin(TAU * 0.7 * t + 1) * (walking + lift)); // a pendulum
      ctx.fill(P.prop.body);
      ctx.fillStyle = h.tinted ? L.tints[P.prop.tint] : L.hot;
      ctx.globalAlpha = 0.7;
      ctx.fill(P.prop.glass);
      ctx.globalAlpha = 1;
    }
    ctx.restore();
    ctx.restore();
    ctx.restore();
    return rods;
  }

  function drawBird(ctx, h, t) {
    const f = h.flight, { u, L, S } = h;
    const k = (t - f.from) / (f.to - f.from);
    if (k <= 0 || k >= 1) return [];
    const x = S.x + S.w + h.W * 0.06 - (S.w + h.W * 0.14) * k;
    const y = f.y + Math.sin(k * TAU * 1.5) * h.H * 0.03;
    const flap = Math.sin(TAU * 2.1 * t);
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(-u * 0.9, u * 0.9); // it flies left
    ctx.rotate(0.08 * Math.cos(k * TAU * 1.5));
    ctx.fillStyle = L.ink;
    ctx.fill(h.fowl.body);
    ctx.translate(0, -6);
    ctx.rotate(0.75 * flap * (0.6 + h.sway * 0.8));
    ctx.fill(h.fowl.inner);
    ctx.translate(-4, -50);
    ctx.rotate(0.5 * Math.sin(TAU * 2.1 * t - 0.8));
    ctx.fill(h.fowl.outer);
    ctx.restore();
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(-u * 0.9, u * 0.9);
    ctx.fillStyle = h.tinted ? L.tints[2] : L.mid;
    ctx.fill(h.fowl.eye);
    ctx.restore();
    return [[x, y + 8 * u]];
  }

  // the title comes to the screen: large, soft and pale while held back near the lamp, then sharp against the skin
  function drawTitle(ctx, h, t) {
    if (!h.title || t < h.titleFrom) return;
    const { W, H, S, L } = h;
    const p = smooth((t - h.titleFrom) / (h.titleTo - h.titleFrom));
    let size = H * 0.1;
    ctx.font = `${size}px ${TITLE}`;
    const w = ctx.measureText(h.title).width;
    if (w > S.w * 0.8) size *= (S.w * 0.8) / w;
    ctx.save();
    ctx.translate(W / 2, S.y + S.h * 0.2);
    ctx.scale(1.35 - 0.35 * p, 1.35 - 0.35 * p);
    if (p < 1) ctx.filter = `blur(${(H * 0.014 * (1 - p)).toFixed(1)}px)`;
    ctx.globalAlpha = 0.25 + 0.7 * p;
    ctx.fillStyle = L.ink;
    ctx.font = `${size}px ${TITLE}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(h.title, 0, 0);
    ctx.restore();
  }

  // the lines: one at a time on the frame's lower rail, faded in and out
  function lineAt(h, t) {
    if (!h.lines.length) return null;
    const from = h.DUR * 0.06, share = (h.DUR * 0.9) / h.lines.length;
    const i = Math.floor((t - from) / share);
    if (i < 0 || i >= h.lines.length) return null;
    return { i, k: (t - from - i * share) / share };
  }
  function drawLine(ctx, h, t) {
    const at = lineAt(h, t);
    if (!at) return;
    const { W, H, S, L } = h;
    ctx.globalAlpha = smooth(at.k / 0.12) * (1 - smooth((at.k - 0.88) / 0.12));
    ctx.fillStyle = L.cream;
    let size = H * 0.042;
    ctx.font = `${size}px ${LINE}`;
    const w = ctx.measureText(h.lines[at.i]).width;
    if (w > W * 0.86) ctx.font = `${(size * W * 0.86) / w}px ${LINE}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(h.lines[at.i], W / 2, (S.y + S.h + H) / 2);
    ctx.globalAlpha = 1;
  }

  window.render = function (t) {
    const h = helm;
    const { ctx, W, H, S, DUR, u, L } = h;
    const zoom = 1 + 0.05 * sine(t / DUR); // the slow push-in from the audience
    const cam = (m) => ctx.setTransform(zoom, 0, 0, zoom, (W / 2) * (1 - zoom) - m * W * 0.01 * sine(t / DUR), (H / 2) * (1 - zoom));
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    ctx.fillStyle = L.frame;
    ctx.fillRect(0, 0, W, H);
    cam(0);
    ctx.save();
    ctx.beginPath();
    ctx.rect(S.x, S.y, S.w, S.h);
    ctx.clip();
    // the lamp sways a little behind the screen, so the hot spot drifts
    const lp = h.lamp.ph;
    const lx = S.x - S.w * 0.15 + Math.sin(TAU * 0.11 * t + lp[3]) * S.w * 0.02;
    const ly = S.y - S.h * 0.15 + Math.sin(TAU * 0.17 * t + lp[0]) * S.h * 0.01;
    ctx.drawImage(h.glow, lx, ly);
    ctx.globalCompositeOperation = "multiply";
    ctx.drawImage(h.skin, S.x, S.y);
    if (h.layers >= 3) { ctx.globalCompositeOperation = "source-over"; cam(0.3); ctx.drawImage(h.far, S.x - S.w * 0.05, S.y); }
    ctx.globalCompositeOperation = "source-over";
    if (h.layers >= 2) {
      cam(0.7);
      ctx.drawImage(h.mid, S.x - S.w * 0.03, S.y);
      ctx.save(); // the tree: its canopy sways about the trunk
      ctx.translate(h.treeAt.x, h.treeAt.y);
      ctx.scale(u, u);
      ctx.fillStyle = L.ink;
      ctx.fill(h.tr.trunk);
      ctx.restore();
      ctx.save();
      ctx.translate(h.treeAt.x, h.treeAt.y - 300 * u);
      ctx.rotate(0.025 * h.sway * Math.sin(TAU * 0.23 * t) + 0.01 * Math.sin(TAU * 0.61 * t));
      ctx.drawImage(h.canopy, -h.canopy.width / 2, -h.canopy.height + 160 * u);
      ctx.restore();
    }
    // the puppets, pressed to the screen (sharp), and their rods running down out of frame (paler: further back)
    cam(1);
    const rods = [];
    for (const c of h.cast) rods.push(...drawPerson(ctx, h, c, t));
    if (h.flight) rods.push(...drawBird(ctx, h, t));
    ctx.strokeStyle = L.ink;
    ctx.globalAlpha = 0.45;
    ctx.lineWidth = H * 0.0035;
    for (const [x, y] of rods) {
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + (x - W / 2) * 0.12, S.y + S.h + 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    cam(0);
    drawTitle(ctx, h, t);
    // the lamp's level over the whole screen
    ctx.fillStyle = "#000";
    ctx.globalAlpha = 1 - bright(h, t);
    ctx.fillRect(S.x, S.y, S.w, S.h);
    ctx.globalAlpha = 1;
    ctx.restore();
    cam(0);
    ctx.drawImage(h.frame, 0, 0);
    drawLine(ctx, h, t);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  };
  window.TEXTS = (t) => {
    const h = helm, out = [];
    const at = lineAt(h, t);
    if (at) out.push({ text: h.lines[at.i] });
    if (h.title && t >= h.titleTo) out.push({ text: h.title });
    return out;
  };

  setup().catch((e) => {
    console.error("Lampshade setup: " + e);
  });
})();
