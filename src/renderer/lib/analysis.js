// Estimativa de BPM, grade de batidas e tom. JavaScript puro, para rodar em um Web Worker e nos testes.
// Pensado para música de andamento constante (eletrônica); a grade pode ser corrigida no app.

export const ANALYSIS_RATE = 22050;

const HOP = 256;
const FRAME = 1024;
const MIN_BPM = 70;
const MAX_BPM = 180;

/** FFT radix-2 no lugar. */
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const xr = re[b] * cr - im[b] * ci;
        const xi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - xr; im[b] = im[a] - xi;
        re[a] += xr; im[a] += xi;
        const next = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = next;
      }
    }
  }
}

function spectra(samples, size, hop, each) {
  const window = Float64Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size));
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  const mag = new Float64Array(size / 2);
  for (let start = 0, frame = 0; start + size <= samples.length; start += hop, frame++) {
    for (let i = 0; i < size; i++) {
      re[i] = samples[start + i] * window[i];
      im[i] = 0;
    }
    fft(re, im);
    for (let k = 0; k < mag.length; k++) mag[k] = Math.hypot(re[k], im[k]);
    each(mag, frame);
  }
}

/** Remove a média local: sobra só o que se destaca, os ataques. */
function highpass(env, radius) {
  const sum = new Float64Array(env.length + 1);
  for (let i = 0; i < env.length; i++) sum[i + 1] = sum[i] + env[i];
  return env.map((v, i) => {
    const a = Math.max(0, i - radius);
    const b = Math.min(env.length, i + radius + 1);
    return Math.max(0, v - (sum[b] - sum[a]) / (b - a));
  });
}

/** Envelopes de ataques: espectro todo e só os graves (bumbo). */
function onsets(samples, rate) {
  const frames = Math.max(0, Math.floor((samples.length - FRAME) / HOP) + 1);
  const full = new Float64Array(frames);
  const low = new Float64Array(frames);
  const lowBins = Math.ceil((160 * FRAME) / rate);
  let prev = new Float64Array(FRAME / 2);
  let now = new Float64Array(FRAME / 2);
  spectra(samples, FRAME, HOP, (mag, f) => {
    for (let k = 1; k < mag.length; k++) {
      now[k] = Math.log1p(10 * mag[k]);
      const rise = now[k] - prev[k];
      if (f && rise > 0) {
        full[f] += rise;
        if (k <= lowBins) low[f] += rise;
      }
    }
    [prev, now] = [now, prev];
  });
  const radius = Math.round((0.25 * rate) / HOP);
  return { full: highpass(full, radius), low: highpass(low, radius), fps: rate / HOP };
}

/** Quanto o envelope "pulsa" na frequência dada (Hz), incluindo harmônicos. */
function pulse(env, fps, hz) {
  let total = 0;
  for (const [harmonic, weight] of [[1, 1], [2, 0.6], [4, 0.3]]) {
    const step = (2 * Math.PI * hz * harmonic) / fps;
    const cos = Math.cos(step);
    const sin = Math.sin(step);
    let cr = 1;
    let ci = 0;
    let re = 0;
    let im = 0;
    for (let i = 0; i < env.length; i++) {
      re += env[i] * cr;
      im += env[i] * ci;
      const next = cr * cos - ci * sin;
      ci = cr * sin + ci * cos;
      cr = next;
    }
    total += weight * Math.hypot(re, im);
  }
  return total;
}

function tempo(env, fps) {
  const minLag = Math.floor((60 * fps) / MAX_BPM);
  const maxLag = Math.ceil((60 * fps) / MIN_BPM);
  const ac = new Float64Array(maxLag * 4 + 2);
  for (let lag = minLag; lag < ac.length && lag < env.length; lag++) {
    let s = 0;
    for (let i = lag; i < env.length; i++) s += env[i] * env[i - lag];
    ac[lag] = s / (env.length - lag);
  }
  const at = (x) => {
    const i = Math.floor(x);
    return i + 1 < ac.length ? ac[i] + (ac[i + 1] - ac[i]) * (x - i) : 0;
  };
  let best = 0;
  let coarse = 120;
  for (let bpm = MIN_BPM; bpm <= MAX_BPM; bpm += 0.25) {
    const lag = (60 * fps) / bpm;
    // Um andamento de verdade também se repete a cada 2 e 4 batidas. A preferência suave
    // por volta de 125 BPM desempata entre o dobro e a metade.
    const score = (at(lag) + at(lag * 2) + at(lag * 4)) * Math.exp(-0.5 * (Math.log2(bpm / 125) / 0.7) ** 2);
    if (score > best) {
      best = score;
      coarse = bpm;
    }
  }
  // Refino usando a música inteira.
  let bpm = coarse;
  for (const [span, step] of [[1.5, 0.05], [0.06, 0.005]]) {
    const center = bpm;
    let top = -1;
    for (let c = center - span; c <= center + span; c += step) {
      const p = pulse(env, fps, c / 60);
      if (p > top) {
        top = p;
        bpm = c;
      }
    }
  }
  return Math.abs(bpm - Math.round(bpm)) < 0.06 ? Math.round(bpm) : Math.round(bpm * 100) / 100;
}

/** Instante da primeira batida do compasso, em segundos. */
function grid({ full, low, fps }, bpm, rate) {
  const period = (60 * fps) / bpm;
  const bins = Math.max(8, Math.round(period * 4));
  const fold = new Float64Array(bins);
  // Cada envelope tem escala própria; normalizados, o bumbo decide e o chimbal não o engole.
  const total = (env) => env.reduce((s, v) => s + v, 0) || 1;
  const fullScale = 1 / total(full);
  const lowScale = total(low) > 1 ? 1 / total(low) : 0;
  const accent = (i) => low[i] * lowScale * 3 + full[i] * fullScale;
  for (let i = 0; i < full.length; i++) {
    const x = (((i % period) / period) * bins) % bins;
    const a = Math.floor(x);
    const v = accent(i);
    fold[a] += v * (1 - (x - a));
    fold[(a + 1) % bins] += v * (x - a);
  }
  let peak = 0;
  for (let i = 1; i < bins; i++) if (fold[i] > fold[peak]) peak = i;
  const l = fold[(peak - 1 + bins) % bins];
  const r = fold[(peak + 1) % bins];
  const shift = l - 2 * fold[peak] + r ? (0.5 * (l - r)) / (l - 2 * fold[peak] + r) : 0;
  const phase = (((peak + shift) / bins) * period + period) % period;

  // O "1" do compasso costuma ser onde a música mais muda: somamos os ataques por posição (1 a 4).
  const strength = [0, 0, 0, 0];
  for (let beat = 0; ; beat++) {
    const i = Math.round(phase + beat * period);
    if (i >= full.length) break;
    let v = 0;
    for (let j = Math.max(0, i - 2); j <= Math.min(full.length - 1, i + 2); j++) v = Math.max(v, accent(j));
    strength[beat % 4] += v;
  }
  const down = strength.indexOf(Math.max(...strength));
  // O fluxo espectral acusa o ataque quando ele entra na janela, antes do centro dela.
  const latency = (FRAME * 0.75) / rate;
  const bar = 240 / bpm;
  return ((((phase + down * period) / fps + latency) % bar) + bar) % bar;
}

const NOTES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
// Perfis de Krumhansl-Kessler.
const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

function correlation(a, b) {
  const mean = (v) => v.reduce((s, x) => s + x, 0) / v.length;
  const ma = mean(a);
  const mb = mean(b);
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < a.length; i++) {
    num += (a[i] - ma) * (b[i] - mb);
    da += (a[i] - ma) ** 2;
    db += (b[i] - mb) ** 2;
  }
  return num / Math.sqrt(da * db || 1);
}

/** Tom no formato do rekordbox ("Am", "F#"), ou "" se não houver notas suficientes. */
function detectKey(samples, rate) {
  const half = new Float32Array(samples.length >> 1);
  for (let i = 0; i < half.length; i++) half[i] = (samples[2 * i] + samples[2 * i + 1]) / 2;
  const sr = rate / 2;
  const size = 8192;
  const chroma = new Float64Array(12);
  const lo = Math.floor((55 * size) / sr);
  const hi = Math.ceil((1760 * size) / sr);
  const frame = new Float64Array(12);
  spectra(half, size, size / 2, (mag) => {
    frame.fill(0);
    for (let k = lo; k <= hi; k++) {
      // Só picos: descarta o ruído de banda larga da percussão.
      if (mag[k] <= mag[k - 1] || mag[k] < mag[k + 1]) continue;
      const shift = (0.5 * (mag[k - 1] - mag[k + 1])) / (mag[k - 1] - 2 * mag[k] + mag[k + 1]);
      const midi = 69 + 12 * Math.log2((((k + shift) * sr) / size) / 440);
      const near = Math.round(midi);
      const weight = Math.cos(Math.PI * (midi - near)) ** 2;
      frame[((near % 12) + 12) % 12] += weight * mag[k];
    }
    const max = Math.max(...frame);
    if (max > 1) for (let i = 0; i < 12; i++) chroma[i] += frame[i] / max;
  });
  if (!chroma.some((v) => v > 0)) return '';
  let best = -2;
  let key = '';
  for (let tonic = 0; tonic < 12; tonic++) {
    const rotated = Array.from({ length: 12 }, (_, i) => chroma[(tonic + i) % 12]);
    for (const [profile, suffix] of [[MAJOR, ''], [MINOR, 'm']]) {
      const c = correlation(rotated, profile);
      if (c > best) {
        best = c;
        key = NOTES[tonic] + suffix;
      }
    }
  }
  return key;
}

/** @returns {{bpm:number, first:number, key:string}} bpm 0 quando não há pulso reconhecível. */
export function analyze(samples, rate = ANALYSIS_RATE) {
  const env = onsets(samples, rate);
  const key = detectKey(samples, rate);
  if (samples.length < rate * 5 || !env.full.some((v) => v > 0)) return { bpm: 0, first: 0, key };
  const bpm = tempo(env.full.map((v, i) => v + env.low[i]), env.fps);
  return { bpm, first: Math.round(grid(env, bpm, rate) * 1000) / 1000, key };
}
