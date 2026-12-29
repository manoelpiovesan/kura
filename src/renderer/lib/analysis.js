// Estimativa de BPM e grade de batidas (o tom fica em key.js). JavaScript puro, para rodar em um Web Worker e nos testes.
// Pensado para música de andamento constante (eletrônica); a grade pode ser corrigida no app.

export const ANALYSIS_RATE = 22050;

const HOP = 256;
const FRAME = 1024;
const MIN_BPM = 70;
const MAX_BPM = 180;
// Limites (Hz) das bandas usadas para achar a grade: bumbo, baixo, médios e chimbal.
const EDGES = [110, 200, 400, 1000, 3000, 6000];
const BANDS = EDGES.length + 1;
const BINS = 64; // divisões de uma batida

/** FFT radix-2 no lugar, com os senos e cossenos já calculados para o tamanho dado. */
export function createFft(n) {
  const cos = Float64Array.from({ length: n / 2 }, (_, k) => Math.cos((-2 * Math.PI * k) / n));
  const sin = Float64Array.from({ length: n / 2 }, (_, k) => Math.sin((-2 * Math.PI * k) / n));
  return (re, im) => {
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        let t = re[i]; re[i] = re[j]; re[j] = t;
        t = im[i]; im[i] = im[j]; im[j] = t;
      }
    }
    for (let half = 1; half < n; half <<= 1) {
      const stride = n / (2 * half);
      for (let i = 0; i < n; i += 2 * half) {
        for (let k = 0; k < half; k++) {
          const cr = cos[k * stride];
          const ci = sin[k * stride];
          const a = i + k;
          const b = a + half;
          const xr = re[b] * cr - im[b] * ci;
          const xi = re[b] * ci + im[b] * cr;
          re[b] = re[a] - xr; im[b] = im[a] - xi;
          re[a] += xr; im[a] += xi;
        }
      }
    }
  };
}

function spectra(samples, size, hop, each) {
  const window = Float64Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size));
  const fft = createFft(size);
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  const mag = new Float64Array(size / 2);
  // As amostras são reais, então cada FFT resolve dois quadros: um na parte real e outro na imaginária.
  for (let start = 0, frame = 0; start + size <= samples.length; start += 2 * hop, frame += 2) {
    const pair = start + hop + size <= samples.length;
    for (let i = 0; i < size; i++) {
      re[i] = samples[start + i] * window[i];
      im[i] = pair ? samples[start + hop + i] * window[i] : 0;
    }
    fft(re, im);
    for (let k = 0; k < mag.length; k++) {
      const m = (size - k) % size;
      const x = re[k] + re[m];
      const y = im[k] - im[m];
      mag[k] = 0.5 * Math.sqrt(x * x + y * y);
    }
    each(mag, frame);
    if (!pair) break;
    for (let k = 0; k < mag.length; k++) {
      const m = (size - k) % size;
      const x = im[k] + im[m];
      const y = re[m] - re[k];
      mag[k] = 0.5 * Math.sqrt(x * x + y * y);
    }
    each(mag, frame + 1);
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

/** Envelopes de ataques (espectro todo e só os graves) e, por banda, ataques e energia acumulada. */
function onsets(samples, rate) {
  const frames = Math.max(0, Math.floor((samples.length - FRAME) / HOP) + 1);
  const full = new Float64Array(frames);
  const low = new Float64Array(frames);
  const flux = new Float64Array(frames * BANDS);
  const sums = new Float64Array((frames + 1) * BANDS);
  const bandOf = Uint8Array.from({ length: FRAME / 2 }, (_, k) => EDGES.filter((hz) => (k * rate) / FRAME >= hz).length);
  const lowBins = Math.ceil((160 * FRAME) / rate);
  let prev = new Float64Array(FRAME / 2);
  let now = new Float64Array(FRAME / 2);
  spectra(samples, FRAME, HOP, (mag, f) => {
    const row = f * BANDS;
    for (let k = 0; k < BANDS; k++) sums[row + BANDS + k] = sums[row + k];
    for (let k = 1; k < mag.length; k++) {
      sums[row + BANDS + bandOf[k]] += mag[k] * mag[k];
      now[k] = Math.log1p(10 * mag[k]);
      const rise = now[k] - prev[k];
      if (f && rise > 0) {
        full[f] += rise;
        flux[row + bandOf[k]] += rise;
        if (k <= lowBins) low[f] += rise;
      }
    }
    [prev, now] = [now, prev];
  });
  const radius = Math.round((0.25 * rate) / HOP);
  return { full: highpass(full, radius), low: highpass(low, radius), flux, sums, frames, fps: rate / HOP };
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

/** Dobra o fluxo de cada banda em uma única batida e normaliza: 0 é o nível comum, 1 é o maior ataque. */
function foldBeat({ flux, frames }, period) {
  return Array.from({ length: BANDS }, (_, k) => {
    const fold = new Float64Array(BINS);
    for (let i = 0; i < frames; i++) {
      const x = ((i % period) / period) * BINS;
      const a = Math.floor(x) % BINS;
      const part = x - Math.floor(x);
      const v = flux[i * BANDS + k];
      fold[a] += v * (1 - part);
      fold[(a + 1) % BINS] += v * part;
    }
    const base = Float64Array.from(fold).sort()[BINS >> 1];
    const range = Math.max(...fold) - base;
    return fold.map((v) => (range > 0 ? Math.max(0, (v - base) / range) : 0));
  });
}

const wrap = (i, n) => ((i % n) + n) % n;

/** Posições possíveis da batida (0 a BINS): o maior ataque e os picos a 1/4, 1/2 e 3/4 de batida dele. */
function phases(fold) {
  const sum = new Float64Array(BINS);
  // O chiado acima de 6 kHz fica de fora: ele marca o contratempo, não a batida.
  for (const band of fold.slice(0, BANDS - 1)) {
    for (let b = 0; b < BINS; b++) sum[b] += band[b] + 0.5 * (band[wrap(b - 1, BINS)] + band[(b + 1) % BINS]);
  }
  const peak = sum.indexOf(Math.max(...sum));
  return [0, 1, 2, 3].map((quarter) => {
    const center = peak + (quarter * BINS) / 4;
    let top = center;
    if (quarter) for (let b = center - 5; b <= center + 5; b++) if (sum[wrap(b, BINS)] > sum[wrap(top, BINS)]) top = b;
    const l = sum[wrap(top - 1, BINS)];
    const m = sum[wrap(top, BINS)];
    const r = sum[wrap(top + 1, BINS)];
    const curve = l - 2 * m + r;
    const shift = m >= l && m >= r && curve < 0 ? (0.5 * (l - r)) / curve : 0;
    return wrap(top + shift, BINS);
  });
}

/** Quanto a posição parece uma batida: bumbo e médios nela, chimbal meia batida depois. */
function beatness(fold, phase) {
  const at = (k, b) => {
    let v = 0;
    for (let j = -2; j <= 2; j++) v = Math.max(v, fold[k][wrap(Math.round(b) + j, BINS)]);
    return v;
  };
  const half = phase + BINS / 2;
  let score = at(0, phase) + at(1, phase);
  for (let k = 2; k < 5; k++) score += at(k, phase) - 0.5 * at(k, half);
  for (let k = 5; k < BANDS; k++) score += 1.5 * (at(k, half) - at(k, phase));
  return score;
}

const share = (v) => {
  const total = v.reduce((s, x) => s + x, 0);
  return v.map((x) => (total > 0 ? x / total : 0));
};

/**
 * Chance de cada batida (1 a 4) ser o começo do compasso. Elementos entram e saem da música no "1",
 * então comparamos a energia das 4 batidas de antes e de depois de cada batida. A força do bumbo desempata.
 */
function downbeats({ sums, frames }, phase, period) {
  const beats = Math.floor((frames - phase) / period);
  const energy = new Float64Array(Math.max(0, beats) * BANDS);
  const accent = [0, 0, 0, 0];
  for (let q = 0; q < beats; q++) {
    const a = Math.round(phase + q * period);
    const z = Math.min(frames, Math.round(phase + (q + 1) * period));
    for (let k = 0; k < BANDS; k++) energy[q * BANDS + k] = Math.log10((sums[z * BANDS + k] - sums[a * BANDS + k]) / (z - a) + 0.01);
    accent[q % 4] += (sums[z * BANDS] - sums[a * BANDS]) / (z - a);
  }
  // O piso evita que, sem mudança nenhuma na música, o ruído decida.
  const change = [0, 0, 0, 0].fill(beats * 0.01);
  for (let q = 1; q <= beats - 4; q++) {
    // Perto do começo há menos de 4 batidas para trás, mas é ali que o bumbo costuma entrar.
    const span = Math.min(4, q);
    for (let k = 0; k < BANDS; k++) {
      let diff = 0;
      for (let j = 0; j < span; j++) diff += energy[(q + j) * BANDS + k] - energy[(q - 1 - j) * BANDS + k];
      change[q % 4] += (diff / span) ** 2;
    }
  }
  const accents = share(accent);
  return share(change).map((v, i) => 8 * v + accents[i]);
}

/** Instante da primeira batida do compasso, em segundos. */
function grid(env, bpm, rate, start) {
  const period = (60 * env.fps) / bpm;
  const bar = 240 / bpm;
  // O fluxo espectral acusa o ataque quando ele entra na janela, antes do centro dela.
  // O fator foi medido contra o estalo do bumbo em músicas reais.
  const latency = (FRAME * 0.6) / rate;
  const fold = foldBeat(env, period);
  let best = -Infinity;
  let first = 0;
  for (const bin of phases(fold)) {
    const phase = (bin / BINS) * period;
    const beat = beatness(fold, bin);
    downbeats(env, phase, period).forEach((down, i) => {
      const at = wrap((phase + i * period) / env.fps + latency, bar);
      // O áudio costuma começar no "1": serve só de desempate.
      const gap = wrap(at - start, bar);
      const score = beat + down + (Math.min(gap, bar - gap) < (0.12 * bar) / 4 ? 0.5 : 0);
      if (score > best) {
        best = score;
        first = at;
      }
    });
  }
  // Um "1" no instante zero pode cair um triz antes dele, o que daria a volta para o compasso seguinte.
  return bar - first < 0.015 ? 0 : first;
}

/** @returns {{bpm:number, first:number}} bpm 0 quando não há pulso reconhecível. */
export function analyze(samples, rate = ANALYSIS_RATE) {
  const env = onsets(samples, rate);
  if (samples.length < rate * 5 || !env.full.some((v) => v > 0)) return { bpm: 0, first: 0 };
  const bpm = tempo(env.full.map((v, i) => v + env.low[i]), env.fps);
  const start = Math.max(0, samples.findIndex((v) => Math.abs(v) >= 0.01)) / rate;
  return { bpm, first: Math.round(grid(env, bpm, rate, start) * 1000) / 1000 };
}
