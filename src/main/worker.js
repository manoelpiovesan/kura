// Thread separada para ler metadados e calcular waveforms sem travar a janela.
import fs from 'node:fs/promises';
import { parentPort } from 'node:worker_threads';
import { parseFile, selectCover } from 'music-metadata';
import { parsePcm, pcmPeaks } from './pcm.js';

const jobs = {
  async meta(file) {
    let { common, format } = await parseFile(file, { skipCovers: true });
    // Alguns formatos só informam a duração lendo o arquivo todo; faz isso apenas quando falta.
    if (!format.duration) ({ common, format } = await parseFile(file, { skipCovers: true, duration: true }));
    return {
      title: common.title?.trim() || '',
      artist: common.artist?.trim() || '',
      album: common.album?.trim() || '',
      duration: format.duration || 0,
      codec: format.codec || '',
      bitrate: format.bitrate || 0,
      sampleRate: format.sampleRate || 0,
      bits: format.bitsPerSample || 0,
    };
  },

  async cover(file) {
    const { common } = await parseFile(file);
    const pic = selectCover(common.picture);
    return pic ? { type: pic.format, data: pic.data } : null;
  },

  /** Retorna null quando o arquivo não é PCM; aí a interface decodifica. */
  async peaks(file) {
    const fh = await fs.open(file, 'r');
    try {
      const info = await parsePcm(fh, (await fh.stat()).size);
      return info ? await pcmPeaks(fh, info) : null;
    } finally {
      await fh.close();
    }
  },
};

parentPort.on('message', async ({ id, job, file }) => {
  try {
    parentPort.postMessage({ id, result: await jobs[job](file) });
  } catch (err) {
    parentPort.postMessage({ id, error: err.message });
  }
});
