// Waveforms no formato dos CDJs (conteúdo dos blocos PWAV, PWV2, PWV3, PWV4 e PWV5).
//
// Adaptado de DJSync, Copyright (C) 2026 Pikkol0, GPL-3.0, https://github.com/Pikkol0/djsync
// Os coeficientes vêm de lá: foram ajustados sobre arquivos gerados pelo rekordbox.

import { ANALYSIS_RATE, createFft } from './analysis.js';

const RATE = 150; // pontos por segundo na waveform detalhada
const HOP = ANALYSIS_RATE / RATE;
const SIZE = 65536;
const fft = createFft(SIZE);
const PAD = 4096; // sobra de cada lado, para as bordas dos blocos não aparecerem
const POINTS = Math.floor((SIZE - 2 * PAD) / HOP);

const WHITE = [5.1308, 2.0682, 3.0625, -0.3532, 0.312];
const RGB = [
  [-7.9505, 8.3224, 8.1548, 16.1174, -8.8904, -6.6716, -4.3061, -6.2998, -2.4848, 8.0229, 2.6309, 5.1654, -1.2391, -0.072],
  [4.8244, 3.7421, -16.6103, -6.754, -5.9802, 18.4555, 3.677, -7.4671, -0.6431, 17.7457, -4.6045, -2.3643, 0.0662, -3.3915],
  [1.5707, -0.0271, -1.749, -2.0053, -1.9634, 4.4823, 0.203, -5.6713, -12.1911, 8.8509, 19.3944, -0.3279, 0.6716, -4.1903],
];
const COLOR_PREVIEW = [
  [-0.6844, -0.2003, -0.2375, 0.3483, 0.2798, 0.302, 0.5878, 0.4595, 0.2567, 0.0682, 0.0499, -3.3241],
  [2.4148, 0.5946, 5.1747, -0.2383, -0.5325, -0.1543, 0.2476, -0.1208, -1.736, -1.4785, 1.0742, 126.187],
  [-0.1649, -0.1768, -0.4409, 0.8232, 0.3212, -0.1043, 0.1066, 0.1541, 0.0635, 0.0151, 0.005, 0.574],
  [0.2303, -0.065, -0.1993, 0.9726, 0.0842, -0.0348, -0.1242, -0.0398, 0.0243, 0.0619, 0.0013, -1.9501],
  [-0.348, 0.0695, -0.1247, 0.0128, 0.8728, -0.0728, 0.3984, 0.0356, -0.005, -0.006, 0.0178, -0.5738],
  [-0.2704, -0.1779, 0.6105, -0.0024, 0.0344, 0.6893, 0.2855, 0.0591, 0.0313, -0.027, -0.0133, 2.4321],
];

const clamp = (v, max) => Math.max(0, Math.min(max, Math.round(v)));
const dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0);

/** Pico e volume (RMS) de graves, médios e agudos em cada ponto. */
function features(samples, lead) {
  const n = Math.max(1, Math.ceil((samples.length + lead) / HOP));
  const out = { n, peak: new Float64Array(n), low: new Float64Array(n), mid: new Float64Array(n), high: new Float64Array(n) };
  const re = new Float64Array(SIZE);
  const im = new Float64Array(SIZE);
  const x = new Float64Array(SIZE);

  // Ganhos com transição suave: graves até ~250 Hz, agudos a partir de ~2,5 kHz.
  const lowGain = new Float64Array(SIZE);
  const midGain = new Float64Array(SIZE);
  for (let k = 0; k < SIZE; k++) {
    const f = (Math.min(k, SIZE - k) * ANALYSIS_RATE) / SIZE;
    const low = Math.max(0, Math.min(1, (312.5 - f) / 125));
    const high = Math.max(0, Math.min(1, (f - 2000) / 1000));
    lowGain[k] = low;
    midGain[k] = Math.max(0, 1 - low - high);
  }

  for (let start = 0; start < n; start += POINTS) {
    const from = start * HOP - PAD - lead;
    for (let i = 0; i < SIZE; i++) x[i] = samples[from + i] ?? 0;
    re.set(x);
    im.fill(0);
    fft(re, im);
    // Uma só transformada inversa devolve as duas bandas: graves na parte real, médios na imaginária.
    for (let k = 0; k < SIZE; k++) {
      const a = re[k];
      const b = im[k];
      re[k] = a * lowGain[k] - b * midGain[k];
      im[k] = b * lowGain[k] + a * midGain[k];
    }
    fft(im, re);
    for (let p = 0; p < POINTS && start + p < n; p++) {
      let peak = 0, low = 0, mid = 0, high = 0;
      for (let i = PAD + p * HOP, end = i + HOP; i < end; i++) {
        const l = re[i] / SIZE;
        const m = im[i] / SIZE;
        const h = x[i] - l - m;
        peak = Math.max(peak, Math.abs(x[i]));
        low += l * l;
        mid += m * m;
        high += h * h;
      }
      // O rekordbox desenha com um ponto de atraso.
      const at = n > 1 ? start + p + 1 : 0;
      if (at >= n) continue;
      out.peak[at] = Math.min(1, peak);
      out.low[at] = Math.sqrt(low / HOP);
      out.mid[at] = Math.sqrt(mid / HOP);
      out.high[at] = Math.sqrt(high / HOP);
    }
  }
  return out;
}

/** Média, pico e RMS de cada coluna de uma visão geral. */
function* columns(n, count) {
  for (let c = 0; c < count; c++) {
    const a = Math.floor((c * n) / count);
    yield [Math.min(a, n - 1), Math.min(n, Math.max(a + 1, Math.floor(((c + 1) * n) / count)))];
  }
}

function stats(values, a, b) {
  let sum = 0, max = 0, squares = 0;
  for (let i = a; i < b; i++) {
    sum += values[i];
    max = Math.max(max, values[i]);
    squares += values[i] * values[i];
  }
  const n = Math.max(1, b - a);
  return { mean: sum / n, max, rms: Math.sqrt(squares / n) };
}

/**
 * @param {Float32Array} samples mono em ANALYSIS_RATE
 * @param {number} [leadSeconds] silêncio inicial que o CDJ toca e a decodificação do app remove
 */
export function rekordboxWaves(samples, leadSeconds = 0) {
  const { n, peak, low, mid, high } = features(samples, Math.round(leadSeconds * ANALYSIS_RATE));
  const detail = new Uint8Array(n);
  const colorDetail = new Uint8Array(n * 2);
  const white = new Uint8Array(n);

  for (let i = 0; i < n; i++) {
    const p = peak[i];
    const height = clamp(7.6775 * p - 6.0407 * p ** 2 + 17.9981 * p ** 3 - 0.783, 31);
    if (!height) continue;
    const [l, m, h] = [low[i], mid[i], high[i]];
    const total = l + m + h + 1e-12;
    const top = Math.max(l, m, h) + 1e-12;
    white[i] = clamp(dot([(m + h) / total, m / total, h / total, p, 1], WHITE), 7);
    detail[i] = height | (white[i] << 5);
    const f = [
      l, m, h, Math.sqrt(l), Math.sqrt(m), Math.sqrt(h), l / top, m / top, h / top,
      Math.sqrt(m / top), Math.sqrt(h / top), (l / top) ** 1.5, p, 1,
    ];
    const [r, g, b] = RGB.map((row) => clamp(dot(f, row), 7));
    const word = (r << 13) | (g << 10) | (b << 7) | (height << 2);
    colorDetail[i * 2] = word >> 8;
    colorDetail[i * 2 + 1] = word & 0xff;
  }

  const preview = Uint8Array.from(columns(n, 400), ([a, b]) => {
    const s = stats(peak, a, b);
    const height = clamp(0.6973 * s.max + 23.1411 * s.rms - 2.7322, 31);
    return height && height | (clamp(stats(white, a, b).mean, 7) << 5);
  });
  const tiny = Uint8Array.from(columns(n, 100), ([a, b]) => {
    const s = stats(peak, a, b);
    return clamp(5.8137 * s.max + 10.1704 * s.rms - 1.0829, 15);
  });
  const colorPreview = new Uint8Array(1200 * 6);
  let at = 0;
  for (const [a, b] of columns(n, 1200)) {
    const [l, m, h, p] = [low, mid, high, peak].map((v) => stats(v, a, b));
    const total = l.mean + m.mean + h.mean;
    let cubes = 0;
    for (let i = a; i < b; i++) cubes += peak[i] ** 3;
    const f = [
      l.mean, m.mean, h.mean, l.max, m.max, h.max, l.rms, p.max, cubes / Math.max(1, b - a),
      total ? h.mean / total : 0, total ? (m.mean + h.mean) / total : 0,
    ].map((v) => v * 127);
    if (p.max * 127 > 0.5) COLOR_PREVIEW.forEach((row, j) => { colorPreview[at + j] = clamp(dot([...f, 1], row), j === 1 ? 255 : 127); });
    at += 6;
  }
  return { preview, tiny, detail, colorPreview, colorDetail };
}
