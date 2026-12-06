// Gougework (helmstudio code-styles pack, Apache-2.0): a woodcut / linocut print for a folk tale, a war or a protest:
// gouge hatching, one or two inks on warm paper, a block that lands with a thump. The starter page: it already plays
// a print being pulled and carved while figures walk across it; the writer changes the scene, never the contract.
// Contract (contracts/README.md, Code shots): DUR, render(t) pure (any t, any order, no clock, no state between
// frames), READY once fonts and pictures load, TEXTS(t), EV. Everything is drawn in fractions of the frame and of DUR.
(function () {
  const helm = {};
  window.helm = helm;
  const PAPER = "#EFE7D6", KEY = "#1A1714";
  const SECOND = { Red: "#B5372A", Ochre: "#C98B2B", Blue: "#2E5A86", None: null };
  const TITLE = "GougeTitle", LINE = "GougeLine";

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
  const ease = (x) => 1 - Math.pow(1 - clamp(x), 3);
  function layer(w, h) {
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(w));
    c.height = Math.max(1, Math.round(h));
    return c;
  }

  // a gouge: a cut along a path, thin at both ends and w wide in the middle, its edges a little ragged
  function gouge(ctx, pts, w, r) {
    const n = pts.length, left = [], right = [];
    for (let i = 0; i < n; i++) {
      const [x, y] = pts[i], [ax, ay] = pts[Math.max(0, i - 1)], [bx, by] = pts[Math.min(n - 1, i + 1)];
      const L = Math.hypot(bx - ax, by - ay) || 1, dx = (bx - ax) / L, dy = (by - ay) / L;
      const k = (Math.pow(Math.sin((Math.PI * i) / (n - 1)), 0.6) * w * (0.8 + 0.4 * r())) / 2;
      left.push([x - dy * k, y + dx * k]);
      right.push([x + dy * k, y - dx * k]);
    }
    ctx.beginPath();
    left.forEach(([x, y]) => ctx.lineTo(x, y));
    for (let i = n - 1; i >= 0; i--) ctx.lineTo(right[i][0], right[i][1]);
    ctx.closePath();
    ctx.fill();
  }
  // a run of gouges along y = f(x), from x0 to x1, broken into cuts of random length
  function gougeRow(ctx, f, x0, x1, w, r, W) {
    for (let x = x0 + r() * W * 0.03; x < x1; ) {
      const len = W * (0.06 + r() * 0.22), pts = [];
      for (let i = 0; i <= 12; i++) {
        const px = Math.min(x1, x + (len * i) / 12);
        pts.push([px, f(px) + (r() - 0.5) * w * 0.3]);
      }
      gouge(ctx, pts, w, r);
      x += len + W * (0.004 + r() * 0.03);
    }
  }
  const blob = (r, n) => Array.from({ length: n }, () => 0.85 + r() * 0.3); // an uneven round, cut by hand

  async function setup() {
    const cfg = await (await fetch("helm.json")).json();
    const o = cfg.options || {};
    const W = cfg.width, H = cfg.height, DUR = cfg.duration_s;
    const canvas = document.getElementById("c");
    canvas.width = W;
    canvas.height = H;
    for (const [name, file] of [[TITLE, "AlfaSlabOne-Regular.ttf"], [LINE, "Castoro-Italic.ttf"]])
      document.fonts.add(await new FontFace(name, `url(fonts/${file})`).load());
    let photo = null;
    if (cfg.inputs && cfg.inputs.photo) {
      photo = new Image();
      photo.src = cfg.inputs.photo;
      await photo.decode();
    }
    // defaults as plugin.json: helm.json holds only the options picked
    const pick = (k, d) => (o[k] === undefined ? d : o[k]);
    const mood = pick("mood", "Protest");
    const secondName = pick("second", "Red");
    const second = secondName in SECOND ? SECOND[secondName] : SECOND.Red;
    const crowd = Math.round(Math.min(12, Math.max(1, pick("crowd", 7))));
    const prints = Math.round(Math.min(12, Math.max(4, pick("prints", 8))));
    const grain = clamp(pick("grain", 0.5));
    const seed = cfg.seed || 1, r = rng(seed);
    const S = H / 1080; // hairlines scale with the frame
    const HOR = 0.7; // the top of the near ground, a fraction of H
    const T = { press: 0.06 * DUR, carve0: 0.07 * DUR, carve1: 0.34 * DUR, lines0: 0.36 * DUR, lines1: 0.97 * DUR };
    const ink2 = second || KEY;

    // the paper: a soft mottle and fibres
    const paper = layer(W, H), px = paper.getContext("2d");
    px.fillStyle = PAPER;
    px.fillRect(0, 0, W, H);
    const mw = 64, mh = Math.max(2, Math.round((64 * H) / W)), mot = layer(mw, mh), mx = mot.getContext("2d");
    const mimg = mx.createImageData(mw, mh);
    for (let i = 0; i < mimg.data.length; i += 4) {
      const v = 90 + r() * 120;
      mimg.data[i] = v; mimg.data[i + 1] = v * 0.95; mimg.data[i + 2] = v * 0.85; mimg.data[i + 3] = 255;
    }
    mx.putImageData(mimg, 0, 0);
    px.globalAlpha = 0.07;
    px.imageSmoothingEnabled = true;
    px.drawImage(mot, 0, 0, W, H);
    px.lineCap = "round";
    for (let i = 0, n = Math.round((W * H) / 2500); i < n; i++) {
      const x = r() * W, y = r() * H, a = r() * Math.PI, l = (6 + r() * 26) * S;
      px.globalAlpha = 0.04 + r() * 0.08;
      px.strokeStyle = r() < 0.7 ? "#7A6A55" : "#FFFFFF";
      px.lineWidth = (0.5 + r()) * S;
      px.beginPath();
      px.moveTo(x, y);
      px.quadraticCurveTo(x + Math.cos(a) * l * 0.5 + (r() - 0.5) * 4 * S, y + Math.sin(a) * l * 0.5, x + Math.cos(a) * l, y + Math.sin(a) * l);
      px.stroke();
    }
    px.globalAlpha = 1;

    // the block's wood grain: long wavy streaks bent round a few knots, lifted out of every ink
    const grainC = layer(W, H), gx = grainC.getContext("2d");
    gx.strokeStyle = "#fff";
    const knots = [0, 1, 2].map(() => ({ x: r() * W, y: r() * H, s: (14 + r() * 30) * S, rad: (60 + r() * 140) * S }));
    for (let k = 0, n = Math.round(H / (4 * S)); k < n; k++) {
      const y0 = ((k + r()) * H) / n, amp = (1 + r() * 3) * S, f = (0.002 + r() * 0.004) / S, ph = r() * 6.28;
      gx.globalAlpha = 0.12 + 0.45 * r();
      gx.lineWidth = (0.4 + r() * 1.4) * S;
      gx.beginPath();
      for (let x = 0; x <= W + 8 * S; x += 8 * S) {
        let y = y0 + amp * Math.sin(x * f + ph);
        for (const q of knots) {
          const d = y0 - q.y;
          y += Math.sign(d) * q.s * Math.exp(-((x - q.x) ** 2 + d * d) / (q.rad * q.rad));
        }
        gx.lineTo(x, y);
      }
      gx.stroke();
    }
    // ink voids: specks and skips where the roller missed; a new set on every print
    const voids = [];
    for (let k = 0; k < 4; k++) {
      const c = layer(512, 512), vx = c.getContext("2d");
      vx.fillStyle = "#fff";
      for (let i = 0, n = Math.round(30 + 280 * grain); i < n; i++) {
        vx.beginPath();
        vx.ellipse(r() * 512, r() * 512, (0.6 + r() * 2.6) * S, (0.4 + r() * 1.3) * S, (r() - 0.5) * 0.4, 0, Math.PI * 2);
        vx.fill();
      }
      for (let i = 0, n = Math.round(2 + 10 * grain); i < n; i++) vx.fillRect(r() * 512, r() * 512, (10 + r() * 40) * S, (0.6 + r()) * S);
      voids.push(c);
    }

    // the land: a far ridge in the second ink, its contours cut away in rows
    const ridgeP = [0, 1, 2].map(() => r() * 6.28);
    const ridge = (x) => H * (0.53 + 0.035 * Math.sin((x / W) * 5.1 + ridgeP[0]) + 0.018 * Math.sin((x / W) * 11.3 + ridgeP[1])
      + (mood === "War" ? 0.02 : 0) * Math.sin((x / W) * 23 + ridgeP[2]));
    const ground = (x) => H * (HOR + 0.012 * Math.sin((x / W) * 7 + ridgeP[1]));
    const smoke = []; // War: the smoke's rounds, also cut out of the key block's sky
    const sec = layer(W, H), sx = sec.getContext("2d"), landC = layer(W, H); // landC: the land, solid, hides the sun
    sx.fillStyle = ink2;
    if (!photo) {
      sx.beginPath();
      for (let x = 0; x <= W + 8 * S; x += 8 * S) sx.lineTo(x, ridge(x));
      for (let x = W + 8 * S; x >= -8 * S; x -= 8 * S) sx.lineTo(x, ground(x) + H * 0.01);
      sx.fill();
      landC.getContext("2d").drawImage(sec, 0, 0);
      sx.globalCompositeOperation = "destination-out";
      for (let j = 1; j < 10; j++) // contour gouges, wider toward the light ridge top
        gougeRow(sx, (x) => ridge(x) + j * H * 0.016, 0, W, H * 0.008 * (1.3 - j * 0.09), r, W);
      sx.globalCompositeOperation = "source-over";
      if (mood === "War") { // smoke rising off the ridge, in the second ink, its rounds cut through with arcs
        for (let k = 0; k < 3; k++) {
          const bx = W * (0.15 + k * 0.33 + (r() - 0.5) * 0.1);
          for (let i = 0; i < 6; i++) {
            const cx = bx + (r() - 0.5) * W * 0.03 + i * W * 0.012, cy = ridge(bx) - i * H * 0.055, rad = H * (0.03 + i * 0.012);
            sx.fillStyle = ink2;
            sx.beginPath();
            sx.arc(cx, cy, rad, 0, Math.PI * 2);
            sx.fill();
            smoke.push([cx, cy, rad * 1.06]);
            sx.globalCompositeOperation = "destination-out";
            sx.lineWidth = H * 0.004;
            sx.strokeStyle = "#000";
            sx.beginPath();
            sx.arc(cx - rad * 0.15, cy + rad * 0.15, rad * 0.7, Math.PI * 1.05, Math.PI * 1.6);
            sx.stroke();
            sx.globalCompositeOperation = "source-over";
          }
        }
      }
    }

    // the sun (Folk tale, Protest): a disc in the second ink with rings cut into it; it rises over the shot
    let sun = null;
    if (!photo && mood !== "War") {
      const R = H * (mood === "Protest" ? 0.17 : 0.11), c = layer(R * 2.2, R * 2.2), cx = c.getContext("2d"), m = c.width / 2;
      const rim = blob(r, 24);
      cx.fillStyle = ink2;
      cx.beginPath();
      rim.forEach((v, i) => cx.lineTo(m + Math.cos((i / 24) * 6.283) * R * (0.97 + 0.03 * v), m + Math.sin((i / 24) * 6.283) * R * (0.97 + 0.03 * v)));
      cx.fill();
      cx.globalCompositeOperation = "destination-out";
      for (let j = 1; j < 5; j++) {
        const rr = R * (0.25 + j * 0.17), a0 = r() * 6.28;
        for (let a = a0; a < a0 + 6.0; ) {
          const len = 0.6 + r() * 1.2, pts = [];
          for (let i = 0; i <= 10; i++) pts.push([m + Math.cos(a + (len * i) / 10) * rr, m + Math.sin(a + (len * i) / 10) * rr]);
          gouge(cx, pts, R * 0.055, r);
          a += len + 0.15 + r() * 0.3;
        }
      }
      sun = { c, R, x: W * (mood === "Protest" ? 0.5 : 0.8), y0: H * (mood === "Protest" ? 0.6 : 0.42), y1: H * (mood === "Protest" ? 0.47 : 0.32) };
    }

    // the sky on the key block: solid ink, then gouged in rows, the cuts widening toward the horizon;
    // a photo instead becomes a line screen: rows of ink as thick as the picture is dark
    const sp = H * 0.016, top = photo ? ground(W / 2) : H * 0.62;
    const skyBlack = layer(W, H), kb = skyBlack.getContext("2d");
    kb.fillStyle = KEY;
    kb.beginPath();
    kb.moveTo(0, 0);
    kb.lineTo(W, 0);
    for (let x = W; x >= -8 * S; x -= 8 * S) kb.lineTo(Math.max(0, x), photo ? ground(x) + 2 * S : ridge(x) + 2 * S);
    kb.fill();
    const sky = layer(W, H), ky = sky.getContext("2d");
    if (photo) {
      const sw = Math.round(W / (4 * S)), sh = Math.round(top / sp), sm = layer(sw, sh), smx = sm.getContext("2d", { willReadFrequently: true });
      const sc = Math.max(W / photo.naturalWidth, top / photo.naturalHeight);
      smx.filter = "grayscale(1) contrast(1.3)";
      smx.drawImage(photo, (W - photo.naturalWidth * sc) / 2 / (W / sw), (top - photo.naturalHeight * sc) / 2 / (top / sh),
        (photo.naturalWidth * sc) / (W / sw), (photo.naturalHeight * sc) / (top / sh));
      const d = smx.getImageData(0, 0, sw, sh).data;
      ky.fillStyle = KEY;
      for (let j = 0; j < sh; j++) {
        const y = (j + 0.5) * sp, half = [];
        for (let i = 0; i < sw; i++) half.push((1.05 - d[(j * sw + i) * 4] / 255) * sp * 0.55);
        ky.beginPath();
        half.forEach((v, i) => ky.lineTo((i + 0.5) * (W / sw), y - v));
        for (let i = sw - 1; i >= 0; i--) ky.lineTo((i + 0.5) * (W / sw), y + half[i]);
        ky.fill();
      }
    } else {
      ky.drawImage(skyBlack, 0, 0);
      ky.globalCompositeOperation = "destination-out";
      const heavy = mood === "War" ? 0.6 : 1;
      for (let y = sp / 2; y < top; y += sp) {
        const k = y / top;
        gougeRow(ky, (x) => y + Math.sin(x * 0.004 / S + y) * sp * 0.12, -W * 0.02, W * 1.02, sp * heavy * (0.15 + 0.75 * k ** 1.4), r, W);
      }
    }
    for (const c of [sky, skyBlack]) {
      const x = c.getContext("2d");
      x.globalCompositeOperation = "destination-out";
      for (const [cx, cy, rad] of smoke) {
        x.beginPath();
        x.arc(cx, cy, rad, 0, Math.PI * 2);
        x.fill();
      }
    }
    // the carve: each row of the sky is cut in turn, top to bottom, alternate rows from the other side
    const rows = [];
    const nRows = Math.ceil(top / sp), run = (T.carve1 - T.carve0) * 0.35;
    for (let i = 0; i < nRows; i++)
      rows.push({ y: i * sp, at: T.carve0 + ((T.carve1 - T.carve0 - run) * i) / Math.max(1, nRows - 1), back: i % 2 === 1 });

    // the near ground on the key block: ink with short cuts like grass; a calm band at the foot for the lines
    const keyStatic = layer(W, H), kx = keyStatic.getContext("2d");
    kx.fillStyle = KEY;
    kx.beginPath();
    kx.moveTo(0, H);
    for (let x = 0; x <= W; x += 8 * S) kx.lineTo(x, ground(x));
    kx.lineTo(W, H);
    kx.fill();
    kx.globalCompositeOperation = "destination-out";
    for (let y = H * (HOR + 0.03); y < H * 0.86; y += H * 0.022) {
      const k = (y / H - HOR) / (0.86 - HOR);
      for (let x = r() * W * 0.02; x < W; x += W * (0.012 + r() * 0.02) * (1 + k)) {
        const l = H * (0.012 + r() * 0.02) * (1 - k * 0.5), a = -Math.PI / 2 + (r() - 0.5) * 0.9, pts = [];
        for (let i = 0; i <= 6; i++) pts.push([x + Math.cos(a) * l * (i / 6) + Math.sin(i / 2) * S, y + Math.sin(a) * l * (i / 6)]);
        gouge(kx, pts, H * 0.004 * (1.2 - k * 0.6), r);
      }
    }
    kx.globalCompositeOperation = "source-over";

    // trees on the ridge (Folk tale): stacked cuts of ink, each with a cleared rim
    const trees = mood === "Folk tale" && !photo
      ? [0.12, 0.2, 0.86].map((fx) => ({ x: W * (fx + (r() - 0.5) * 0.03), h: H * (0.08 + r() * 0.05) })).map((q) => ({ ...q, y: ridge(q.x) + H * 0.01 }))
      : [];

    // the figures: a crowd (Protest, War) or a walker (Folk tale); over three, two rows, the back row between
    const figs = [];
    const two = crowd > 3, nf = two ? Math.ceil(crowd / 2) : crowd, gF = Math.min(0.11, 0.66 / nf);
    for (let i = 0; i < crowd; i++) {
      const back = two && i >= nf, j = back ? i - nf : i, m = back ? crowd - nf : nf;
      figs.push({
        x: W * (mood === "Folk tale" && crowd === 1 ? 0.3 : 0.5 + (j - (m - 1) / 2) * gF + (r() - 0.5) * gF * 0.15),
        y: H * (back ? 0.8 : 0.87), h: H * (back ? 0.26 : 0.3) * (mood === "Folk tale" ? 1.05 : 1), back,
        head: blob(r, 9), lean: (r() - 0.5) * 0.04, phase: i % 2,
        pose: mood === "War" ? "staff" : mood === "Folk tale" ? "bundle" : r() < 0.55 ? "fist" : "walk",
      });
    }
    figs.sort((a, b) => a.y - b.y); // the back row first
    const title = String((cfg.texts && cfg.texts.title) || "").trim();
    // the title: on a banner carried by two of the crowd (Protest), else on a ribbon cut at the top of the block
    const ctx = canvas.getContext("2d");
    let banner = null, ribbon = null;
    if (title) {
      const fit = (size, max) => {
        ctx.font = `${size}px ${TITLE}`;
        const w = ctx.measureText(title).width;
        return w > max ? (size * max) / w : size;
      };
      const front = figs.filter((f) => !f.back).sort((a, b) => a.x - b.x);
      if (mood === "Protest" && front.length >= 2) {
        const size = fit(H * 0.06, W * 0.56);
        ctx.font = `${size}px ${TITLE}`;
        const bw = Math.min(W * 0.62, Math.max(W * 0.3, ctx.measureText(title).width + H * 0.09));
        // the two outermost front figures hold it at its ends; the rest spread out evenly between
        const back = figs.filter((f) => f.back).sort((a, b) => a.x - b.x), x0 = W / 2 - bw / 2, step = bw / (front.length - 1);
        front.forEach((f, i) => (f.x = x0 + i * step));
        back.forEach((f, i) => (f.x = x0 + (i + 0.5 + (front.length - 1 - back.length) / 2) * step));
        const a = front[0], b = front[front.length - 1];
        a.pose = b.pose = "bearer";
        banner = { x0: a.x, x1: b.x, y0: a.y - a.h * 1.52, y1: a.y - a.h * 1.2, size };
      } else {
        const size = fit(H * 0.07, W * 0.6);
        ctx.font = `${size}px ${TITLE}`;
        const w = ctx.measureText(title).width + H * 0.1;
        ribbon = { x0: W / 2 - w / 2, x1: W / 2 + w / 2, y0: H * 0.05, y1: H * 0.05 + size * 1.55, size };
      }
    }
    // the lines: cut out of the foot of the block one after another, a letter at a time
    const raw = (cfg.texts && cfg.texts.lines) || [];
    const lines = (Array.isArray(raw) ? raw : String(raw).split("\n")).map((s) => String(s).trim()).filter(Boolean);
    const span = (T.lines1 - T.lines0) / Math.max(1, lines.length);
    const lineItems = lines.map((text, i) => ({ text, from: T.lines0 + i * span, len: span }));

    Object.assign(helm, { cfg, W, H, DUR, ctx, seed, S, T, mood, second, ink2, prints, grain, paper, grainC, voids,
      sec, landC, sun, sky, skyBlack, rows, run, sp, keyStatic, trees, figs, banner, ribbon, title, lineItems, photo,
      secL: layer(W, H), keyL: layer(W, H) });
    helm.secX = helm.secL.getContext("2d");
    helm.keyX = helm.keyL.getContext("2d");
    window.DUR = DUR;
    window.EV = [{ t: T.press, type: "press" }, { t: T.carve0, type: "carve" }]
      .concat(lineItems.map((l) => ({ t: l.from, type: "carve" })));
    // two throwaway frames: Chromium settles how it backs each canvas on the first draws, so the frames after match
    window.render(DUR / 2);
    window.render(0);
    window.READY = true;
  }

  // a figure, as polygons and thick lines in units of its height (feet at 0, facing right)
  function figure(f, step) {
    const P = [], L = [], ln = f.lean, wk = (step + f.phase) % 2;
    const stride = wk ? [0.13, -0.1] : [0.04, -0.02];
    for (const fx of stride) {
      P.push([[-0.05, -0.36], [0.05, -0.36], [fx + 0.03, -0.02], [fx - 0.04, -0.02]]); // a leg
      P.push([[fx - 0.045, -0.035], [fx + 0.075, -0.035], [fx + 0.075, 0], [fx - 0.045, 0]]); // its boot
    }
    P.push([[-0.085 + ln, -0.8], [0.09 + ln, -0.8], [0.13, -0.32], [-0.12, -0.32]]); // the coat, wider at the hem
    P.push([[-0.02 + ln, -0.85], [0.04 + ln, -0.85], [0.04 + ln, -0.79], [-0.02 + ln, -0.79]]); // the neck
    const hx = 0.015 + ln * 1.1, hy = -0.91;
    P.push(f.head.map((v, i) => [hx + Math.cos((i / 9) * 6.283) * 0.072 * v, hy + Math.sin((i / 9) * 6.283) * 0.078 * v]));
    const sh = [0.02 + ln, -0.77], swing = wk ? 0.09 : -0.04;
    if (f.pose === "fist") {
      L.push([sh, [0.1 + ln, -1.12], 0.055]);
      P.push([[0.06 + ln, -1.12], [0.14 + ln, -1.12], [0.14 + ln, -1.2], [0.06 + ln, -1.2]]);
      L.push([sh, [swing - 0.02, -0.46], 0.05]);
    } else if (f.pose === "bearer") {
      L.push([sh, [0.07 + ln, -1.05], 0.055]);
      L.push([[0.08, -0.25], [0.08, -1.58], 0.025]); // the pole
    } else if (f.pose === "staff") {
      P.push([[hx - 0.1, hy - 0.01], [hx + 0.1, hy - 0.01], [hx + 0.07, hy - 0.07], [hx - 0.07, hy - 0.07]]); // a helmet
      L.push([sh, [0.12, -0.62], 0.05]);
      L.push([[0.2, -0.45], [-0.15, -1.45], 0.022]); // a staff on the shoulder
    } else if (f.pose === "bundle") {
      L.push([sh, [0.16, -0.78], 0.05]);
      L.push([[0.2, -0.86], [-0.28, -1.05], 0.022]);
      P.push(f.head.map((v, i) => [-0.3 + Math.cos((i / 9) * 6.283) * 0.08 * v, -1.0 + Math.sin((i / 9) * 6.283) * 0.07 * v]));
      L.push([[0.16, -0.78], [0.32, 0], 0.02]); // the walking stick
    } else {
      L.push([sh, [swing + 0.04, -0.46], 0.05]);
    }
    return { P, L };
  }
  function drawFigure(ctx, f, sh, halo, x, y, h) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(h, h);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    const hw = halo ? 0.028 : 0;
    ctx.fillStyle = ctx.strokeStyle = KEY;
    for (const p of sh.P) {
      ctx.beginPath();
      p.forEach(([a, b]) => ctx.lineTo(a, b));
      ctx.closePath();
      ctx.fill();
      if (halo) {
        ctx.lineWidth = hw * 2;
        ctx.stroke();
      }
    }
    for (const [a, b, w] of sh.L) {
      ctx.lineWidth = w + hw * 2;
      ctx.beginPath();
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(b[0], b[1]);
      ctx.stroke();
    }
    if (!halo) { // one cut along the back of the coat catches the light
      ctx.globalCompositeOperation = "destination-out";
      ctx.lineWidth = 0.012;
      ctx.beginPath();
      ctx.moveTo(-0.065 + f.lean, -0.77);
      ctx.lineTo(-0.075, -0.5);
      ctx.stroke();
      ctx.globalCompositeOperation = "source-over";
    }
    ctx.restore();
  }

  function bannerPath(ctx, b, dx) {
    const x0 = b.x0 + dx, x1 = b.x1 + dx, sag = (b.y1 - b.y0) * 0.12;
    ctx.beginPath();
    ctx.moveTo(x0, b.y0);
    ctx.quadraticCurveTo((x0 + x1) / 2, b.y0 + sag, x1, b.y0);
    ctx.lineTo(x1, b.y1);
    ctx.quadraticCurveTo((x0 + x1) / 2, b.y1 + sag * 1.6, x0, b.y1);
    ctx.closePath();
  }

  // grain and voids lift ink out of a layer; the voids change with each print
  function wear(ctx, h, p, salt) {
    ctx.globalCompositeOperation = "destination-out";
    ctx.globalAlpha = 0.2 + 0.6 * h.grain;
    ctx.drawImage(h.grainC, 0, 0);
    ctx.globalAlpha = 1;
    const r = rng(h.seed * 131 + p * 9973 + salt), tile = h.voids[(p + salt) % 4];
    ctx.save();
    ctx.translate(-r() * 512, -r() * 512);
    ctx.fillStyle = ctx.createPattern(tile, "repeat");
    ctx.fillRect(0, 0, h.W + 512, h.H + 512);
    ctx.restore();
    ctx.globalCompositeOperation = "source-over";
  }

  function wrapFit(ctx, text, size, max) {
    ctx.font = `${size}px ${LINE}`;
    const w = ctx.measureText(text).width;
    return w > max ? (size * max) / w : size;
  }

  window.render = function (t) {
    const h = helm;
    const { ctx, W, H, T } = h;
    const p = Math.floor(t * h.prints + 1e-6), tp = p / h.prints, k = tp / h.DUR; // everything moves a print at a time
    const pp = Math.ceil(T.press * h.prints - 1e-6), keyOn = p >= pp;
    const reg = rng(h.seed * 977 + p * 7919);

    // the second ink: land, smoke, the rising sun
    const sx = h.secX;
    sx.setTransform(1, 0, 0, 1, 0, 0);
    sx.clearRect(0, 0, W, H);
    sx.drawImage(h.sec, 0, 0);
    let sunAt = null;
    if (h.sun) {
      const s = h.sun, y = s.y0 + (s.y1 - s.y0) * ease(k * 1.2);
      sunAt = { x: s.x, y, R: s.R };
      sx.clearRect(0, 0, W, H); // the sun first, the land cut out of it, then the land over it
      sx.drawImage(s.c, s.x - s.c.width / 2, y - s.c.height / 2);
      sx.globalCompositeOperation = "destination-out";
      sx.drawImage(h.landC, 0, 0);
      sx.globalCompositeOperation = "source-over";
      sx.drawImage(h.sec, 0, 0);
    }
    wear(sx, h, p, 2);

    // the key block: sky (carved row by row), the sun's clearing, the ground, trees, figures, the title, the lines
    const dx = W * 0.06 * k; // the figures and their banner march right a little over the shot
    if (h.banner) { // the banner is bare paper: no second ink under it
      sx.globalCompositeOperation = "destination-out";
      bannerPath(sx, h.banner, dx);
      sx.fill();
      sx.globalCompositeOperation = "source-over";
    }
    const kx = h.keyX;
    kx.setTransform(1, 0, 0, 1, 0, 0);
    kx.clearRect(0, 0, W, H);
    if (keyOn) {
      if (tp >= T.carve1 || h.photo) kx.drawImage(h.sky, 0, 0);
      else {
        for (const row of h.rows) {
          const c = clamp((tp - row.at) / h.run), cut = W * c, y = row.y, hh = Math.min(h.sp, H - y);
          const [ax, aw, bx, bw] = row.back ? [W - cut, cut, 0, W - cut] : [0, cut, cut, W - cut];
          if (aw >= 1) kx.drawImage(h.sky, ax, y, aw, hh, ax, y, aw, hh);
          if (bw >= 1) kx.drawImage(h.skyBlack, bx, y, bw, hh, bx, y, bw, hh);
        }
      }
      kx.globalCompositeOperation = "destination-out";
      if (sunAt) { // a clearing round the sun; at a protest its rays are cut out to the edges
        kx.beginPath();
        kx.arc(sunAt.x, sunAt.y, sunAt.R * 1.18, 0, Math.PI * 2);
        kx.fill();
        if (h.mood === "Protest") {
          const turn = k * 0.12;
          for (let i = 0; i < 18; i++) {
            const a = Math.PI + (i + 0.5) * (Math.PI / 18) + turn, d = 0.035, r0 = sunAt.R * 1.3, r1 = Math.hypot(W, H);
            kx.beginPath();
            kx.moveTo(sunAt.x + Math.cos(a) * r0, sunAt.y + Math.sin(a) * r0);
            kx.lineTo(sunAt.x + Math.cos(a - d) * r1, sunAt.y + Math.sin(a - d) * r1);
            kx.lineTo(sunAt.x + Math.cos(a + d) * r1, sunAt.y + Math.sin(a + d) * r1);
            kx.fill();
          }
        }
      }
      kx.globalCompositeOperation = "source-over";
      kx.drawImage(h.keyStatic, 0, 0);
      for (const q of h.trees) { // a tree: three stacked cuts, cleared round, on the ridge
        for (const halo of [true, false]) {
          kx.globalCompositeOperation = halo ? "destination-out" : "source-over";
          kx.fillStyle = KEY;
          for (let j = 0; j < 3; j++) {
            const w = q.h * (0.45 - j * 0.1) + (halo ? H * 0.006 : 0), y = q.y - j * q.h * 0.28;
            kx.beginPath();
            kx.moveTo(q.x - w, y + (halo ? H * 0.004 : 0));
            kx.lineTo(q.x + w, y + (halo ? H * 0.004 : 0));
            kx.lineTo(q.x, y - q.h * 0.5 - (halo ? H * 0.008 : 0));
            kx.fill();
          }
          kx.fillRect(q.x - q.h * 0.04, q.y, q.h * 0.08, q.h * 0.2);
        }
        kx.globalCompositeOperation = "source-over";
      }
      for (const f of h.figs) { // each cleared round first, so overlapping figures keep a cut between them
        const sh = figure(f, Math.floor(tp * 2.5)), x = f.x + dx * (f.back ? 0.85 : 1);
        kx.globalCompositeOperation = "destination-out";
        drawFigure(kx, f, sh, true, x, f.y, f.h);
        kx.globalCompositeOperation = "source-over";
        drawFigure(kx, f, sh, false, x, f.y, f.h);
      }
      if (h.banner) { // the banner's cloth: cleared, ruled round, the title cut in ink
        const b = h.banner, x0 = b.x0 + dx, x1 = b.x1 + dx, sag = (b.y1 - b.y0) * 0.12, path = () => bannerPath(kx, b, dx);
        kx.globalCompositeOperation = "destination-out";
        path();
        kx.lineWidth = H * 0.016;
        kx.fill();
        kx.stroke();
        kx.globalCompositeOperation = "source-over";
        kx.strokeStyle = kx.fillStyle = KEY;
        kx.lineWidth = H * 0.006;
        path();
        kx.stroke();
        kx.font = `${b.size}px ${TITLE}`;
        kx.textAlign = "center";
        kx.textBaseline = "middle";
        kx.fillText(h.title, (x0 + x1) / 2, (b.y0 + b.y1) / 2 + sag * 0.8);
      }
      if (h.ribbon) { // a ribbon with folded tails, cleared from the sky, the title in ink
        const b = h.ribbon, m = (b.y1 - b.y0), tail = m * 0.9;
        const body = () => {
          kx.beginPath();
          kx.moveTo(b.x0, b.y0);
          kx.lineTo(b.x1, b.y0);
          kx.lineTo(b.x1, b.y1);
          kx.lineTo(b.x0, b.y1);
          kx.closePath();
        };
        const tails = () => {
          kx.beginPath();
          for (const [e, s] of [[b.x0, -1], [b.x1, 1]]) {
            kx.moveTo(e, b.y0 + m * 0.3);
            kx.lineTo(e + s * tail, b.y0 + m * 0.3);
            kx.lineTo(e + s * tail * 0.7, b.y1 + m * 0.05);
            kx.lineTo(e + s * tail, b.y1 + m * 0.3);
            kx.lineTo(e, b.y1 + m * 0.3);
            kx.closePath();
          }
        };
        kx.globalCompositeOperation = "destination-out";
        kx.lineWidth = H * 0.016;
        tails();
        kx.fill();
        kx.stroke();
        body();
        kx.fill();
        kx.stroke();
        kx.globalCompositeOperation = "source-over";
        kx.strokeStyle = kx.fillStyle = KEY;
        kx.lineWidth = H * 0.005;
        tails();
        kx.stroke();
        body();
        kx.globalCompositeOperation = "destination-out";
        kx.fill();
        kx.globalCompositeOperation = "source-over";
        kx.stroke();
        kx.font = `${b.size}px ${TITLE}`;
        kx.textAlign = "center";
        kx.textBaseline = "middle";
        kx.fillText(h.title, W / 2, (b.y0 + b.y1) / 2 + b.size * 0.04);
      }
      const li = h.lineItems.find((l) => tp >= l.from && tp < l.from + l.len);
      if (li) { // the line, cut a letter at a time out of the calm band at the foot
        const shown = Math.min(li.text.length, Math.floor(li.text.length * clamp((tp - li.from) / (li.len * 0.3))) + 1);
        const size = wrapFit(kx, li.text, H * 0.046, W * 0.86);
        kx.font = `${size}px ${LINE}`;
        kx.textAlign = "left";
        kx.textBaseline = "middle";
        const x0 = W / 2 - kx.measureText(li.text).width / 2;
        kx.globalCompositeOperation = "destination-out";
        kx.fillText(li.text.slice(0, shown), x0, H * 0.935);
        kx.globalCompositeOperation = "source-over";
      }
      wear(kx, h, p, 0);
    }

    // the pull: paper, then each ink multiplied in, the key block a little off register as each print is pulled
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = "source-over";
    ctx.fillStyle = PAPER;
    ctx.fillRect(0, 0, W, H);
    const z = 1 + 0.05 * k, cx = W / 2, cy = H * 0.55;
    const thump = keyOn && p - pp < 2 ? (p === pp ? 1 : -0.5) * H * 0.004 : 0; // the press lands
    ctx.setTransform(z, 0, 0, z, cx - cx * z, cy - cy * z + thump);
    ctx.drawImage(h.paper, 0, 0);
    ctx.globalCompositeOperation = "multiply";
    ctx.drawImage(h.secL, (reg() - 0.5) * H * 0.003, (reg() - 0.5) * H * 0.003);
    if (keyOn) {
      const settle = H * 0.008 * (1 - ease((tp - pp / h.prints) / (3 / h.prints)));
      ctx.drawImage(h.keyL, settle + (reg() - 0.5) * H * 0.002, -settle * 0.5 + (reg() - 0.5) * H * 0.002);
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = "source-over";
  };
  // what is on screen at t: the title once the key block has landed, and the line being cut
  window.TEXTS = (t) => {
    const h = helm, p = Math.floor(t * h.prints + 1e-6), tp = p / h.prints, out = [];
    if (p < Math.ceil(h.T.press * h.prints - 1e-6)) return out;
    if (h.title) out.push({ text: h.title });
    const li = h.lineItems.find((l) => tp >= l.from && tp < l.from + l.len);
    if (li) out.push({ text: li.text });
    return out;
  };

  setup().catch((e) => {
    console.error("Gougework setup: " + e);
  });
})();
