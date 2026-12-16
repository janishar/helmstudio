// The keyed (sidechain) compressor's law (plan 85 §3; contracts/README.md "Mixer: stretch, sidechain and record"): a
// port of ffmpeg's af_sidechaincompress.c compressor() and output_gain() (ffmpeg 7.x; the render's
// `[main][key]sidechaincompress=…:attack=3:release=250:knee=8:link=maximum:detection=peak`), so the page's preview
// follows the render. Plain code with nothing outside it: the same function runs in the tests and, as its source
// text, inside the AudioWorklet (`keyed-comp`, below).

export type KeyedParams = {
  /** amplitude (ffmpeg's floor 0.000976563) */
  threshold: number;
  ratio: number;
  /** amplitude */
  makeup: number;
  /** ms */
  attack?: number;
  release?: number;
  /** a ratio around the threshold (ffmpeg's knee) */
  knee?: number;
};

/** One compressor's state at `rate`: `set` its numbers, `run` a block (main and key as channels; key may have none: it
 * keys nothing), the main's gain applied in place; it answers the block's deepest gain reduction (dB, ≤ 0). */
export function makeKeyedComp(rate: number) {
  // ffmpeg: hermite_interpolation()
  function hermite(
    x: number,
    x0: number,
    x1: number,
    p0: number,
    p1: number,
    m0: number,
    m1: number,
  ) {
    const width = x1 - x0;
    const t = (x - x0) / width;
    m0 *= width;
    m1 *= width;
    const t2 = t * t;
    const t3 = t2 * t;
    const ct0 = p0;
    const ct1 = m0;
    const ct2 = -3 * p0 - 2 * m0 + 3 * p1 - m1;
    const ct3 = 2 * p0 + m0 - 2 * p1 + m1;
    return ct3 * t3 + ct2 * t2 + ct1 * t + ct0;
  }
  const s = {
    ratio: 2,
    makeup: 1,
    thres: 0,
    knee: 8,
    kneeStart: 0,
    kneeStop: 0,
    linKneeStart: 0,
    compressedKneeStop: 0,
    attackCoeff: 1,
    releaseCoeff: 1,
    linSlope: 0,
  };
  // ffmpeg: compressor_config_output() (detection peak: the linear knee points, not their squares)
  function set(p: KeyedParams) {
    const threshold = Math.max(p.threshold, 0.000976563);
    const knee = p.knee ?? 8;
    const attack = p.attack ?? 3;
    const release = p.release ?? 250;
    s.ratio = p.ratio;
    s.makeup = p.makeup;
    s.knee = knee;
    s.thres = Math.log(threshold);
    s.linKneeStart = threshold / Math.sqrt(knee);
    const linKneeStop = threshold * Math.sqrt(knee);
    s.kneeStart = Math.log(s.linKneeStart);
    s.kneeStop = Math.log(linKneeStop);
    s.compressedKneeStop = (s.kneeStop - s.thres) / s.ratio + s.thres;
    s.attackCoeff = Math.min(1, 1 / ((attack * rate) / 4000));
    s.releaseCoeff = Math.min(1, 1 / ((release * rate) / 4000));
  }
  // ffmpeg: output_gain() for mode downward, detection peak (the slope not halved)
  function outputGain(linSlope: number) {
    const slope = Math.log(linSlope);
    let gain = (slope - s.thres) / s.ratio + s.thres;
    const delta = 1 / s.ratio;
    if (s.knee > 1 && slope < s.kneeStop)
      gain = hermite(slope, s.kneeStart, s.kneeStop, s.kneeStart, s.compressedKneeStop, 1, delta);
    return Math.exp(gain - slope);
  }
  // ffmpeg: compressor(), link maximum, level_in = level_sc = mix = 1
  function run(main: Float32Array[], key: Float32Array[], n: number): number {
    let least = 1;
    for (let i = 0; i < n; i++) {
      let abs = 0;
      for (let c = 0; c < key.length; c++) abs = Math.max(abs, Math.abs(key[c][i]));
      s.linSlope += (abs - s.linSlope) * (abs > s.linSlope ? s.attackCoeff : s.releaseCoeff);
      let gain = 1;
      if (s.linSlope > 0 && s.linSlope > s.linKneeStart) gain = outputGain(s.linSlope);
      if (gain < least) least = gain;
      const g = gain * s.makeup;
      for (let c = 0; c < main.length; c++) main[c][i] = main[c][i] * g;
    }
    return least < 1 ? 20 * Math.log10(least) : 0;
  }
  return { set, run };
}

/** The AudioWorklet module (a Blob URL's text): processor `keyed-comp`, inputs main and key, one output as wide as the
 * main; its numbers by `port` ({threshold, ratio, makeup}), its gain reduction posted about 30 times a second. */
export const KEYED_COMP_SOURCE = `const makeKeyedComp = ${makeKeyedComp.toString()};
class KeyedComp extends AudioWorkletProcessor {
  constructor() {
    super();
    this.c = makeKeyedComp(sampleRate);
    this.gr = 0;
    this.n = 0;
    this.port.onmessage = (e) => this.c.set(e.data);
  }
  process(inputs, outputs) {
    const main = inputs[0] || [];
    const key = inputs[1] || [];
    const out = outputs[0];
    const n = out[0] ? out[0].length : 128;
    const buf = out.map((o, c) => {
      const src = main[c] || main[0];
      if (src) o.set(src); else o.fill(0);
      return o;
    });
    const r = this.c.run(buf, key, n);
    if (r < this.gr) this.gr = r;
    this.n += n;
    if (this.n >= sampleRate / 30) {
      this.port.postMessage(this.gr);
      this.gr = 0;
      this.n = 0;
    }
    return true;
  }
}
registerProcessor("keyed-comp", KeyedComp);
`;
