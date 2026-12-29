import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { analyze } from '../src/renderer/lib/analysis.js';
import { camelot, keyLabel } from '../src/renderer/lib/camelot.js';
import { detectKey } from '../src/renderer/lib/key.js';

const { Essentia, EssentiaWASM } = createRequire(import.meta.url)('essentia.js');
const essentia = new Essentia(EssentiaWASM);

const RATE = 22050;

/** Bumbo em todo tempo (mais forte no 1), chimbal no contratempo e um acorde sustentado. */
function song({ bpm, offset = 0, seconds = 60, chord = [220, 261.63, 329.63] }) {
  const out = new Float32Array(RATE * seconds);
  const beat = 60 / bpm;
  let seed = 1;
  const noise = () => ((seed = (seed * 16807) % 2147483647) / 1073741823.5) - 1;
  for (let i = 0; i < out.length; i++) for (const f of chord) out[i] += 0.06 * Math.sin((2 * Math.PI * f * i) / RATE);
  for (let n = 0; offset + n * beat < seconds; n++) {
    const kick = Math.round((offset + n * beat) * RATE);
    for (let i = 0; i < 2200 && kick + i < out.length; i++) out[kick + i] += (n % 4 ? 0.5 : 0.8) * Math.sin((2 * Math.PI * 55 * i) / RATE) * Math.exp(-i / 500);
    const hat = Math.round((offset + (n + 0.5) * beat) * RATE);
    for (let i = 0; i < 500 && hat + i < out.length; i++) out[hat + i] += 0.15 * noise() * Math.exp(-i / 100);
  }
  return out;
}

const gridError = (first, offset, bpm) => {
  const bar = 240 / bpm;
  const d = (((first - offset) % bar) + bar) % bar;
  return Math.min(d, bar - d);
};

for (const [bpm, offset] of [[124, 0.31], [128, 1.05], [90, 0.2], [140, 0.77], [126.5, 0.05], [174, 0.4]]) {
  test(`BPM e grade: ${bpm} BPM começando em ${offset}s`, () => {
    const r = analyze(song({ bpm, offset }), RATE);
    assert.ok(Math.abs(r.bpm - bpm) < 0.05, `bpm ${r.bpm}`);
    assert.ok(gridError(r.first, offset, bpm) < 0.015, `primeiro tempo ${r.first}`);
  });
}

/**
 * House com bumbo igual nos quatro tempos: nada no volume denuncia o "1", só as entradas e saídas a cada 8 compassos.
 * O acorde soa desde o zero, então o início do áudio também não ajuda.
 */
function house({ bpm, offset, bass = 0, clap = 0, seconds = 90 }) {
  const out = new Float32Array(RATE * seconds);
  const beat = 60 / bpm;
  let seed = 7;
  const noise = () => ((seed = (seed * 16807) % 2147483647) / 1073741823.5) - 1;
  const add = (at, length, wave) => {
    const from = Math.round(at * RATE);
    for (let i = 0; i < length && from + i < out.length; i++) out[from + i] += wave(i);
  };
  // Só agudos, como um chimbal de verdade.
  let last = 0;
  const hiss = () => { const v = noise(); const d = v - last; last = v; return d / 2; };
  // O bumbo cai de uns 300 Hz para 50 Hz.
  const kick = (i) => Math.sin(2 * Math.PI * ((50 * i) / RATE + 2.5 * (1 - Math.exp(-i / 220)))) * Math.exp(-i / 900);
  const tone = (hz, i) => Math.sin((2 * Math.PI * hz * i) / RATE);
  for (let i = 0; i < out.length; i++) out[i] = 0.03 * tone(220, i);
  for (let n = 0; offset + n * beat < seconds; n++) {
    const section = Math.floor(n / 32);
    const at = offset + n * beat;
    add(at, 2200, (i) => 0.6 * kick(i) + 0.1 * noise() * Math.exp(-i / 40));
    if (section % 4 !== 0) add(at + beat / 2, 1800, (i) => 0.3 * hiss() * Math.exp(-i / 500));
    if (section % 4 !== 2) add(at + beat / 2, 4000, (i) => bass * [70, 140, 280, 560, 1120].reduce((s, hz) => s + tone(hz, i), 0) * Math.exp(-i / 1500));
    if (section % 3 !== 0 && n % 2 === 1) add(at, 2500, (i) => clap * noise() * Math.exp(-i / 500));
  }
  return out;
}

for (const [name, options] of [
  ['baixo forte no contratempo', { bpm: 128, offset: 0.3, bass: 0.3 }],
  ['"1" sem acento e palma forte no 2 e no 4', { bpm: 130, offset: 0.75, bass: 0.1, clap: 0.3 }],
]) {
  test(`grade: ${name}`, () => {
    const r = analyze(house(options), RATE);
    assert.ok(Math.abs(r.bpm - options.bpm) < 0.05, `bpm ${r.bpm}`);
    assert.ok(gridError(r.first, options.offset, options.bpm) < 0.02, `primeiro tempo ${r.first}`);
  });
}

test('grade: a linha cai no ataque do bumbo, também quando ele abre a música', () => {
  const zero = analyze(house({ bpm: 128, offset: 0, bass: 0.1 }), RATE);
  assert.ok(zero.first < 0.006, `primeiro tempo ${zero.first}`);
  const later = analyze(house({ bpm: 128, offset: 0.3, bass: 0.1 }), RATE);
  assert.ok(gridError(later.first, 0.3, 128) < 0.006, `primeiro tempo ${later.first}`);
});

test('tom maior e menor', () => {
  assert.equal(detectKey(essentia, song({ bpm: 120, chord: [220, 261.63, 329.63] }), RATE), 'Am');
  assert.equal(detectKey(essentia, song({ bpm: 120, chord: [261.63, 329.63, 392] }), RATE), 'C');
  assert.equal(detectKey(essentia, song({ bpm: 120, chord: [185, 220, 277.18] }), RATE), 'F#m');
});

test('silêncio não inventa resultado', () => {
  assert.deepEqual(analyze(new Float32Array(RATE * 10), RATE), { bpm: 0, first: 0 });
  assert.equal(detectKey(essentia, new Float32Array(RATE * 10), RATE), '');
});

test('tom em Camelot e por extenso', () => {
  assert.equal(keyLabel('Gm'), '6A');
  assert.equal(keyLabel('Gm', 'name'), 'G minor');
  assert.equal(keyLabel('C'), '8B');
  assert.equal(keyLabel('F#m', 'name'), 'F# minor');
  assert.equal(keyLabel('', 'name'), '');
  assert.ok(camelot('Am').order < camelot('C').order && camelot('C').order < camelot('Em').order);
});
