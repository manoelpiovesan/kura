// Entrega o áudio para o player em streaming, com suporte a "Range" (necessário para pular na música).
import fs from 'node:fs/promises';
import { parsePcm, readAiffAsWav } from './pcm.js';

const CHUNK = 256 * 1024;

const TYPES = {
  mp3: 'audio/mpeg', wav: 'audio/wav', flac: 'audio/flac', m4a: 'audio/mp4', aac: 'audio/aac',
  ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', wma: 'audio/x-ms-wma',
  aif: 'audio/wav', aiff: 'audio/wav', aifc: 'audio/wav',
};

async function open(getFile) {
  // Se a música estiver sendo movida neste instante, espera o novo caminho em vez de interromper o som.
  for (let attempt = 0; ; attempt++) {
    try {
      return await fs.open(getFile(), 'r');
    } catch (err) {
      if (err.code !== 'ENOENT' || attempt === 10) throw err;
      await new Promise((r) => setTimeout(r, 50));
    }
  }
}

async function withFile(getFile, fn) {
  const fh = await open(getFile);
  try {
    return await fn(fh);
  } finally {
    await fh.close();
  }
}

/**
 * getFile() é consultado a cada trecho e o arquivo é fechado logo em seguida. Assim a música
 * pode ser movida de pasta enquanto toca, inclusive no Windows, que trava pastas com arquivos abertos.
 */
export async function serveAudio(getFile, ext, rangeHeader) {
  let size;
  let read;
  const aiff = ext.startsWith('aif')
    ? await withFile(getFile, async (fh) => parsePcm(fh, (await fh.stat()).size))
    : null;
  if (aiff) {
    size = 44 + aiff.dataSize;
    read = (fh, start, end) => readAiffAsWav(fh, aiff, start, end);
  } else {
    size = await withFile(getFile, async (fh) => (await fh.stat()).size);
    read = async (fh, start, end) => {
      const buf = Buffer.alloc(end - start);
      const { bytesRead } = await fh.read(buf, 0, buf.length, start);
      return buf.subarray(0, bytesRead);
    };
  }

  let start = 0;
  let end = size;
  const m = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader ?? '');
  if (m && (m[1] || m[2])) {
    if (m[1]) {
      start = Number(m[1]);
      if (m[2]) end = Math.min(size, Number(m[2]) + 1);
    } else {
      start = Math.max(0, size - Number(m[2]));
    }
    if (start >= size || start >= end) {
      return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
    }
  }

  let pos = start;
  const body = new ReadableStream({
    async pull(controller) {
      try {
        if (pos >= end) return controller.close();
        const buf = await withFile(getFile, (fh) => read(fh, pos, Math.min(end, pos + CHUNK)));
        if (!buf.length) return controller.close();
        pos += buf.length;
        controller.enqueue(new Uint8Array(buf));
      } catch (err) {
        controller.error(err);
      }
    },
  }, { highWaterMark: 1 });

  const headers = {
    'Content-Type': TYPES[ext] ?? 'application/octet-stream',
    'Content-Length': String(end - start),
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-store',
  };
  if (m) headers['Content-Range'] = `bytes ${start}-${end - 1}/${size}`;
  return new Response(body, { status: m ? 206 : 200, headers });
}
