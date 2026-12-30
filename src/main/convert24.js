// Converte WAV de 32 bits (inteiro ou float) e de 64 bits (float) para WAV de 24 bits, que é o máximo dos CDJs.
// Só lê o original; a cópia é gravada em outro arquivo.

import fs from 'node:fs/promises';

const BLOCK = 4 * 1024 * 1024;
const MAX = 8388607;

/**
 * Lê o cabeçalho de um WAV. Devolve `null` se não for um formato que este conversor entenda
 * (PCM de 32 bits, float de 32 ou 64 bits, inclusive no cabeçalho "extensible").
 */
export async function inspectWav(file) {
  const fh = await fs.open(file, 'r');
  try {
    const size = (await fh.stat()).size;
    const head = Buffer.alloc(8);
    if ((await fh.read(head, 0, 8, 8)).bytesRead < 8 || head.toString('latin1', 0, 4) !== 'WAVE') return null;
    let fmt = null;
    for (let at = 12, i = 0; i < 64; i++) {
      if ((await fh.read(head, 0, 8, at)).bytesRead < 8) return null;
      const id = head.toString('latin1', 0, 4);
      const length = head.readUInt32LE(4);
      if (id === 'fmt ') {
        const body = Buffer.alloc(Math.min(Math.max(length, 16), 40));
        await fh.read(body, 0, body.length, at + 8);
        let tag = body.readUInt16LE(0);
        if (tag === 0xfffe && body.length >= 26) tag = body.readUInt16LE(24);
        fmt = { tag, channels: body.readUInt16LE(2), rate: body.readUInt32LE(4), bits: body.readUInt16LE(14) };
      } else if (id === 'data') {
        if (!fmt) return null;
        const start = at + 8;
        // Gravações em andamento deixam o tamanho zerado ou no máximo: vale até o fim do arquivo.
        const dataLength = length === 0 || length === 0xffffffff || start + length > size ? size - start : length;
        const float = fmt.tag === 3;
        const ok = (fmt.tag === 1 && fmt.bits === 32) || (float && (fmt.bits === 32 || fmt.bits === 64));
        if (!ok || fmt.channels < 1 || fmt.channels > 8 || !fmt.rate) return null;
        return { channels: fmt.channels, rate: fmt.rate, bits: fmt.bits, float, start, length: dataLength };
      }
      at += 8 + length + (length % 2);
    }
    return null;
  } finally {
    await fh.close();
  }
}

/** Tamanho do arquivo de 24 bits que `convertTo24` grava. */
export const convertedSize = (info) => 44 + Math.floor(info.length / (info.channels * info.bits / 8)) * info.channels * 3;

function header(info, frames) {
  const data = frames * info.channels * 3;
  const out = Buffer.alloc(44);
  out.write('RIFF', 0, 'latin1');
  out.writeUInt32LE(36 + data, 4);
  out.write('WAVEfmt ', 8, 'latin1');
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20);
  out.writeUInt16LE(info.channels, 22);
  out.writeUInt32LE(info.rate, 24);
  out.writeUInt32LE(info.rate * info.channels * 3, 28);
  out.writeUInt16LE(info.channels * 3, 32);
  out.writeUInt16LE(24, 34);
  out.write('data', 36, 'latin1');
  out.writeUInt32LE(data, 40);
  return out;
}

/** Lê os blocos de áudio do original: devolve cada um alinhado a quadros inteiros. */
async function* blocks(fh, info) {
  const frameBytes = info.channels * info.bits / 8;
  const size = Math.max(frameBytes, Math.floor(BLOCK / frameBytes) * frameBytes);
  const buf = Buffer.alloc(size);
  const end = info.start + Math.floor(info.length / frameBytes) * frameBytes;
  for (let at = info.start; at < end;) {
    const { bytesRead } = await fh.read(buf, 0, Math.min(size, end - at), at);
    if (!bytesRead) return;
    at += bytesRead;
    yield buf.subarray(0, bytesRead - (bytesRead % frameBytes));
  }
}

const sample = (buf, at, info) => (info.float ? (info.bits === 32 ? buf.readFloatLE(at) : buf.readDoubleLE(at)) : buf.readInt32LE(at));

/**
 * Grava `to` como WAV PCM de 24 bits. Inteiros de 32 bits são arredondados; floats também, e se o pico
 * passar de 0 dBFS o volume baixa só o necessário para não estourar. Sem dither. `onBlock(bytes)` recebe os
 * bytes lidos do original e pode lançar um erro para cancelar.
 */
export async function convertTo24(file, info, to, onBlock = () => {}) {
  const source = await fs.open(file, 'r');
  try {
    let gain = 1;
    if (info.float) {
      let peak = 0;
      const step = info.bits / 8;
      for await (const block of blocks(source, info)) {
        for (let at = 0; at < block.length; at += step) {
          const v = Math.abs(sample(block, at, info));
          if (v > peak) peak = v;
        }
      }
      if (peak > 1 && Number.isFinite(peak)) gain = 1 / peak;
    }
    const frames = Math.floor(info.length / (info.channels * info.bits / 8));
    const target = await fs.open(to, 'w');
    try {
      await target.writeFile(header(info, frames));
      const step = info.bits / 8;
      for await (const block of blocks(source, info)) {
        const out = Buffer.alloc((block.length / step) * 3);
        for (let at = 0, o = 0; at < block.length; at += step, o += 3) {
          let v;
          if (info.float) {
            const x = sample(block, at, info) * gain;
            v = Number.isFinite(x) ? Math.round(x * 8388608) : 0;
          } else {
            v = Math.floor((sample(block, at, info) + 128) / 256); // sem `>>`: 0x7fffffff + 128 estoura os 32 bits
          }
          v = Math.max(-8388608, Math.min(MAX, v));
          out[o] = v & 255;
          out[o + 1] = (v >> 8) & 255;
          out[o + 2] = (v >> 16) & 255;
        }
        await target.writeFile(out);
        await target.datasync();
        onBlock(block.length);
      }
    } finally {
      await target.close();
    }
  } finally {
    await source.close();
  }
}
