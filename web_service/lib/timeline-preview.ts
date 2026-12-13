// The sequence preview (plan 15.2: plays across cuts in the browser without rendering): each clip's own file in a
// <video>, <img> or <audio>, against one clock. What shows and plays at a frame is frameAt's (lib/timeline.ts); this
// only makes a handful of media elements agree with it: the clips under the playhead and those starting within
// LOOKAHEAD_S, parked on their first frame so a cut does not wait for a read. Ported from the old helmstudio's
// preview.js (MIT, same owner); gain goes through Web Audio (a GainNode) so +dB plays louder, as the export does; from
// 1.106 its level follows frameAt's fade each frame (clip fades, crossfades, ducking), as Export's afade and volume do.
import { Grid, frameAt, kindOf, type Fit, type Norm, type Takes } from "@/lib/timeline";

/** How far ahead (seconds) a clip is loaded and parked. */
const LOOKAHEAD_S = 2;
/** How far a playing element may drift (seconds) before it is put back. */
const DRIFT_S = 0.12;

type Media = HTMLVideoElement | HTMLImageElement | HTMLAudioElement;
type Want = {
  t: number | null;
  opacity: number;
  z: number;
  gain: number;
  rate?: number;
  fit?: Fit;
  wipe?: number;
  lit?: number;
};
type Entry = { el: Media; kind: "video" | "image" | "audio"; gain?: GainNode; take: string };

export type PreviewState = { playing: boolean; unplayable: string[] };

export class Preview {
  private doc: Norm | null = null;
  private takes: Takes = {};
  private urls: Record<string, string | undefined> = {};
  private g = new Grid({ fps: 24, sample_rate: 48000 });
  private els = new Map<string, Entry>();
  private unplayable = new Set<string>();
  private raf = 0;
  private clock = { base: 0, at: 0 };
  private ctx: AudioContext | null = null;
  frame = 0;
  playing = false;
  /** the shuttle's speed (J / K / L, plan 23 §27.3): 1, 2, 4, 8 forward, negative backward */
  rate = 1;
  /** API 1.112: how a picture take fills the stage (CSS object-fit), from 1.113 with the clip's own fit; absent:
   * contain, the whole picture */
  fitOf: ((take: string, own?: Fit) => "cover" | "contain") | null = null;
  /** API 1.168 (Slow-mo): a slowed clip's ready fill version by clip id and the source second it starts at (the
   * Timeline's: the clip's in; Magic's: 0, a whole take): its picture plays from it at 1×, its sound from the take at
   * the clip's rate (as Export reads them) */
  fills: Record<string, { take: string; from: number }> = {};

  constructor(
    private stage: HTMLElement,
    private onFrame: (f: number) => void,
    private onState: (s: PreviewState) => void,
  ) {}

  /** A new document (every edit): elements of clips it no longer has go. `urls`: take id → its signed link. */
  setDoc(doc: Norm, takes: Takes, urls: Record<string, string | undefined>) {
    this.doc = doc;
    this.takes = takes;
    this.urls = urls;
    this.g = new Grid(doc.target);
    const keep = new Set(doc.tracks.flatMap((t) => t.clips.map((c) => keyOf(c))));
    // a fill clip's elements are its key + ":fill:<version>" / ":snd": kept too, else every setDoc (each board read,
    // each re-render while playing) dropped and remade them: the player went black and jumped (owner 2026-12-13)
    for (const [k, e] of this.els)
      if (!keep.has(k.replace(/:(fill:[^:]*|snd)$/, ""))) this.drop(k, e);
    if (this.frame > doc.frames) this.frame = doc.frames;
    this.apply(!this.playing);
  }

  seek(f: number) {
    this.frame = Math.max(0, Math.min(Math.round(f), this.doc?.frames ?? 0));
    if (this.playing) this.clock = { base: this.g.s(this.frame), at: performance.now() };
    this.apply(!this.playing);
    this.onFrame(this.frame);
  }

  /** Hover scrub (plan 23 §27.3): shows frame `f` without moving the playhead (null: back to it); silent, not while
   * playing. */
  peek(f: number | null) {
    if (this.playing || !this.doc) return;
    const keep = this.frame;
    this.frame = f === null ? keep : Math.max(0, Math.min(Math.round(f), this.doc.frames));
    this.apply(true);
    this.frame = keep;
  }

  /** Plays at `rate` (default 1×); a playing preview changes speed in place. Forward sets every element's
   * playbackRate; backward is a timed seek each frame, parked (paused, so silent): browsers do not play backward. */
  play(rate = 1) {
    if (!this.doc || !this.doc.frames || !rate) return;
    if (this.playing) {
      this.clock = { base: this.g.s(this.frame), at: performance.now() };
      this.rate = rate;
      if (rate < 0) for (const e of this.els.values()) if ("pause" in e.el) e.el.pause();
      return;
    }
    this.rate = rate;
    if (rate > 0 && this.frame >= this.doc.frames) this.frame = 0;
    if (rate < 0 && this.frame <= 0) return;
    // Web Audio needs a user gesture: play() is one
    if (!this.ctx && typeof AudioContext !== "undefined") this.ctx = new AudioContext();
    void this.ctx?.resume();
    this.playing = true;
    this.clock = { base: this.g.s(this.frame), at: performance.now() };
    const tick = () => {
      if (!this.playing || !this.doc) return;
      const t = this.clock.base + (this.rate * (performance.now() - this.clock.at)) / 1000;
      const f = Math.floor((t * this.g.num) / this.g.den + 1e-9);
      if (f >= this.doc.frames || f < 0) {
        this.frame = f < 0 ? 0 : this.doc.frames;
        this.pause();
        this.onFrame(this.frame);
        return;
      }
      if (f !== this.frame) {
        this.frame = f;
        this.onFrame(f);
      }
      this.apply(this.rate < 0);
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
    this.report();
  }

  pause() {
    this.playing = false;
    cancelAnimationFrame(this.raf);
    for (const e of this.els.values()) if ("pause" in e.el) e.el.pause();
    this.report();
  }

  destroy() {
    this.pause();
    for (const [k, e] of this.els) this.drop(k, e);
    void this.ctx?.close();
  }

  private report() {
    this.onState({ playing: this.playing, unplayable: [...this.unplayable] });
  }

  /** Makes the elements agree with frameAt at the current frame; parked = paused on their frame (seeking). */
  private apply(parked: boolean) {
    const doc = this.doc;
    if (!doc) return;
    const { pictures, sounds } = frameAt(doc, this.frame, this.takes);
    const byId = new Map(doc.tracks.flatMap((t, ti) => t.clips.map((c) => [c.id, { c, ti }])));
    const want = new Map<string, Want>();
    pictures.forEach((p, z) => {
      if (!p.offline)
        want.set(p.clip, {
          t: p.t,
          opacity: p.opacity,
          z,
          gain: 0,
          rate: p.rate,
          fit: p.fit,
          wipe: p.wipe,
          lit: p.lit,
        });
    });
    for (const s of sounds) {
      const gain = 10 ** (s.gain_db / 20) * s.fade;
      const w = want.get(s.clip);
      if (w) w.gain = gain;
      else want.set(s.clip, { t: s.t, opacity: 0, z: 0, gain, rate: s.rate });
    }
    const keys = new Set<string>();
    for (const [id, w] of want) {
      const { c, ti } = byId.get(id)!;
      const fill = ti === 0 && c.speed === "fill" ? this.fills[id] : undefined;
      if (fill) {
        // 1.168: the fill version's frame for source time t is (t − in) ÷ rate, frame for frame
        const r = w.rate ?? 1;
        // keyed by the version too: a newer version gets its own element (the old one goes below)
        const fk = `${keyOf(c)}:fill:${fill.take}`;
        const pic = this.ensureOf(fk, fill.take, "video");
        if (pic) {
          keys.add(fk);
          const t = w.t === null ? null : (w.t - fill.from) / r;
          this.show(pic, { ...w, t, rate: 1, gain: 0 }, parked);
        }
        const snd = this.ensureOf(`${keyOf(c)}:snd`, c.take_id!, "audio");
        if (snd) {
          keys.add(`${keyOf(c)}:snd`);
          this.show(snd, w, parked);
        }
        continue;
      }
      const e = this.ensure(c, ti);
      if (!e) continue;
      keys.add(keyOf(c));
      this.show(e, w, parked);
    }
    // park what starts within the lookahead on each track
    const ahead = this.g.f(LOOKAHEAD_S);
    for (const [, { c, ti }] of byId) {
      const k = keyOf(c);
      const a = this.g.f(c.at!);
      if (keys.has(k) || a <= this.frame || a - this.frame > ahead || c.offline || !c.take_id)
        continue;
      const e = this.ensure(c, ti);
      if (!e) continue;
      keys.add(k);
      this.park(e, c.in ?? 0);
    }
    // ponytail: a fill clip ahead parks its take, not its fill version; park the version too if the cut lags
    for (const [k, e] of this.els) if (!keys.has(k)) this.drop(k, e);
  }

  private show(e: Entry, w: Want, parked: boolean) {
    if (e.kind !== "audio") {
      e.el.style.objectFit = this.fitOf?.(e.take, w.fit) ?? "";
      e.el.style.opacity = String(w.opacity);
      // alpha.12 row 18: a wipe shows the incoming from the right edge leftward, as Send's bake (ffmpeg wipeleft)
      e.el.style.clipPath = w.wipe === undefined ? "" : `inset(0 0 0 ${(1 - w.wipe) * 100}%)`;
      // a fade from or to black darkens the picture (opacity would show the stage's still behind it)
      e.el.style.filter = w.lit === undefined ? "" : `brightness(${w.lit})`;
      e.el.style.zIndex = String(w.z);
      e.el.hidden = w.opacity <= 0;
    }
    if (e.kind === "image" || w.t === null) return;
    const m = e.el as HTMLMediaElement;
    this.setGain(e, w.gain);
    const at = w.t + this.g.s(0.5); // the middle of the frame, never the edge before it
    if (parked) {
      if (!m.paused) m.pause();
      if (Math.abs(m.currentTime - at) > 1e-3) m.currentTime = at;
      return;
    }
    // 1.113: a fill clip plays at its rate with its pitch kept, as Export's setpts and atempo
    const rate = this.rate * (w.rate ?? 1);
    m.preservesPitch = true;
    if (m.playbackRate !== rate) m.playbackRate = rate;
    if (Math.abs(m.currentTime - at) > DRIFT_S * rate) m.currentTime = at;
    if (m.paused) void m.play().catch(() => undefined);
  }

  private park(e: Entry, first: number) {
    if (e.kind !== "audio") e.el.hidden = true;
    if (e.kind === "image") return;
    const m = e.el as HTMLMediaElement;
    if (!m.paused) m.pause();
    const at = first + this.g.s(0.5);
    if (Math.abs(m.currentTime - at) > 1e-3) m.currentTime = at;
  }

  /** The element a clip plays in, made when first needed; null for a take this browser cannot play. */
  private ensure(c: Norm["tracks"][number]["clips"][number], ti: number): Entry | null {
    const kind = ti > 0 ? "audio" : kindOf(c, this.takes) === "image" ? "image" : "video";
    return this.ensureOf(keyOf(c), c.take_id!, kind);
  }

  /** The element `k` plays `take` in as `kind`, made when first needed. */
  private ensureOf(k: string, take: string, kind: Entry["kind"]): Entry | null {
    const have = this.els.get(k);
    if (have) return have;
    const url = this.urls[take];
    if (!url || this.unplayable.has(take)) return null;
    const el = document.createElement(kind === "image" ? "img" : kind);
    // black behind its own letterbox: a picture behind the stage (the Magic player's still) showed round a fitted clip
    el.className = "absolute inset-0 size-full bg-black object-contain";
    if (el instanceof HTMLMediaElement) {
      el.preload = "auto";
      (el as HTMLVideoElement).playsInline = true;
    } else el.alt = "";
    el.hidden = true;
    if (kind !== "audio") this.stage.append(el);
    const e: Entry = { el, kind, take };
    this.els.set(k, e);
    el.addEventListener("error", () => {
      // a dropped element's emptied src errors too (Chrome): only a live one says the take cannot play
      if (this.els.get(k) !== e) return;
      this.unplayable.add(take);
      this.drop(k, e);
      this.report();
    });
    el.src = url;
    return e;
  }

  /** Linear gain: a GainNode once Web Audio is up (so +dB is louder), else the element's volume (at most 1). */
  private setGain(e: Entry, g: number) {
    const m = e.el as HTMLMediaElement;
    // Web Audio plays a media element from another origin as silence (no CORS): the app at 127.0.0.1 with file links
    // signed for localhost silenced every clip (owner 2026-11-29: "the play not playing audio"). Such an element keeps
    // its own volume (at most 1).
    if (this.ctx && !e.gain && sameOrigin(m.currentSrc || m.src)) {
      try {
        e.gain = this.ctx.createGain();
        this.ctx.createMediaElementSource(m).connect(e.gain).connect(this.ctx.destination);
      } catch {
        e.gain = undefined;
      }
    }
    if (e.gain) {
      // 1.106: fades, crossfades and ducking change the gain every frame: a short glide, not a step (no zipper)
      const p = e.gain.gain;
      if (this.playing && this.ctx && Math.abs(p.value - g) > 1e-4)
        p.setTargetAtTime(g, this.ctx.currentTime, 0.012);
      else p.value = g;
      m.volume = 1;
      m.muted = false;
    } else {
      m.muted = g <= 0;
      m.volume = Math.max(0, Math.min(1, g));
    }
  }

  private drop(k: string, e: Entry) {
    if (e.el instanceof HTMLMediaElement) e.el.pause();
    e.gain?.disconnect();
    e.el.removeAttribute("src");
    // load() with no src aborts its download: without it Chrome keeps the request, and a few of them take all six
    // connections to the host, so the next page waited seconds (owner, 2026-12-08: "lagging try create click")
    if (e.el instanceof HTMLMediaElement) e.el.load();
    e.el.remove();
    this.els.delete(k);
  }
}

/** An element belongs to a clip's source window: a trim makes a fresh one parked on the new first frame. */
const keyOf = (c: { id: string; take_id: string | null; in?: number; hold?: number }) =>
  `${c.id}:${c.take_id}:${c.in ?? ""}:${c.hold ?? ""}`;

/** The page's own origin (a relative URL counts): only those play through Web Audio. */
export function sameOrigin(url: string): boolean {
  if (typeof location === "undefined" || !url) return true;
  try {
    return new URL(url, location.href).origin === location.origin;
  } catch {
    return false;
  }
}
