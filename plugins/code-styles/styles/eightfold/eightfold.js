// Eightfold (helmstudio code-styles pack, Apache-2.0): a pixel-art game world. The starter page: it already draws a
// side-scrolling run with the user's title on a level card and their lines typed into a dialog box; the writer
// changes the world, the hero and the moves, never the contract.
// Contract (contracts/README.md, Code shots): DUR, render(t) pure (any t, any order, no clock, no state between
// frames), READY once fonts load, TEXTS(t), EV. Everything is drawn on a small canvas in whole art pixels, from a
// fixed palette, then scaled up nearest-neighbour.
(function () {
  const helm = { ready: false };
  window.helm = helm;
  // roles: sky0 (top) sky1 sky2 (horizon), far hills, mid hills, top (grass, snow), soil, deep, ink (outlines, text
  // shadow), light (text), hero, accent, gem
  const PALETTES = {
    Meadow: { sky0: "#4A78C9", sky1: "#79AEE6", sky2: "#BFE3F2", far: "#8DB7C9", mid: "#4F9A5B", top: "#86C94F",
      soil: "#9A6B43", deep: "#5E3D2B", ink: "#1A1C2C", light: "#F7F3E3", hero: "#E4573D", accent: "#F5C04A",
      gem: "#45D3D8" },
    Dusk: { sky0: "#241C48", sky1: "#5E3A78", sky2: "#D9735A", far: "#6B4470", mid: "#3B2C55", top: "#5E8C52",
      soil: "#6E4B3C", deep: "#3A2730", ink: "#0F0C1A", light: "#FBE6C4", hero: "#F2B84B", accent: "#EF6A4C",
      gem: "#92E6D0" },
    Frost: { sky0: "#6FA6D6", sky1: "#A8D1EC", sky2: "#E3F2FA", far: "#B5C9DC", mid: "#7E9AB5", top: "#F5FAFF",
      soil: "#7C8BA3", deep: "#4B566E", ink: "#1B2333", light: "#FFFFFF", hero: "#D8443B", accent: "#2F7FB0",
      gem: "#F4C247" },
    Pea: { sky0: "#CBD98E", sky1: "#CBD98E", sky2: "#CBD98E", far: "#86A03A", mid: "#435C24", top: "#86A03A",
      soil: "#435C24", deep: "#1F2A14", ink: "#1F2A14", light: "#CBD98E", hero: "#435C24", accent: "#86A03A",
      gem: "#86A03A" },
  };
  const FONT = "EightType"; // Press Start 2P: crisp at 8 and 16 art pixels
  const ROW = 12; // a typed row, in art pixels
  const T = 8; // a tile, in art pixels
  const CPS = 24; // typed characters a second
  const BAYER = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]];

  // the hero: our own round sprout (12 wide), body rows then two leg rows per pose; k ink, h hero, l light, a accent
  const BODY = [
    "......aa....",
    ".....aa.....",
    "...kkkkkk...",
    "..khhhhhhk..",
    ".khhhhhhhhk.",
    ".khlkhhlkhk.",
    ".khlkhhlkhk.",
    ".khhhhhhhhk.",
    ".kahhhhhhak.",
    "..khhhhhhk..",
    "...kkkkkk...",
  ];
  const LEGS = {
    run0: ["..kk....kk..", ".kk......kk."],
    run1: ["...kk..kk...", "...kk..kk..."],
    run2: ["....kkkk....", "....kkkk...."],
    jump: ["..kk....kk..", "..k......k.."],
    idle: ["...kk..kk...", "..kkk..kkk.."],
  };
  const GEM = ["...k...", "..kgk..", ".kglgk.", "kglgggk", ".kgggk.", "..kgk..", "...k..."];
  const TREE = ["...kkk...", "..kttlk..", ".kttttlk.", "ktttttttk", "ktttttttk", ".kttttk..", "..kkskk..",
    "....s....", "....s...."];
  const ROLE = { k: "ink", h: "hero", l: "light", a: "accent", g: "gem", t: "top", s: "soil", d: "deep", m: "mid" };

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
  const hash = (n, seed) => rng((Math.imul(n | 0, 2654435761) ^ seed) >>> 0)();
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const canvasOf = (w, h) => {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    return c;
  };

  function sprite(rows, pal) {
    const c = canvasOf(rows[0].length, rows.length);
    const x = c.getContext("2d");
    rows.forEach((row, y) => [...row].forEach((ch, i) => {
      if (ch === ".") return;
      x.fillStyle = pal[ROLE[ch]];
      x.fillRect(i, y, 1, 1);
    }));
    return c;
  }

  // text as a sprite: drawn once, every pixel either the colour or the ink shadow (down-right) or clear, so no
  // in-between colour leaves the palette; widths[i] is the width of the first i characters
  function textSprite(s, font, size, color, ink) {
    const m = canvasOf(1, 1).getContext("2d");
    m.font = `${size}px ${font}`;
    const w = Math.ceil(m.measureText(s).width) + 2, h = Math.ceil(size * 1.4) + 2;
    const c = canvasOf(w, h);
    const x = c.getContext("2d");
    x.font = m.font;
    x.textBaseline = "top";
    x.fillStyle = "#fff";
    x.fillText(s, 0, Math.round(size * 0.15));
    const img = x.getImageData(0, 0, w, h), d = img.data;
    const on = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) on[i] = d[i * 4 + 3] >= 128 ? 1 : 0;
    const rgb = (hex) => [1, 3, 5].map((k) => parseInt(hex.slice(k, k + 2), 16));
    const fg = rgb(color), sh = rgb(ink);
    for (let y = 0; y < h; y++) for (let i = 0; i < w; i++) {
      const p = y * w + i;
      const shadow = !on[p] && ((i > 0 && on[p - 1]) || (y > 0 && on[p - w]));
      const col = on[p] ? fg : shadow ? sh : null;
      d[p * 4 + 3] = col ? 255 : 0;
      if (col) [d[p * 4], d[p * 4 + 1], d[p * 4 + 2]] = col;
    }
    x.putImageData(img, 0, 0);
    const widths = [...s].map((_, i) => Math.ceil(m.measureText(s.slice(0, i)).width));
    widths.push(w);
    return { c, w, h, n: s.length, widths, text: s };
  }

  function wrap(s, font, size, maxW) {
    const m = canvasOf(1, 1).getContext("2d");
    m.font = `${size}px ${font}`;
    const rows = [];
    let cur = "";
    for (const word of s.split(/\s+/).filter(Boolean)) {
      const next = cur ? cur + " " + word : word;
      if (cur && m.measureText(next).width > maxW) {
        rows.push(cur);
        cur = word;
      } else cur = next;
    }
    if (cur) rows.push(cur);
    return rows;
  }

  async function setup() {
    const cfg = await (await fetch("helm.json")).json();
    const o = cfg.options || {};
    const W = cfg.width, H = cfg.height, DUR = cfg.duration_s, seed = cfg.seed || 1;
    const canvas = document.getElementById("c");
    canvas.width = W;
    canvas.height = H;
    document.fonts.add(await new FontFace(FONT, "url(fonts/PressStart2P-Regular.ttf)").load());
    const pal = PALETTES[o.palette] || PALETTES.Meadow;
    const mode = o.mode === "Title" ? "Title" : "Scroll";
    const step = 8; // sprite poses a second: pixel art moves in poses, the scroll moves every frame
    const speed = clamp(o.speed || 6, 1, 12); // tiles a second
    const dither = o.dither !== false;
    // one art pixel is `pixel` screen pixels at 1080 (scaled to the frame's short side)
    const scale = Math.max(1, Math.round((o.pixel || 6) * Math.min(W, H) / 1080));
    const lw = Math.ceil(W / scale), lh = Math.ceil(H / scale);
    const low = canvasOf(lw, lh);
    const lx = low.getContext("2d");
    const groundY = lh - 3 * T;
    const r = rng(seed);

    // the sky: three bands, ordered dither between them (or hard steps), made once
    const sky = canvasOf(lw, lh);
    {
      const sx = sky.getContext("2d");
      const bands = [pal.sky0, pal.sky1, pal.sky2];
      const horizon = groundY - T * 2;
      for (let y = 0; y < lh; y++) {
        const v = clamp((y / horizon) * 2, 0, 1.999);
        const b = Math.floor(v), f = v - b;
        for (let x = 0; x < lw; x++) {
          const up = dither ? f * 16 > BAYER[y & 3][x & 3] + 0.5 : f >= 0.5;
          sx.fillStyle = bands[Math.min(2, b + (up ? 1 : 0))];
          sx.fillRect(x, y, 1, 1);
        }
      }
    }
    // parallax layers, each repeating every P art pixels: hills from whole-period sines, so they tile
    const P = lw * 2;
    const layer = (color, base, amp, trees) => {
      const c = canvasOf(P, lh);
      const x = c.getContext("2d");
      const k = [1 + Math.floor(r() * 2), 3 + Math.floor(r() * 2), 6 + Math.floor(r() * 3)];
      const ph = k.map(() => r() * Math.PI * 2);
      const top = [];
      for (let i = 0; i < P; i++) {
        const v = k.reduce((s, kk, j) => s + Math.sin((i / P) * Math.PI * 2 * kk + ph[j]) / (j + 1), 0);
        top[i] = Math.round(base - amp * v);
        x.fillStyle = color;
        x.fillRect(i, top[i], 1, lh - top[i]);
        if (dither && trees) { // a dithered rim: the hill's edge breaks into the sky a little
          x.fillStyle = pal.far;
          if ((i & 1) === 0) x.fillRect(i, top[i], 1, 1);
        }
      }
      if (trees) {
        const tree = sprite(TREE, pal);
        for (let n = 0; n < Math.floor(P / 26); n++) {
          const i = Math.floor(r() * (P - 10));
          x.drawImage(tree, i, top[i + 4] - tree.height + 2);
        }
      }
      return c;
    };
    const far = layer(pal.far, groundY - T * 4, T * 1.2, false);
    const mid = layer(pal.mid, groundY - T * 1.5, T * 0.9, true);
    const clouds = canvasOf(P, lh);
    {
      const x = clouds.getContext("2d");
      for (let n = 0; n < 6; n++) {
        const cx = Math.floor((n + r() * 0.6) * (P / 6)), cy = Math.floor(lh * (0.12 + r() * 0.28));
        const puffs = 3 + Math.floor(r() * 3);
        for (const [color, dy] of [[pal.sky1, 1], [pal.light, 0]]) {
          for (let p = 0; p < puffs; p++) {
            const rad = 3 + Math.floor(hash(n * 31 + p, seed) * 4);
            const px = cx + p * 6 - puffs * 3, py = cy + dy - (p % 2) * 2;
            x.fillStyle = color;
            for (let yy = -rad; yy <= 0; yy++) { // flat-bottomed pixel puffs
              const half = Math.floor(Math.sqrt(rad * rad - yy * yy));
              x.fillRect(px - half, py + yy, half * 2 + 1, 1);
            }
          }
        }
      }
    }
    // tiles: two grass tops, two soils, an island's three (left, middle, right), drawn pixel by pixel from the palette
    const tile = (kind, v) => {
      const c = canvasOf(T, T);
      const x = c.getContext("2d");
      const tr = rng(seed + v * 97 + kind.length);
      for (let y = 0; y < T; y++) for (let i = 0; i < T; i++) {
        let col = pal.soil;
        if (kind === "isle") { // a floating island: grass on earth, its underside tapering to a point
          const cut = v === 0 ? i : v === 2 ? 7 - i : 99; // the outer end tapers
          if (y > 2 && y - 2 > cut) continue;
          const edge = i % 3 === 1 ? 2 : 1;
          col = y < edge ? pal.top : y === edge ? pal.deep : y === 7 || y - 1 === cut ? pal.deep : tr() < 0.18 ? pal.deep : pal.soil;
          if (y === 0 && i % 4 === 2) col = pal.light;
        } else if (kind === "grass") {
          const edge = 2 + ((i + v) % 3 === 0 ? 1 : 0);
          col = y < edge ? pal.top : y === edge ? pal.deep : tr() < 0.12 ? pal.deep : pal.soil;
          if (y === 0 && (i + v * 3) % 5 === 0) col = pal.light;
        } else if (kind === "soil") col = tr() < 0.14 ? pal.deep : pal.soil;
        x.fillStyle = col;
        x.fillRect(i, y, 1, 1);
      }
      return c;
    };
    const tiles = { grass: [tile("grass", 0), tile("grass", 1)], soil: [tile("soil", 2), tile("soil", 3)],
      isle: [0, 1, 2].map((v) => tile("isle", v)) };
    const hero = Object.fromEntries(Object.entries(LEGS).map(([k, legs]) => [k, sprite(BODY.concat(legs), pal)]));
    const gem = sprite(GEM, pal);

    // the run: every jump, pit and gem is placed in world time here; render(t) only reads it
    const s = (t) => (mode === "Scroll" ? speed : speed / 4) * T * t; // world scroll in art pixels; Title drifts
    const heroX = mode === "Scroll" ? Math.round(lw * 0.28) : Math.round(lw / 2 - 6);
    const J = 0.6, jumpH = Math.round(T * 2.5);
    const jumps = [], pits = new Set(), gems = [], isles = new Map();
    if (mode === "Scroll") {
      const pitW = Math.floor(speed * J - 1.5);
      for (let tj = 1.6 + r() * 0.6, n = 0; tj + J < DUR - 0.3; tj += 1.3 + r() * 1.1, n++) {
        jumps.push(tj);
        const tm = tj + J / 2, wx = heroX + 6 + s(tm);
        gems.push({ x: Math.round(wx - 3), y: groundY - 13 - jumpH + 3, tp: tm });
        if (n % 2 === 0 && pitW >= 1) {
          const c0 = Math.floor(wx / T - pitW / 2);
          for (let c = c0; c < c0 + pitW; c++) pits.add(c);
        }
      }
      // a gem on the ground midway between jumps, picked as the hero runs through it
      for (let i = 0; i + 1 < jumps.length; i++) {
        const tp = (jumps[i] + J + jumps[i + 1]) / 2, wx = heroX + 6 + s(tp);
        if (!pits.has(Math.floor(wx / T))) gems.push({ x: Math.round(wx - 3), y: groundY - 10, tp });
      }
      gems.sort((a, b) => a.tp - b.tp);
    }
    for (let c = 0; c < s(DUR) / T + lw / T + 4; c++) { // floating islands, high above the hero's jumps
      if (!isles.has(c) && hash(c, seed + 7) < 0.06) for (let k = 0; k < 3; k++) isles.set(c + k, k);
    }

    // texts: the title at 16 art px (8 when long) and the lines at 8, wrapped and drawn once
    const title = String((cfg.texts && cfg.texts.title) || "").trim();
    const lines = [].concat((cfg.texts && cfg.texts.lines) || []).map(String).map((x) => x.trim()).filter(Boolean);
    let tsize = 16;
    let trows = wrap(title, FONT, tsize, lw - 28);
    if (trows.length > 2) trows = wrap(title, FONT, (tsize = 8), lw - 20);
    const titleRows = trows.map((x) => textSprite(x, FONT, tsize, pal.accent, pal.ink));
    const textSize = 8, boxW = lw - 12;
    const lineSprites = lines.map((x) => wrap(x, FONT, textSize, mode === "Scroll" ? boxW - 14 : lw - 20)
      .map((row) => textSprite(row, FONT, textSize, pal.light, pal.ink)));
    const digits = [..."0123456789x"].map((d) => textSprite(d, FONT, 8, pal.light, pal.ink));

    // the reel: the title card, then each line in its own slot; times from reading time, fitted to the length
    const card = mode === "Scroll" && title
      ? { from: 0.15, land: 0.65, to: Math.min(2.8, DUR * 0.35), out: 0.3 }
      : null;
    const linesFrom = mode === "Scroll" ? (card ? card.to + card.out + 0.2 : 0.5) : 1.4;
    const need = lines.map((x) => 0.3 + x.length / CPS + 1.4);
    const room = Math.max(0, DUR - 0.2 - linesFrom);
    const k = need.length ? room / need.reduce((a, b) => a + b, 0) : 1; // slots stretch or shrink to fill the shot
    let at = linesFrom;
    const slots = lineSprites.map((rows, i) => {
      const slot = { from: at, to: at + need[i] * k, rows, text: lines[i] };
      at = slot.to;
      return slot;
    });

    Object.assign(helm, { cfg, W, H, DUR, pal, mode, step, speed, scale, lw, lh, low, lx, ctx: canvas.getContext("2d", { willReadFrequently: true }), // a CPU canvas: the nearest-neighbour blow-up and the frame grab are cheaper there
      groundY, sky, far, mid, clouds, P, tiles, hero, gem, s, heroX, J, jumpH, jumps, pits, gems, isles, seed,
      title, titleRows, tsize, card, slots, digits, boxW, scan: !!o.scanlines });
    if (helm.scan) {
      const sc = canvasOf(1, scale);
      const x = sc.getContext("2d");
      x.fillStyle = "rgba(0,0,0,0.28)";
      x.fillRect(0, scale - Math.max(1, Math.round(scale / 3)), 1, Math.max(1, Math.round(scale / 3)));
      helm.scanTile = sc;
    }
    window.DUR = DUR;
    window.EV = [].concat(
      card ? [{ t: card.land, type: "title" }] : mode === "Title" && title ? [{ t: 0.65, type: "title" }] : [],
      jumps.map((t) => ({ t, type: "jump" })),
      gems.map((g) => ({ t: g.tp, type: "pickup" })),
      slots.map((x) => ({ t: x.from, type: "text" })),
    ).sort((a, b) => a.t - b.t);
    helm.ready = true;
    window.READY = true;
  }

  const posed = (h, t) => Math.floor(t * h.step) / h.step; // time snapped to the sprite's pose rate

  function world(h, t) {
    const { lx, lw, lh, P, groundY, tiles } = h;
    const sc = h.s(t);
    lx.drawImage(h.sky, 0, 0);
    for (const [img, f] of [[h.clouds, 0.1], [h.far, 0.25], [h.mid, 0.5]]) {
      const ox = Math.round(sc * f + (img === h.clouds ? t * 2 : 0)) % P;
      lx.drawImage(img, -ox, 0);
      if (P - ox < lw) lx.drawImage(img, P - ox, 0);
    }
    const shift = Math.round(sc);
    const c0 = Math.floor(shift / T), off = shift - c0 * T;
    for (let i = 0; i <= Math.ceil(lw / T); i++) {
      const c = c0 + i, x = i * T - off, v = hash(c, h.seed) < 0.5 ? 0 : 1;
      if (h.isles.has(c)) lx.drawImage(tiles.isle[h.isles.get(c)], x, groundY - T * 6);
      if (h.pits.has(c)) { // a pit: dark below the grass line
        lx.fillStyle = h.pal.ink;
        lx.fillRect(x, groundY + 2, T, lh - groundY - 2);
        continue;
      }
      lx.drawImage(tiles.grass[v], x, groundY);
      for (let y = groundY + T; y < lh; y += T) lx.drawImage(tiles.soil[(v + y / T) & 1], x, y);
    }
    // gems: bob a pixel on the pose beat; a picked gem leaves a four-point sparkle for 0.3 s
    for (const g of h.gems) {
      const x = g.x - shift;
      if (x < -10 || x > lw + 10) continue;
      if (t < g.tp) lx.drawImage(h.gem, x, g.y + (Math.floor(t * 4) % 2));
      else if (t < g.tp + 0.3) {
        const d = 2 + Math.floor(((t - g.tp) / 0.3) * 4), cx = x + 3, cy = g.y + 3;
        lx.fillStyle = h.pal.light;
        for (const [dx, dy] of [[d, 0], [-d, 0], [0, d], [0, -d]]) lx.fillRect(cx + dx, cy + dy, 1, 1);
        lx.fillStyle = h.pal.gem;
        lx.fillRect(cx, cy, 1, 1);
      }
    }
  }

  function heroAt(h, t) {
    const { lx, groundY } = h;
    if (h.mode === "Title") { // idle: a one-pixel breath on the pose beat
      lx.drawImage(h.hero.idle, h.heroX, groundY - 13 - (Math.floor(t * 2) % 2));
      return;
    }
    const tj = h.jumps.find((j) => t >= j && t < j + h.J);
    if (tj !== undefined) {
      const u = (t - tj) / h.J;
      lx.drawImage(h.hero.jump, h.heroX, groundY - 13 - Math.round(4 * h.jumpH * u * (1 - u)));
      return;
    }
    const f = Math.floor(posed(h, t) * h.step) % 4;
    const pose = ["run0", "run1", "run2", "run1"][f];
    lx.drawImage(h.hero[pose], h.heroX, groundY - 13 - (f % 2));
  }

  function panel(h, x, y, w, ht) { // ink box, light rule, ink inside
    const { lx, pal } = h;
    lx.fillStyle = pal.ink;
    lx.fillRect(x, y, w, ht);
    lx.fillStyle = pal.light;
    lx.fillRect(x + 1, y + 1, w - 2, ht - 2);
    lx.fillStyle = pal.ink;
    lx.fillRect(x + 2, y + 2, w - 4, ht - 4);
  }

  function titleRows(h, cx, y) {
    h.titleRows.forEach((row, i) => h.lx.drawImage(row.c, Math.round(cx - row.w / 2), y + i * (h.tsize + 4)));
  }

  function levelCard(h, t) {
    const c = h.card;
    if (!c || t < c.from || t >= c.to + c.out) return;
    const { lw, lh } = h;
    const rowsH = h.titleRows.length * (h.tsize + 4) - 4;
    const w = Math.min(lw - 12, Math.max(...h.titleRows.map((r) => r.w)) + 20), ht = rowsH + 16;
    const y0 = Math.round(lh * 0.4 - ht / 2);
    let y = y0;
    if (t < c.land) { // drops in, posed at 8 a second: fall, bounce, settle
      const u = (posed(h, t - c.from) + 1 / h.step) / (c.land - c.from);
      y = u < 0.7 ? Math.round(-ht + (y0 + ht) * (u / 0.7) ** 2) : Math.round(y0 - 6 * Math.sin(((u - 0.7) / 0.3) * Math.PI));
    } else if (t >= c.to) y = Math.round(y0 - (y0 + ht) * ((t - c.to) / c.out) ** 2);
    const x = Math.round((lw - w) / 2);
    panel(h, x, y, w, ht);
    titleRows(h, lw / 2, y + 8);
  }

  function lineAt(h, t) {
    return h.slots.find((x) => t >= x.from && t < x.to);
  }

  // a line typed in at CPS; rows clip at the typed count
  function typed(h, slot, t, x, y, center) {
    const n = Math.floor((t - slot.from - 0.12) * CPS);
    let left = Math.max(0, n);
    slot.rows.forEach((row, i) => {
      const k = Math.min(row.n, left);
      left -= row.n + 1;
      if (k <= 0) return;
      const w = k >= row.n ? row.w : row.widths[k] + 1;
      const rx = center ? Math.round(x - row.w / 2) : x;
      h.lx.drawImage(row.c, 0, 0, w, row.h, rx, y + i * ROW, w, row.h);
    });
    return n >= slot.text.length;
  }

  function dialog(h, t) {
    const slot = lineAt(h, t);
    if (!slot) return;
    const { lx, pal, boxW } = h;
    const full = slot.rows.length * ROW + 8;
    const open = clamp(Math.floor(((t - slot.from) / 0.12) * 3 + 1) / 3, 0, 1); // opens in three poses
    const ht = Math.max(4, Math.round(full * open)), x = 6, y = 16;
    panel(h, x, y, boxW, ht);
    if (open < 1) return;
    const done = typed(h, slot, t, x + 7, y + 4, false);
    if (done && Math.floor(t * 2) % 2 === 0) { // a small down-pointer blinks when the line is all in
      lx.fillStyle = pal.light;
      const ax = x + boxW - 10, ay = y + full - 7;
      lx.fillRect(ax, ay, 5, 1);
      lx.fillRect(ax + 1, ay + 1, 3, 1);
      lx.fillRect(ax + 2, ay + 2, 1, 1);
    }
  }

  function hud(h, t) {
    if (!h.gems.length) return;
    const n = String(h.gems.filter((g) => g.tp <= t).length).padStart(2, "0");
    h.lx.drawImage(h.gem, 6, 4);
    let x = 15;
    for (const ch of "x" + n) {
      const d = h.digits[ch === "x" ? 10 : +ch];
      h.lx.drawImage(d.c, x, 3);
      x += 8;
    }
  }

  function titleScreen(h, t) {
    const { lw, lh } = h;
    if (h.titleRows.length) {
      const u = clamp((posed(h, t) - 0.15) / 0.5, 0, 1); // drops into place, posed
      const y0 = Math.round(lh * 0.22), rowsH = h.titleRows.length * (h.tsize + 4);
      const y = u < 1 ? Math.round(-rowsH + (y0 + rowsH) * u * u) : y0;
      titleRows(h, lw / 2, y);
    }
    const slot = lineAt(h, t);
    if (slot) typed(h, slot, t, lw / 2, Math.round(lh * 0.5), true);
  }

  window.render = function (t) {
    const h = helm;
    const { lx, ctx, W, H, lw, lh, scale } = h;
    lx.imageSmoothingEnabled = false;
    world(h, t);
    heroAt(h, t);
    if (h.mode === "Scroll") {
      hud(h, t);
      levelCard(h, t);
      dialog(h, t);
    } else titleScreen(h, t);
    // up to the frame: whole screen pixels per art pixel, nearest-neighbour, centred
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, W, H);
    ctx.drawImage(h.low, Math.floor((W - lw * scale) / 2), Math.floor((H - lh * scale) / 2), lw * scale, lh * scale);
    if (h.scan) {
      ctx.fillStyle = ctx.createPattern(h.scanTile, "repeat");
      ctx.fillRect(0, 0, W, H);
    }
  };
  window.TEXTS = (t) => {
    const h = helm, out = [];
    const c = h.card;
    if (c && t >= c.from && t < c.to + c.out) out.push(h.title);
    if (h.mode === "Title" && h.title && t >= 0.15) out.push(h.title);
    const slot = lineAt(h, t);
    if (slot) out.push(slot.text);
    return out.map((s) => ({ text: s }));
  };

  setup().catch((e) => {
    console.error("Eightfold setup: " + e);
  });
})();
