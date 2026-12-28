// Detecção de tom com a Essentia (MTG/essentia.js, AGPL-3.0).

// Grafia usada pelo rekordbox.
const RENAME = { Db: 'C#', 'D#': 'Eb', Gb: 'F#', 'G#': 'Ab', 'A#': 'Bb' };

/**
 * @typedef {{ arrayToVector(a: Float32Array): any, KeyExtractor(...args: any[]): { key: string, scale: string } }} EssentiaLike
 */

/** @returns {string} tom como "Am" ou "F#", ou "" quando não há som. */
/** @param {EssentiaLike} essentia @param {Float32Array} samples @param {number} rate */
export function detectKey(essentia, samples, rate) {
  if (!samples.some((v) => Math.abs(v) > 1e-4)) return '';
  const vector = essentia.arrayToVector(samples);
  try {
    // Perfil "edma": ajustado para música eletrônica.
    const { key, scale } = essentia.KeyExtractor(vector, true, 4096, 4096, 12, 3500, 60, 25, 0.2, 'edma', rate);
    return (RENAME[key] ?? key) + (scale === 'minor' ? 'm' : '');
  } finally {
    vector.delete();
  }
}
