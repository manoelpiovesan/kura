// Leitura de áudio PCM (WAV e AIFF) direto do disco, sem carregar o arquivo inteiro na memória.
// O arquivo original é sempre aberto somente para leitura.

export const BUCKETS = 2000;

/** Descobre onde estão as amostras dentro de um WAV/AIFF. Retorna null se não for PCM simples. */
export async function parsePcm(fh, fileSize) {
  const head = Buffer.alloc(12);
  if ((await fh.read(head, 0, 12, 0)).bytesRead < 12) return null;
  const form = head.toString('latin1', 0, 4);
  const type = head.toString('latin1', 8, 12);
  const isWav = (form === 'RIFF' || form === 'RF64') && type === 'WAVE';
  const isAiff = form === 'FORM' && (type === 'AIFF' || type === 'AIFC');
  if (!isWav && !isAiff) return null;

  const info = { container: isWav ? 'wav' : 'aiff', bigEndian: isAiff, float: false };
  let pos = 12;
  let data = null;
  const chunk = Buffer.alloc(8);
  while (pos + 8 <= fileSize) {
    if ((await fh.read(chunk, 0, 8, pos)).bytesRead < 8) break;
    const id = chunk.toString('latin1', 0, 4);
    const size = isWav ? chunk.readUInt32LE(4) : chunk.readUInt32BE(4);
    const body = pos + 8;
    if (id === 'fmt ' || id === 'COMM') {
      const b = Buffer.alloc(Math.min(size, 64));
      await fh.read(b, 0, b.length, body);
      if (isWav) {
        let tag = b.readUInt16LE(0);
        info.channels = b.readUInt16LE(2);
        info.sampleRate = b.readUInt32LE(4);
        info.bits = b.readUInt16LE(14);
        if (tag === 0xfffe && b.length >= 26) tag = b.readUInt16LE(24);
        if (tag !== 1 && tag !== 3) return null;
        info.float = tag === 3;
      } else {
        info.channels = b.readUInt16BE(0);
        info.bits = b.readUInt16BE(6);
        // Taxa de amostragem em ponto flutuante de 80 bits.
        const exp = (b.readUInt16BE(8) & 0x7fff) - 16383;
        info.sampleRate = Math.round(b.readUInt32BE(10) * 2 ** (exp - 31));
        if (type === 'AIFC') {
          const comp = b.toString('latin1', 18, 22);
          if (comp === 'sowt') info.bigEndian = false;
          else if (comp === 'fl32' || comp === 'FL32') info.float = true;
          else if (comp !== 'NONE' && comp !== 'twos') return null;
        }
      }
    } else if (id === 'data') {
      data = { offset: body, size: Math.min(size, fileSize - body) };
    } else if (id === 'SSND') {
      const b = Buffer.alloc(4);
      await fh.read(b, 0, 4, body);
      const start = body + 8 + b.readUInt32BE(0);
      data = { offset: start, size: Math.min(size - 8 - b.readUInt32BE(0), fileSize - start) };
    }
    if (data && info.bits) break;
    pos = body + size + (size & 1);
  }
  if (!data || !info.channels || !info.sampleRate) return null;
  info.bytes = Math.ceil(info.bits / 8);
  if (info.bytes < 1 || info.bytes > 4 || (info.float && info.bytes !== 4)) return null;
  const frame = info.bytes * info.channels;
  info.dataOffset = data.offset;
  info.dataSize = data.size - (data.size % frame);
  info.duration = info.dataSize / frame / info.sampleRate;
  return info.dataSize > 0 ? info : null;
}

function reader(info) {
  const { bytes, bigEndian: be, float } = info;
  if (float) return be ? (b, o) => b.readFloatBE(o) : (b, o) => b.readFloatLE(o);
  if (bytes === 1) return info.container === 'wav' ? (b, o) => (b[o] - 128) / 128 : (b, o) => b.readInt8(o) / 128;
  const max = 2 ** (bytes * 8 - 1);
  return be ? (b, o) => b.readIntBE(o, bytes) / max : (b, o) => b.readIntLE(o, bytes) / max;
}

/** Normaliza os valores RMS para 0-255. */
export function normalizePeaks(rms) {
  let max = 0;
  for (const v of rms) if (v > max) max = v;
  const out = new Uint8Array(rms.length);
  if (max > 0) for (let i = 0; i < rms.length; i++) out[i] = Math.round((rms[i] / max) * 255);
  return out;
}

/** Calcula a waveform lendo pequenos trechos espalhados por toda a música. */
export async function pcmPeaks(fh, info, buckets = BUCKETS) {
  const frame = info.bytes * info.channels;
  const frames = info.dataSize / frame;
  const read = reader(info);
  const rms = new Float64Array(buckets);
  const perBucket = frames / buckets;
  // Até 4096 quadros por barra são suficientes para o desenho e evitam ler o arquivo todo.
  const take = Math.max(1, Math.min(4096, Math.floor(perBucket)));
  const buf = Buffer.alloc(take * frame);
  for (let i = 0; i < buckets; i++) {
    const start = Math.floor(i * perBucket + (perBucket - take) / 2);
    const at = Math.min(Math.max(0, start), frames - 1);
    const { bytesRead } = await fh.read(buf, 0, buf.length, info.dataOffset + at * frame);
    const n = Math.floor(bytesRead / frame);
    let sum = 0;
    let count = 0;
    for (let f = 0; f < n; f += 2) {
      const v = read(buf, f * frame);
      if (Number.isFinite(v)) {
        sum += v * v;
        count++;
      }
    }
    rms[i] = count ? Math.sqrt(sum / count) : 0;
  }
  return normalizePeaks(rms);
}

/** Cabeçalho WAV para tocar um AIFF: o Chromium não lê AIFF, mas as amostras são as mesmas. */
export function wavHeader(info) {
  const h = Buffer.alloc(44);
  const frame = info.bytes * info.channels;
  h.write('RIFF', 0, 'latin1');
  h.writeUInt32LE(36 + info.dataSize, 4);
  h.write('WAVEfmt ', 8, 'latin1');
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(info.float ? 3 : 1, 20);
  h.writeUInt16LE(info.channels, 22);
  h.writeUInt32LE(info.sampleRate, 24);
  h.writeUInt32LE(info.sampleRate * frame, 28);
  h.writeUInt16LE(frame, 32);
  h.writeUInt16LE(info.bytes * 8, 34);
  h.write('data', 36, 'latin1');
  h.writeUInt32LE(info.dataSize, 40);
  return h;
}

/** Lê [start, end) da versão WAV "virtual" de um AIFF, trocando a ordem dos bytes na hora. */
export async function readAiffAsWav(fh, info, start, end) {
  const parts = [];
  if (start < 44) parts.push(wavHeader(info).subarray(start, Math.min(44, end)));
  if (end > 44) {
    const w = info.bytes;
    const from = Math.max(0, start - 44);
    const to = Math.min(info.dataSize, end - 44);
    const a = from - (from % w);
    const b = Math.min(info.dataSize, Math.ceil(to / w) * w);
    const buf = Buffer.alloc(b - a);
    const { bytesRead } = await fh.read(buf, 0, buf.length, info.dataOffset + a);
    if (w === 1) for (let i = 0; i < bytesRead; i++) buf[i] ^= 0x80; // 8 bits: AIFF tem sinal, WAV não
    else if (info.bigEndian) {
      for (let i = 0; i + w <= bytesRead; i += w) {
        for (let l = i, r = i + w - 1; l < r; l++, r--) {
          const t = buf[l];
          buf[l] = buf[r];
          buf[r] = t;
        }
      }
    }
    parts.push(buf.subarray(from - a, Math.min(to - a, bytesRead)));
  }
  return Buffer.concat(parts);
}
