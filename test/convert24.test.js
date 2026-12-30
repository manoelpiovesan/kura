import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { convertedSize, convertTo24, inspectWav } from '../src/main/convert24.js';

/** WAV com os samples dados; `kind`: "int32", "float32" ou "float64". `tag` troca o cabeçalho para "extensible". */
function wav(samples, { kind, channels = 2, extensible = false, list = false }) {
  const bits = kind === 'float64' ? 64 : 32;
  const body = Buffer.alloc(samples.length * (bits / 8));
  samples.forEach((v, i) => {
    if (kind === 'int32') body.writeInt32LE(v, i * 4);
    else if (kind === 'float32') body.writeFloatLE(v, i * 4);
    else body.writeDoubleLE(v, i * 8);
  });
  const fmt = Buffer.alloc(extensible ? 40 : 16);
  fmt.writeUInt16LE(extensible ? 0xfffe : kind === 'int32' ? 1 : 3, 0);
  fmt.writeUInt16LE(channels, 2);
  fmt.writeUInt32LE(48000, 4);
  fmt.writeUInt32LE(48000 * channels * bits / 8, 8);
  fmt.writeUInt16LE(channels * bits / 8, 12);
  fmt.writeUInt16LE(bits, 14);
  if (extensible) {
    fmt.writeUInt16LE(22, 16);
    fmt.writeUInt16LE(bits, 18);
    fmt.writeUInt16LE(kind === 'int32' ? 1 : 3, 24);
  }
  const chunk = (id, data) => Buffer.concat([Buffer.from(id), Buffer.from(Uint32Array.of(data.length).buffer), data, data.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0)]);
  return chunk('RIFF', Buffer.concat([Buffer.from('WAVE'), chunk('fmt ', fmt), ...(list ? [chunk('LIST', Buffer.from('INFOabc'))] : []), chunk('data', body)]));
}

async function convert(t, samples, options) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kura-24-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const source = path.join(dir, 'a.wav');
  await fs.writeFile(source, wav(samples, options));
  const info = await inspectWav(source);
  assert.ok(info, 'cabeçalho reconhecido');
  const out = path.join(dir, 'b.wav');
  const seen = [];
  await convertTo24(source, info, out, (n) => seen.push(n));
  const data = await fs.readFile(out);
  const read = (i) => data.readIntLE(44 + i * 3, 3);
  return { info, data, read, seen, size: convertedSize(info) };
}

test('inteiros de 32 bits viram 24 bits arredondados e com o cabeçalho certo', async (t) => {
  const { info, data, read, seen, size } = await convert(t, [0, 256, 255, 128, 127, -256, -129, 0x7fffffff, -0x80000000, 0x12345678], { kind: 'int32' });
  assert.equal(info.bits, 32);
  assert.equal(data.length, size);
  assert.equal(data.toString('latin1', 0, 4), 'RIFF');
  assert.equal(data.readUInt32LE(4), data.length - 8);
  assert.equal(data.readUInt16LE(20), 1);
  assert.equal(data.readUInt16LE(22), 2);
  assert.equal(data.readUInt32LE(24), 48000);
  assert.equal(data.readUInt32LE(28), 48000 * 2 * 3);
  assert.equal(data.readUInt16LE(32), 6);
  assert.equal(data.readUInt16LE(34), 24);
  assert.equal(data.readUInt32LE(40), 10 * 3);
  assert.deepEqual([...Array(10).keys()].map(read), [0, 1, 1, 1, 0, -1, -1, 8388607, -8388608, 0x123456]);
  assert.equal(seen.reduce((a, b) => a + b, 0), 40);
});

test('float de 32 e 64 bits: escala, limita e não estoura acima de 0 dBFS', async (t) => {
  for (const kind of ['float32', 'float64']) {
    const normal = await convert(t, [0, 0.5, -0.5, 1, -1, 0.25], { kind });
    assert.deepEqual([...Array(6).keys()].map(normal.read), [0, 4194304, -4194304, 8388607, -8388608, 2097152], kind);
    // Pico de 2.0: o volume cai pela metade (2.0 vira o fundo de escala) em vez de cortar o sinal.
    const hot = await convert(t, [0, 2, -1, 1], { kind });
    assert.deepEqual([...Array(4).keys()].map(hot.read), [0, 8388607, -4194304, 4194304], kind);
  }
  const bad = await convert(t, [NaN, Infinity, 0.5, 0], { kind: 'float32' });
  assert.equal(bad.read(0), 0);
});

test('cabeçalho "extensible", chunks extras antes dos dados e mono', async (t) => {
  const ext = await convert(t, [0.5, -0.5], { kind: 'float32', extensible: true, list: true, channels: 1 });
  assert.equal(ext.data.readUInt16LE(22), 1);
  assert.deepEqual([0, 1].map(ext.read), [4194304, -4194304]);
  const pcm = await convert(t, [0x40000000, -0x40000000], { kind: 'int32', extensible: true });
  assert.deepEqual([0, 1].map(pcm.read), [4194304, -4194304]);
});

test('só reconhece o que sabe converter', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kura-24-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'x.wav');
  const write = (data) => fs.writeFile(file, data);
  await write(Buffer.from('não é wav, mas tem tamanho suficiente'));
  assert.equal(await inspectWav(file), null);
  const pcm24 = wav([0, 0], { kind: 'int32' });
  pcm24.writeUInt16LE(24, 34); // 24 bits: não precisa de conversão
  await write(pcm24);
  assert.equal(await inspectWav(file), null);
  await write(wav([0, 0], { kind: 'int32', channels: 9 }));
  assert.equal(await inspectWav(file), null);
});

test('arquivo maior que um bloco é convertido inteiro e cancelável', async (t) => {
  const frames = 1_300_000;
  const samples = Float32Array.from({ length: frames * 2 }, (_, i) => Math.sin(i / 50) * 0.8);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kura-24-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const source = path.join(dir, 'big.wav');
  await fs.writeFile(source, wav(samples, { kind: 'float32' }));
  const info = await inspectWav(source);
  const out = path.join(dir, 'out.wav');
  let blocks = 0;
  await convertTo24(source, info, out, () => { blocks++; });
  assert.ok(blocks > 1);
  assert.equal((await fs.stat(out)).size, convertedSize(info));
  const data = await fs.readFile(out);
  assert.equal(data.readIntLE(44 + 1000 * 3, 3), Math.round(samples[1000] * 8388608));

  await assert.rejects(convertTo24(source, info, path.join(dir, 'x.wav'), () => { throw new Error('parou'); }), /parou/);
});
