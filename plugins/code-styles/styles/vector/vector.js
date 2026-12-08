// Vector (helmstudio code-styles pack, Apache-2.0): the user's own SVG animated as vectors (Draw, Assemble, Morph,
// Pop), or the title as vector type when there is none. The starter page: the writer changes timing and moves,
// never the contract. Contract (contracts/README.md, Code shots): DUR, render(t) pure (any t, any order, no clock, no
// state between frames), READY once fonts and pictures load, TEXTS(t), EV.
// Fast by design: setup() parses the SVG once, bakes each part's styles and transform, samples its outline once into
// Float32Arrays; render(t) only sets attributes on cached nodes, and only the ones that changed.
(function () {
  const helm = { ready: false };
  window.helm = helm;
  const NS = "http://www.w3.org/2000/svg";
  const PALETTES = {
    Paper: { ground: "#F3EFE6", ink: "#16161A", accents: ["#E4572E", "#2E86AB", "#F2B134", "#3B8B5A"] },
    Night: { ground: "#0F1115", ink: "#F2EFE8", accents: ["#FF6B4A", "#5CC8FF", "#FFD166", "#7BE495"] },
    Blueprint: { ground: "#163A6B", ink: "#EAF2FF", accents: ["#FFFFFF", "#9CC9FF", "#FFD36E", "#7FE0D4"] },
  };
  const FONT = "VectorType";
  const MAX_PARTS = 240; // animated parts; the smallest past this move in "detail" runs (paint order kept)
  const MAX_POINTS = 96, MIN_POINTS = 24; // outline samples a part (Morph)
  const MAX_GROUPS = 12;
  const SHAPES = new Set(["path", "rect", "circle", "ellipse", "line", "polyline", "polygon"]);
  const LEAVES = new Set([...SHAPES, "text", "image", "use"]);
  const HIDDEN = new Set(["defs", "clipPath", "mask", "symbol", "pattern", "marker", "linearGradient", "radialGradient",
    "filter", "title", "desc", "metadata"]);
  const DROP = new Set(["script", "foreignObject", "iframe", "animate", "animateTransform", "animateMotion",
    "animateColor", "set", "audio", "video", "a"]);
  const STYLE = ["fill", "fill-opacity", "fill-rule", "stroke", "stroke-width", "stroke-opacity", "stroke-linecap",
    "stroke-linejoin", "stroke-miterlimit", "stroke-dasharray", "stroke-dashoffset", "paint-order", "clip-path", "mask",
    "filter", "marker-start", "marker-mid", "marker-end"];
  const REMOTE = /url\(\s*["']?(?!#)|@import/i; // anything that would fetch: only #id references stay
  const TYPE = ["font-family", "font-size", "font-weight", "font-style", "letter-spacing", "text-anchor",
    "dominant-baseline"];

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
  const clamp = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
  const easeOut = (x) => 1 - Math.pow(1 - clamp(x), 3);
  const easeInOut = (x) => ((x = clamp(x)) < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
  const back = (x) => { x = clamp(x); const c = 1.9; return 1 + (c + 1) * Math.pow(x - 1, 3) + c * Math.pow(x - 1, 2); };
  const r2 = (v) => Math.round(v * 100) / 100;
  const el = (name, attrs, parent) => {
    const e = document.createElementNS(NS, name);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  };
  const solid = (c) => c && c !== "none" && !c.startsWith("url");
  const lum = (c) => {
    const m = /rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)/.exec(c || "");
    return m ? 0.2126 * m[1] + 0.7152 * m[2] + 0.0722 * m[3] : 128;
  };

  // only what draws: no scripts, events, links out, remote url()s, embedded pages or SMIL clocks
  function sanitise(root) {
    for (const e of Array.from(root.querySelectorAll("*"))) {
      if (DROP.has(e.localName) || (e.localName === "style" && REMOTE.test(e.textContent))) {
        if (e.localName === "a") e.replaceWith(...e.childNodes); else e.remove();
        continue;
      }
      for (const a of Array.from(e.attributes)) {
        const href = a.localName === "href";
        if (a.name.toLowerCase().startsWith("on") || (href && !/^(#|data:image\/(png|jpeg|webp|gif);)/i.test(a.value)) ||
          (!href && REMOTE.test(a.value))) {
          e.removeAttribute(a.name);
        }
      }
    }
    for (const a of Array.from(root.attributes)) {
      if (a.name.toLowerCase().startsWith("on") || REMOTE.test(a.value)) root.removeAttribute(a.name);
    }
  }

  function apply(m, x, y) {
    return [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f];
  }
  function boxOf(m, b) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of [[b.x, b.y], [b.x + b.width, b.y], [b.x, b.y + b.height], [b.x + b.width, b.y + b.height]]) {
      const p = apply(m, x, y);
      x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]);
    }
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }
  // a box's outline as n points (Morph's target for text, pictures and the detail part)
  function rectPoints(b, n) {
    const pts = new Float32Array(n * 2), per = 2 * (b.w + b.h) || 1;
    for (let i = 0; i < n; i++) {
      let d = (i / n) * per;
      let x, y;
      if (d < b.w) { x = b.x + d; y = b.y; }
      else if ((d -= b.w) < b.h) { x = b.x + b.w; y = b.y + d; }
      else if ((d -= b.h) < b.w) { x = b.x + b.w - d; y = b.y + b.h; }
      else { d -= b.w; x = b.x; y = b.y + b.h - d; }
      pts[2 * i] = x; pts[2 * i + 1] = y;
    }
    return pts;
  }

  // the user's SVG as flat parts: each leaf cloned with its computed styles and its whole transform baked in
  function partsFromSvg(text, defs) {
    const doc = new DOMParser().parseFromString(text, "image/svg+xml");
    const src = doc.documentElement;
    if (!src || src.localName !== "svg" || doc.getElementsByTagName("parsererror").length) return null;
    const user = document.importNode(src, true);
    sanitise(user);
    user.style.cssText += ";position:absolute;left:0;top:0;opacity:0;pointer-events:none"; // its own style kept (inherited)
    document.body.appendChild(user); // laid out once, here only, then removed
    const inv = user.getScreenCTM().inverse();
    // gradients, patterns, clips and symbols the parts point at, kept as they are
    for (const d of user.querySelectorAll("defs, linearGradient, radialGradient, pattern, clipPath, mask, symbol, marker, filter")) {
      if (!d.closest("defs") || d.localName === "defs") {
        const keep = d.localName === "defs" ? Array.from(d.children) : [d];
        for (const k of keep) {
          if (k.localName === "style") continue;
          const c = defs.appendChild(k.cloneNode(true));
          // the <style> is not copied: bake each stop's colour from it now
          const from = k.querySelectorAll("stop"), to = c.querySelectorAll("stop");
          from.forEach((s, i) => {
            const cs = getComputedStyle(s);
            to[i].setAttribute("stop-color", cs.getPropertyValue("stop-color"));
            to[i].setAttribute("stop-opacity", cs.getPropertyValue("stop-opacity"));
          });
        }
      }
    }
    // art wholly outside the viewBox (an export's artboard leftovers) is skipped
    const vb = user.viewBox && user.viewBox.baseVal && user.viewBox.baseVal.width > 0 ? user.viewBox.baseVal : null;
    const leaves = [];
    for (const e of user.querySelectorAll("*")) {
      if (!LEAVES.has(e.localName)) continue;
      let hidden = false;
      for (let a = e.parentElement; a && a !== user; a = a.parentElement) if (HIDDEN.has(a.localName)) hidden = true;
      if (hidden) continue;
      const cs = getComputedStyle(e);
      if (cs.display === "none" || cs.visibility === "hidden") continue;
      let b;
      try { b = e.getBBox(); } catch (_) { continue; }
      if (!(b.width > 0 || b.height > 0)) continue;
      if (e.localName === "use") { // a use of something outside defs: copy what it points at
        const id = (e.getAttribute("href") || e.getAttribute("xlink:href") || "").slice(1);
        const target = id && user.querySelector("#" + CSS.escape(id));
        if (target && !defs.querySelector("#" + CSS.escape(id))) defs.appendChild(target.cloneNode(true));
      }
      let op = 1;
      for (let a = e; a && a !== user; a = a.parentElement) op *= parseFloat(getComputedStyle(a).opacity) || 0;
      if (op <= 0) continue;
      const m = inv.multiply(e.getScreenCTM());
      const box = boxOf(m, b);
      if (vb && (box.x > vb.x + vb.width || box.y > vb.y + vb.height || box.x + box.w < vb.x || box.y + box.h < vb.y)) continue;
      const chain = [];
      for (let a = e; a && a !== user; a = a.parentElement) chain.unshift(a);
      leaves.push({ e, cs, m, op, b, box, chain });
    }
    if (!leaves.length) { user.remove(); return []; }
    // groups: the shallowest level of the user's own <g>s that splits the parts in two or more
    let depth = 0;
    for (let d = 0; d < 4; d++) {
      if (new Set(leaves.map((l) => l.chain[Math.min(d, l.chain.length - 1)])).size > 1) { depth = d; break; }
    }
    const keys = new Map();
    for (const l of leaves) {
      const k = l.chain[Math.min(depth, l.chain.length - 1)];
      if (!keys.has(k)) keys.set(k, keys.size);
      l.group = keys.get(k);
    }
    const G = keys.size;
    for (const l of leaves) l.group = Math.floor((l.group * Math.min(G, MAX_GROUPS)) / G);
    // the biggest parts animate one by one; the rest, past the cap, move in detail parts: one a run of consecutive
    // leaves, each in its place, so the paint order stays the SVG's
    const byArea = leaves.map((l, i) => i).sort((a, b) => leaves[b].box.w * leaves[b].box.h - leaves[a].box.w * leaves[a].box.h);
    const own = new Set(byArea.slice(0, leaves.length > MAX_PARTS ? MAX_PARTS - 1 : MAX_PARTS));
    const parts = [];
    let detail = null;
    leaves.forEach((l, i) => {
      const c = l.e.cloneNode(l.e.localName === "text");
      for (const a of ["class", "style", "id"]) c.removeAttribute(a);
      for (const k of STYLE) c.setAttribute(k, l.cs.getPropertyValue(k));
      const blend = l.cs.getPropertyValue("mix-blend-mode");
      if (blend && blend !== "normal") c.style.mixBlendMode = blend;
      if (l.e.localName === "text") for (const k of TYPE) c.setAttribute(k, l.cs.getPropertyValue(k));
      c.setAttribute("opacity", r2(l.op));
      const m = l.m;
      c.setAttribute("transform", `matrix(${m.a} ${m.b} ${m.c} ${m.d} ${m.e} ${m.f})`);
      const p = { node: c, box: l.box, group: l.group, shape: SHAPES.has(l.e.localName), op: l.op,
        fill: l.cs.getPropertyValue("fill"), stroke: l.cs.getPropertyValue("stroke"),
        scale: Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) || 1, text: l.e.localName === "text" ? l.e.textContent.trim() : "" };
      if (own.has(i)) {
        if (p.shape) { // the outline once, as points in the root's space
          const len = l.e.getTotalLength();
          const n = Math.max(MIN_POINTS, Math.min(MAX_POINTS, Math.round((len * p.scale) / 12)));
          p.pts = new Float32Array(n * 2);
          for (let k = 0; k < n; k++) {
            const q = l.e.getPointAtLength((k / n) * len);
            const r = apply(m, q.x, q.y);
            p.pts[2 * k] = r[0]; p.pts[2 * k + 1] = r[1];
          }
        }
        parts.push(p);
        detail = null;
      } else {
        if (!detail) {
          detail = { nodes: [], box: null, group: MAX_GROUPS, shape: false, op: 1, fill: "none", stroke: "none", text: "" };
          parts.push(detail);
        }
        detail.nodes.push(c);
        const b = l.box, d = detail.box;
        detail.box = d ? { x: Math.min(d.x, b.x), y: Math.min(d.y, b.y),
          w: Math.max(d.x + d.w, b.x + b.w) - Math.min(d.x, b.x), h: Math.max(d.y + d.h, b.y + b.h) - Math.min(d.y, b.y) } : b;
      }
    });
    user.remove();
    return parts;
  }

  // a picture that is not an SVG: one part, shown as itself, never redrawn
  async function partFromPicture(path) {
    const img = new Image();
    img.src = path;
    await img.decode();
    const w = img.naturalWidth || 1, h = img.naturalHeight || 1;
    const node = el("image", { href: path, x: 0, y: 0, width: w, height: h });
    return [{ node, box: { x: 0, y: 0, w, h }, group: 0, shape: false, op: 1, fill: "none", stroke: "none", text: "" }];
  }

  // the title as vector type: one part a letter, one group a word
  function partsFromTitle(title, svg, pal, colour) {
    const words = title.split(/\s+/).filter(Boolean);
    let lines = [words];
    if (title.length > 18 && words.length > 1) { // two lines, split nearest the middle
      let best = 1, gap = Infinity;
      for (let i = 1; i < words.length; i++) {
        const d = Math.abs(words.slice(0, i).join(" ").length - words.slice(i).join(" ").length);
        if (d < gap) { gap = d; best = i; }
      }
      lines = [words.slice(0, best), words.slice(best)];
    }
    const size = 200, parts = [];
    let wi = 0;
    lines.forEach((line, li) => {
      const s = line.join(" ");
      const probe = el("text", { x: 0, y: li * size * 1.1, "font-family": FONT, "font-size": size, "font-weight": 800,
        "letter-spacing": -0.01 * size }, svg);
      probe.textContent = s;
      const width = probe.getComputedTextLength();
      let ci = 0;
      line.forEach((word, k) => {
        if (k) ci++; // the space
        for (const ch of word) {
          const ex = probe.getExtentOfChar(ci);
          const fill = colour === "Palette" ? pal.accents[wi % pal.accents.length] : pal.ink;
          const node = el("text", { x: r2(ex.x - width / 2), y: li * size * 1.1, "font-family": FONT, "font-size": size,
            "font-weight": 800, fill, stroke: "none" });
          node.textContent = ch;
          parts.push({ node, box: { x: ex.x - width / 2, y: ex.y, w: ex.width, h: ex.height }, group: wi, shape: false,
            op: 1, fill, stroke: "none", text: ch, glyph: true });
          ci++;
        }
        wi++;
      });
      probe.remove();
    });
    const G = wi;
    for (const p of parts) p.group = Math.floor((p.group * Math.min(G, MAX_GROUPS)) / Math.max(1, G));
    return parts;
  }

  async function setup() {
    const cfg = await (await fetch("helm.json")).json();
    const o = cfg.options || {};
    const W = cfg.width, H = cfg.height, DUR = cfg.duration_s;
    const svg = document.getElementById("s");
    svg.setAttribute("width", W);
    svg.setAttribute("height", H);
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    const face = new FontFace(FONT, "url(fonts/Inter.woff2)", { weight: "100 900" });
    document.fonts.add(await face.load());
    const pal = PALETTES[o.palette] || PALETTES.Paper;
    const colour = o.colour || "Keep";
    const motion = o.motion || "Draw";
    const beat = 60 / (o.tempo || 112);
    const size = o.size || 0.6;
    const title = String((cfg.texts && cfg.texts.title) || "").trim();
    const r = rng(cfg.seed || 1);
    el("rect", { x: 0, y: 0, width: W, height: H, fill: pal.ground }, svg);
    const defs = el("defs", {}, svg);
    const fit = el("g", {}, svg);
    // the input: the first SVG, else the first picture; no input, the title as type
    const paths = Object.values(cfg.inputs || {}).map(String);
    const svgPath = paths.find((p) => /\.svg$/i.test(p));
    const picPath = paths.find((p) => /\.(png|jpe?g|webp)$/i.test(p));
    let parts = null;
    if (svgPath) {
      try { parts = partsFromSvg(await (await fetch(svgPath)).text(), defs); } catch (e) { parts = null; }
      if (!parts) console.warn("Vector: the SVG input does not parse; drawing the title");
    }
    if (!parts && picPath) {
      try { parts = await partFromPicture(picPath); } catch (e) { console.warn("Vector: the picture does not load; drawing the title"); }
    }
    const typeOnly = !parts;
    if (typeOnly) parts = title ? partsFromTitle(title, svg, pal, colour) : [];

    // colour: Keep, Mono (the palette's ink) or Palette (each colour of the mark to the palette's inks, darkest first)
    if (!typeOnly && colour !== "Keep") {
      const keys = new Set();
      for (const p of parts) for (const n of p.nodes || [p.node]) for (const k of ["fill", "stroke"]) {
        const v = n.getAttribute(k);
        if (v && v !== "none") keys.add(v);
      }
      const inks = [pal.ink].concat(pal.accents);
      const map = new Map([...keys].sort((a, b) => lum(a) - lum(b)).map((k, i) => [k, colour === "Mono" ? pal.ink : inks[i % inks.length]]));
      for (const p of parts) {
        for (const n of p.nodes || [p.node]) for (const k of ["fill", "stroke"]) {
          const v = n.getAttribute(k);
          if (map.has(v)) n.setAttribute(k, map.get(v));
        }
        if (p.node) { p.fill = p.node.getAttribute("fill"); p.stroke = p.node.getAttribute("stroke"); }
      }
    }

    // fit: the mark's box in the frame (Size of the height, 80 % of the width at most), room for the title under it
    let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
    for (const p of parts) {
      bx0 = Math.min(bx0, p.box.x); by0 = Math.min(by0, p.box.y);
      bx1 = Math.max(bx1, p.box.x + p.box.w); by1 = Math.max(by1, p.box.y + p.box.h);
    }
    const withTitle = !typeOnly && !!title;
    const bw = Math.max(1, bx1 - bx0), bh = Math.max(1, by1 - by0);
    const k = parts.length ? Math.min((W * 0.8) / bw, (H * (withTitle ? Math.min(size, 0.62) : size)) / bh) : 1;
    const cy = withTitle ? H * 0.44 : H * 0.5;
    if (parts.length) fit.setAttribute("transform", `matrix(${k} 0 0 ${k} ${W / 2 - k * (bx0 + bw / 2)} ${cy - k * (by0 + bh / 2)})`);
    const linePx = H * 0.005;

    // each part in a wrapper the motions move; the outline (Draw) and the proxy (Morph) beside it
    parts.forEach((p, i) => {
      p.cx = p.box.x + p.box.w / 2;
      p.cy = p.box.y + p.box.h / 2;
      p.wrap = el("g", { opacity: 0 }, fit);
      if (p.nodes) { p.node = el("g", {}, p.wrap); for (const n of p.nodes) p.node.appendChild(n); } else p.wrap.appendChild(p.node);
      p.line = solid(p.stroke) ? p.stroke : solid(p.fill) ? p.fill : pal.ink;
      if (motion === "Draw" && (p.shape || p.glyph)) {
        p.outline = p.node.cloneNode(true);
        p.outline.setAttribute("fill", "none");
        p.outline.setAttribute("stroke", p.line);
        p.outline.setAttribute("stroke-width", r2((p.glyph ? linePx * 0.8 : linePx) / (k * (p.scale || 1))));
        p.outline.setAttribute("stroke-linecap", "round");
        p.outline.setAttribute("stroke-linejoin", "round");
        p.outline.setAttribute("opacity", 1);
        // a shape: pathLength 1 makes the dash one unit long; a glyph: each contour dashes on its own
        p.dash = p.glyph ? 4 * p.box.h : 1;
        if (!p.glyph) p.outline.setAttribute("pathLength", 1);
        p.outline.setAttribute("stroke-dasharray", `${r2(p.dash)} ${r2(p.dash)}`);
        p.wrap.insertBefore(p.outline, p.node);
      }
      if (motion === "Morph" && !p.nodes) {
        if (!p.pts) p.pts = rectPoints(p.box, 32);
        const n = p.pts.length / 2, prim = new Float32Array(n * 2);
        const kind = (p.group * 7 + 3) % 3; // circle, square, diamond: one primitive a group
        const rad = Math.max(2 / k, 0.42 * Math.min(p.box.w, p.box.h));
        for (let j = 0; j < n; j++) {
          const a = Math.atan2(p.pts[2 * j + 1] - p.cy, p.pts[2 * j] - p.cx);
          const c = Math.cos(a), s = Math.sin(a);
          const f = kind === 0 ? 1 : kind === 1 ? 1 / Math.max(Math.abs(c), Math.abs(s)) : 1 / (Math.abs(c) + Math.abs(s));
          prim[2 * j] = p.cx + rad * f * c;
          prim[2 * j + 1] = p.cy + rad * f * s;
        }
        p.prim = prim;
        const filled = solid(p.fill) || (p.fill || "").startsWith("url");
        p.closed = filled || !p.shape;
        p.proxy = el("path", filled || !p.shape
          ? { fill: filled ? p.fill : p.line, stroke: "none", opacity: 0 }
          : { fill: "none", stroke: p.line, "stroke-width": r2(linePx / k), "stroke-linecap": "round", opacity: 0 }, p.wrap);
      }
      p.c = [null, null, null, null, null, null, null]; // the attribute values last set (no write when unchanged)
    });

    // the plan: when each part moves, from the beat grid; the build ends by 70 % of the shot (8 s at most), then holds
    const begin = beat * 0.5;
    const span = Math.max(0.6, Math.min(DUR * 0.7 - begin, 8));
    const G = parts.reduce((m, p) => Math.max(m, p.group + 1), 1);
    const groups = Array.from({ length: G }, () => []);
    for (const p of parts) groups[p.group].push(p);
    const used = groups.filter((g) => g.length);
    const EV = [];
    const snap = (t) => Math.round(t / (beat / 2)) * (beat / 2);
    if (motion === "Draw") {
      const fade = Math.min(beat, span * 0.2);
      const d = Math.max(0.3, Math.min(span * 0.45, 2.5));
      const gap = Math.max(0, span - d - fade);
      parts.forEach((p, i) => {
        p.t0 = begin + (parts.length > 1 ? (gap * i) / (parts.length - 1) : 0);
        p.d = d;
        p.fade = fade;
      });
    } else if (motion === "Pop") {
      const nb = Math.max(1, Math.floor(span / beat));
      used.forEach((g, gi) => {
        // one group a beat, every other beat when there is room
        const step = used.length > 1 ? Math.max(1, Math.min(2, Math.floor((nb - 1) / (used.length - 1)))) : 1;
        const at = begin + beat * Math.min(nb - 1, gi * step);
        g.forEach((p, j) => { p.t0 = at + Math.min(0.03 * j, beat * 0.25); p.d = beat * 0.5; });
        if (!EV.some((e) => e.t === at)) EV.push({ t: at, type: "pop" });
      });
    } else { // Assemble, Morph
      const d = Math.max(0.3, Math.min((motion === "Morph" ? 2 : 1.5) * beat, span * 0.6));
      used.forEach((g, gi) => {
        const at = Math.max(begin, snap(begin + (used.length > 1 ? ((span - d) * gi) / (used.length - 1) : 0)));
        const ang = r() * Math.PI * 2;
        g.forEach((p, j) => {
          p.t0 = at + Math.min(0.05 * j, d * 0.4);
          p.d = d;
          p.dx = (Math.cos(ang) * H * 0.6) / k;
          p.dy = (Math.sin(ang) * H * 0.6) / k;
          p.spin = (r() - 0.5) * 0.5;
        });
        if (!EV.some((e) => e.t === at)) EV.push({ t: at, type: "hit" });
      });
    }
    const end = parts.reduce((m, p) => Math.max(m, p.t0 + p.d + (p.fade || 0)), begin);
    if (parts.length) EV.push({ t: Math.min(end, DUR), type: "land" });

    let titleNode = null;
    if (withTitle) {
      titleNode = el("text", { x: W / 2, y: cy + (k * bh) / 2 + H * 0.11, "text-anchor": "middle", "font-family": FONT,
        "font-size": H * 0.07, "font-weight": 700, "letter-spacing": H * 0.002, fill: pal.ink, opacity: 0 }, svg);
      titleNode.textContent = title;
      const fitW = titleNode.getComputedTextLength();
      if (fitW > W * 0.86) titleNode.setAttribute("font-size", r2((H * 0.07 * W * 0.86) / fitW)); // never off the frame
    }
    const titleAt = Math.min(end, DUR - 1);
    // the reading-time check: the title from when it is half in; the SVG's own text from when its part is in
    const shownAt = typeOnly && parts.length ? parts.map((p) => p.t0 + p.d).sort((a, b) => a - b)[Math.floor(parts.length / 2)] : 0;
    const said = typeOnly ? [] : parts.filter((p) => p.text).map((p) => ({ t: p.t0 + p.d, text: p.text }));

    Object.assign(helm, { cfg, W, H, k, pal, motion, beat, parts, titleNode, titleAt, typeOnly, title, shownAt, said,
      DUR, tc: { c: [null, null] } });
    window.DUR = DUR;
    window.EV = EV.sort((a, b) => a.t - b.t);
    helm.ready = true;
    window.READY = true;
  }

  // one attribute through the part's cache: a write only when the value changed
  function put(p, slot, node, name, v) {
    if (p.c[slot] !== v) {
      p.c[slot] = v;
      node.setAttribute(name, v);
    }
  }
  function moved(p, s, dx, dy, rot) {
    if (s === 1 && dx === 0 && dy === 0 && !rot) return "matrix(1 0 0 1 0 0)";
    const c = Math.cos(rot) * s, n = Math.sin(rot) * s;
    return `matrix(${r2(c)} ${r2(n)} ${r2(-n)} ${r2(c)} ${r2(p.cx - c * p.cx + n * p.cy + dx)} ${r2(p.cy - n * p.cx - c * p.cy + dy)})`;
  }
  function morphD(p, q) {
    const a = p.prim, b = p.pts, n = a.length / 2;
    let d = "M" + r2(a[0] + (b[0] - a[0]) * q) + " " + r2(a[1] + (b[1] - a[1]) * q);
    for (let j = 1; j < n; j++) d += "L" + r2(a[2 * j] + (b[2 * j] - a[2 * j]) * q) + " " + r2(a[2 * j + 1] + (b[2 * j + 1] - a[2 * j + 1]) * q);
    return p.closed ? d + "Z" : d;
  }

  // slots: 0 wrap transform, 1 wrap opacity, 2 part opacity, 3 outline offset, 4 outline opacity, 5 proxy d, 6 proxy opacity
  function part(h, p, t) {
    const x = (t - p.t0) / p.d;
    if (x < 0) return put(p, 1, p.wrap, "opacity", 0);
    put(p, 1, p.wrap, "opacity", 1);
    if (h.motion === "Draw") {
      const fill = clamp((t - p.t0 - p.d * 0.75) / p.fade);
      if (p.outline) {
        put(p, 3, p.outline, "stroke-dashoffset", r2(p.dash * (1 - easeInOut(x))));
        put(p, 4, p.outline, "opacity", r2(1 - fill));
        put(p, 2, p.node, "opacity", r2(p.op * fill));
        put(p, 0, p.wrap, "transform", "matrix(1 0 0 1 0 0)");
      } else { // a picture or the detail part: it settles in as the fills do
        put(p, 2, p.node, "opacity", r2(p.op * easeOut(x)));
        put(p, 0, p.wrap, "transform", moved(p, 0.96 + 0.04 * easeOut(x), 0, 0, 0));
      }
    } else if (h.motion === "Pop") {
      put(p, 2, p.node, "opacity", r2(p.op));
      put(p, 0, p.wrap, "transform", moved(p, r2(back(x)), 0, 0, 0));
    } else if (h.motion === "Assemble") {
      const e = easeOut(x);
      put(p, 2, p.node, "opacity", r2(p.op * clamp(x * 4)));
      put(p, 0, p.wrap, "transform", moved(p, r2(0.4 + 0.6 * back(x)), p.dx * (1 - e), p.dy * (1 - e), p.spin * (1 - e)));
    } else if (!p.proxy) { // Morph, the detail part: it fades and settles
      put(p, 2, p.node, "opacity", r2(p.op * easeOut(x)));
      put(p, 0, p.wrap, "transform", moved(p, 0.9 + 0.1 * easeOut(x), 0, 0, 0));
    } else { // Morph: a primitive grows, turns into the part's outline, then hands over to the part itself
      const grow = easeOut(x / 0.2), q = easeInOut((x - 0.2) / 0.65), hand = clamp((x - 0.85) / 0.15);
      put(p, 0, p.wrap, "transform", moved(p, r2(grow), 0, 0, 0));
      put(p, 6, p.proxy, "opacity", r2(p.op * (1 - hand)));
      if (hand < 1 && p.q !== q) { p.q = q; put(p, 5, p.proxy, "d", morphD(p, q)); } // the string built only when q moves
      put(p, 2, p.node, "opacity", r2(p.op * hand));
    }
  }

  window.render = function (t) {
    const h = helm;
    for (let i = 0; i < h.parts.length; i++) part(h, h.parts[i], t);
    if (h.titleNode) {
      const x = easeOut((t - h.titleAt) / (h.beat * 2));
      put(h.tc, 0, h.titleNode, "opacity", r2(x));
      put(h.tc, 1, h.titleNode, "transform", `translate(0 ${r2((1 - x) * h.H * 0.03)})`);
    }
  };
  window.TEXTS = (t) => {
    const h = helm;
    const out = [];
    if (h.typeOnly) { if (h.parts.length && t >= h.shownAt) out.push({ text: h.title }); }
    else {
      for (const s of h.said) if (t >= s.t) out.push({ text: s.text });
      if (h.titleNode && t >= h.titleAt + h.beat) out.push({ text: h.title });
    }
    return out;
  };

  setup().catch((e) => {
    console.error("Vector setup: " + e);
  });
})();
