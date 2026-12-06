// Free (helmstudio code-styles pack, Apache-2.0): a blank page for any shot. The starter draws a background (or the
// Under clip's frame at t) and the user's title and lines, one after another; the writer draws the rest from the
// prompt. Contract (contracts/README.md, Code shots): DUR, render(t) pure (any t, any order, no clock, no state between
// frames; it may be async), READY once fonts and pictures load, TEXTS(t), EV. Everything in fractions of the size.
(function () {
  const helm = { ready: false };
  window.helm = helm;
  // the bundled OFL fonts (fonts/OFL.txt): sans, condensed display, serif italic, rounded
  const FONTS = {
    FreeSans: ["fonts/Inter.woff2", "100 900"],
    FreeDisplay: ["fonts/BarlowCondensed-Bold.ttf", "700"],
    FreeSerif: ["fonts/LibreCaslonText-Italic.ttf", "400"],
    FreeRound: ["fonts/Nunito-Bold.ttf", "700"],
  };

  // seeded random numbers (mulberry32): the same seed, the same shot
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

  async function picture(src) {
    const img = new Image();
    img.src = src;
    await img.decode();
    return img;
  }
  async function has(src) {
    try {
      return (await fetch(src)).ok;
    } catch (e) {
      return false;
    }
  }

  // the Under clip's last frame (its frames are inputs/under/<n>.jpg at the shot's fps; a clip shorter than the shot
  // has fewer): found once here, so render(t) holds the last frame past the clip's end
  async function lastFrame(dir, fps, dur) {
    let hi = Math.max(0, Math.ceil(dur * fps) - 1);
    if (await has(`${dir}/${hi}.jpg`)) return hi;
    if (!(await has(`${dir}/0.jpg`))) return -1;
    let lo = 0;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (await has(`${dir}/${mid}.jpg`)) lo = mid;
      else hi = mid;
    }
    return lo;
  }

  async function setup() {
    const cfg = await (await fetch("helm.json")).json();
    const W = cfg.width, H = cfg.height, DUR = cfg.duration_s;
    const canvas = document.getElementById("c");
    canvas.width = W;
    canvas.height = H;
    for (const [name, [url, weight]] of Object.entries(FONTS)) {
      document.fonts.add(await new FontFace(name, `url(${url})`, { weight }).load());
    }
    const inputs = cfg.inputs || {};
    const images = {};
    for (const name of ["image1", "image2", "image3"]) if (inputs[name]) images[name] = await picture(inputs[name]);
    const under = inputs.under || null;
    const underLast = under ? await lastFrame(under, cfg.fps, DUR) : -1;
    const texts = cfg.texts || {};
    const title = String(texts.title || "").trim();
    const lines = [].concat(texts.lines || []).map(String).filter((s) => s.trim());
    // one card a text, the length split evenly between them (a start: the writer groups many lines)
    const items = (title ? [{ text: title, big: true }] : []).concat(lines.map((s) => ({ text: s, big: false })));
    const each = items.length ? DUR / items.length : DUR;
    items.forEach((it, i) => Object.assign(it, { from: i * each, to: (i + 1) * each }));
    const r = rng(cfg.seed || 1);
    Object.assign(helm, { cfg, W, H, DUR, fps: cfg.fps, ctx: canvas.getContext("2d"), images, under, underLast,
      items, hue: Math.floor(r() * 360) });
    window.DUR = DUR;
    window.EV = items.map((it) => ({ t: it.from, type: "hit" }));
    helm.ready = true;
    window.READY = true;
  }

  // a picture drawn to cover the frame (cropped, never stretched)
  function cover(ctx, img, W, H) {
    const k = Math.max(W / img.naturalWidth, H / img.naturalHeight);
    const w = img.naturalWidth * k, h = img.naturalHeight * k;
    ctx.drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
  }

  // one line of type, squeezed to fit 88 % of the width when longer
  function text(ctx, s, x, y, size, weight, color, align) {
    ctx.font = `${weight} ${size}px FreeSans`;
    ctx.fillStyle = color;
    ctx.textAlign = align || "center";
    ctx.textBaseline = "middle";
    ctx.fillText(s, x, y, ctx.canvas.width * 0.88);
  }

  function shown(h, t) {
    return h.items.filter((it) => t >= it.from && (t < it.to || it === h.items[h.items.length - 1]));
  }

  window.render = async function (t) {
    const h = helm;
    const { ctx, W, H } = h;
    if (h.underLast >= 0) {
      const n = Math.min(h.underLast, Math.max(0, Math.floor(t * h.fps + 1e-6)));
      cover(ctx, await picture(`${h.under}/${n}.jpg`), W, H);
    } else {
      const g = ctx.createLinearGradient(0, 0, W, H);
      g.addColorStop(0, `hsl(${h.hue}, 28%, 14%)`);
      g.addColorStop(1, `hsl(${(h.hue + 40) % 360}, 32%, 6%)`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    }
    for (const it of shown(h, t)) {
      // in over 0.4 s, out over 0.4 s (the last holds to the end)
      const fade = Math.min(0.4, (it.to - it.from) / 4);
      const a = clamp01((t - it.from) / fade) * (it === h.items[h.items.length - 1] ? 1 : clamp01((it.to - t) / fade));
      const size = H * (it.big ? 0.09 : 0.055);
      ctx.globalAlpha = a;
      if (h.underLast >= 0) {
        // over a clip: a lower third on a dark band
        ctx.fillStyle = "rgba(0, 0, 0, 0.55)";
        ctx.fillRect(0, H * 0.74, W, H * 0.16);
        text(ctx, it.text, W * 0.06, H * 0.82, size * 0.8, it.big ? 800 : 500, "#ffffff", "left");
      } else {
        text(ctx, it.text, W / 2, H / 2 + (1 - a) * H * 0.02, size, it.big ? 800 : 500, "#f4f1ea");
      }
      ctx.globalAlpha = 1;
    }
  };
  window.TEXTS = (t) => shown(helm, t).map((it) => ({ text: it.text }));

  setup().catch((e) => {
    console.error("Free setup: " + e);
  });
})();
