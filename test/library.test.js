import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, afterEach, test } from 'node:test';
import { Library, moveFile, validateFolderName } from '../src/main/library.js';
import { serveAudio } from '../src/main/media.js';
import { parsePcm, pcmPeaks, readAiffAsWav } from '../src/main/pcm.js';
import { JsonStore } from '../src/main/store.js';

let root;
let lib;
let store;

const write = async (rel, content = rel) => {
  const file = path.join(root, rel);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, content);
  return file;
};
const sha = async (rel) => createHash('sha256').update(await fs.readFile(path.join(root, rel))).digest('hex');
const get = (rel) => [...lib.tracks.values()].find((t) => t.path === rel);
const note = (rel) => lib.view(get(rel));

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'colecao-'));
  store = { annotations: {}, save() {} };
  lib = new Library(root, store);
  await write('solta.mp3');
  await write('House/a.wav');
  await write('House/Deep/b.flac');
  await write('House/capa.jpg');
  await write('.oculta/x.mp3');
  await lib.scan();
});
afterEach(() => fs.rm(root, { recursive: true, force: true }));

test('varre só músicas, com subpastas e sem itens ocultos', () => {
  assert.deepEqual([...lib.tracks.values()].map((t) => t.path).sort(), ['House/Deep/b.flac', 'House/a.wav', 'solta.mp3']);
  assert.deepEqual([...lib.folders].sort(), ['', 'House', 'House/Deep']);
});

test('nova varredura sem mudanças não altera ids nem avisa mudança', async () => {
  const id = get('solta.mp3').id;
  assert.equal(await lib.scan(), false);
  assert.equal(get('solta.mp3').id, id);
});

test('mover preserva bytes, data, id e anotações, e dá para desfazer', async () => {
  const { id } = get('solta.mp3');
  lib.setEnergy([id], 4);
  lib.editTags([id], { add: ['Festa'] });
  const before = await sha('solta.mp3');
  const { mtimeMs } = await fs.stat(path.join(root, 'solta.mp3'));

  assert.deepEqual(await lib.moveTracks([id], 'House/Deep'), { moved: 1, failed: [] });
  assert.equal(await sha('House/Deep/solta.mp3'), before);
  assert.equal((await fs.stat(path.join(root, 'House/Deep/solta.mp3'))).mtimeMs, mtimeMs);
  await assert.rejects(fs.stat(path.join(root, 'solta.mp3')));
  assert.equal(await lib.scan(), false);
  assert.equal(note('House/Deep/solta.mp3').id, id);
  assert.equal(note('House/Deep/solta.mp3').energy, 4);

  await lib.undo();
  assert.equal(await sha('solta.mp3'), before);
  assert.deepEqual(note('solta.mp3').tags, ['Festa']);
});

test('nunca sobrescreve arquivo com o mesmo nome', async () => {
  await write('House/solta.mp3', 'outra música');
  await lib.scan();
  const r = await lib.moveTracks([get('solta.mp3').id, get('House/Deep/b.flac').id], 'House');
  assert.equal(r.moved, 1);
  assert.match(r.failed[0].reason, /Já existe/);
  assert.equal(await fs.readFile(path.join(root, 'House/solta.mp3'), 'utf8'), 'outra música');
  assert.equal(await fs.readFile(path.join(root, 'solta.mp3'), 'utf8'), 'solta.mp3');
});

test('entre discos: copia, confere e só então apaga a origem', async () => {
  const from = await write('grande.wav', Buffer.alloc(300_000, 7));
  const to = path.join(root, 'House/grande.wav');
  const before = await sha('grande.wav');
  await moveFile(from, to, async () => { throw Object.assign(new Error(), { code: 'EXDEV' }); });
  assert.equal(await sha('House/grande.wav'), before);
  await assert.rejects(fs.stat(from));
});

test('criar, renomear e mover pastas reflete no disco', async () => {
  lib.setEnergy([get('House/Deep/b.flac').id], 2);
  assert.equal(await lib.createFolder('', '  Techno '), 'Techno');
  await assert.rejects(lib.createFolder('', 'Techno'), /Já existe/);
  await assert.rejects(lib.createFolder('../fora', 'x'), /não encontrada/);

  assert.equal(await lib.moveFolder('House', { parent: 'Techno' }), 'Techno/House');
  assert.equal(await fs.readFile(path.join(root, 'Techno/House/Deep/b.flac'), 'utf8'), 'House/Deep/b.flac');
  assert.equal(note('Techno/House/Deep/b.flac').energy, 2);
  await assert.rejects(lib.moveFolder('Techno', { parent: 'Techno/House' }), /dentro dela mesma/);

  await lib.moveFolder('Techno/House', { name: 'Lounge' });
  assert.equal(await lib.scan(), false);
  await lib.undo();
  await lib.undo();
  assert.equal(note('House/Deep/b.flac').energy, 2);
  assert.equal(await lib.scan(), false);
});

test('desfazer uma música continua certo depois de renomear a pasta de origem', async () => {
  const { id } = get('House/a.wav');
  await lib.moveTracks([id], '');
  await lib.moveFolder('House', { name: 'Casa' });
  lib.undoStack.pop();
  await lib.undo();
  assert.ok(get('Casa/a.wav'));
});

test('renomear pasta não sobrescreve outra', async () => {
  await lib.createFolder('', 'Techno');
  await assert.rejects(lib.moveFolder('House', { name: 'Techno' }), /Já existe/);
});

test('reencontra anotações quando o arquivo é movido fora do app', async () => {
  lib.setEnergy([get('solta.mp3').id], 5);
  await lib.scan(); // espera a impressão digital ser gravada
  await fs.rename(path.join(root, 'solta.mp3'), path.join(root, 'House/novo nome.mp3'));
  assert.equal(await lib.scan(), true);
  assert.equal(note('House/novo nome.mp3').energy, 5);
});

test('disco desconectado não apaga anotações', async () => {
  lib.setEnergy([get('solta.mp3').id], 5);
  await lib.scan();
  await fs.rename(root, `${root}-fora`);
  await lib.scan();
  assert.equal(lib.missing, true);
  assert.equal(Object.keys(store.annotations).length, 1);
  await fs.rename(`${root}-fora`, root);
  await lib.scan();
  assert.equal(note('solta.mp3').energy, 5);
});

test('tags: sem duplicatas, renomear e remover em todas', () => {
  const ids = [...lib.tracks.keys()];
  lib.editTags(ids, { add: ['Verão', ' verão ', 'Pista'] });
  assert.deepEqual(note('solta.mp3').tags, ['Verão', 'Pista']);
  lib.renameTag('Verão', 'Pista');
  assert.deepEqual(note('solta.mp3').tags, ['Pista']);
  lib.renameTag('Pista', '');
  assert.deepEqual(store.annotations, {});
});

test('BPM, grade e tom ficam guardados mesmo sem energia ou tags e acompanham a música', async () => {
  const { id } = get('solta.mp3');
  lib.setAnalysis(id, { bpm: 128, first: 0.25, key: 'Am' });
  lib.setEnergy([id], 3);
  lib.setEnergy([id], 0);
  await lib.moveTracks([id], 'House');
  assert.equal(note('House/solta.mp3').bpm, 128);
  assert.equal(note('House/solta.mp3').key, 'Am');
  assert.throws(() => lib.setAnalysis(id, { bpm: 5000, first: 0, key: '' }), /entre 30 e 300/);
});

test('grade corrigida à mão resiste a uma nova análise, que só atualiza o tom', () => {
  const { id } = get('solta.mp3');
  const grid = () => { const { bpm, first, key } = note('solta.mp3'); return { bpm, first, key }; };
  lib.setAnalysis(id, { bpm: 128, first: 0.25, key: 'Am' });
  lib.setAnalysis(id, { bpm: 126, first: 0.5, key: 'Am', manual: true });
  lib.setAnalysis(id, { bpm: 128, first: 0.1, key: 'C' });
  assert.deepEqual(grid(), { bpm: 126, first: 0.5, key: 'C' });
  lib.setAnalysis(id, { bpm: 127, first: 0.6, key: 'C', manual: true });
  assert.deepEqual(grid(), { bpm: 127, first: 0.6, key: 'C' });
  lib.setAnalysis(id, { bpm: 128, first: 0.1, key: 'C', replace: true });
  lib.setAnalysis(id, { bpm: 129, first: 0.2, key: 'C' });
  assert.deepEqual(grid(), { bpm: 129, first: 0.2, key: 'C' });
});

test('grade de uma versão antiga é refeita, menos quando foi corrigida à mão', () => {
  const { id } = get('solta.mp3');
  lib.setAnalysis(id, { bpm: 128, first: 0.25, key: 'Am' });
  assert.equal(note('solta.mp3').analyzed, true);
  const grid = () => lib.annotation(get('solta.mp3')).grid;
  const old = (first) => { lib.annotation(get('solta.mp3')).grid = { bpm: 128, first, key: 'Am' }; };

  old(0.973);
  assert.equal(note('solta.mp3').analyzed, false);
  assert.equal(note('solta.mp3').bpm, 128);
  lib.setAnalysis(id, { bpm: 128, first: 0.047, key: 'Am' });
  assert.equal(grid().first, 0.047);
  assert.equal(note('solta.mp3').analyzed, true);

  old(1.8441538461538465);
  assert.equal(note('solta.mp3').analyzed, true);
  lib.setAnalysis(id, { bpm: 128, first: 0.047, key: 'C' });
  assert.equal(grid().first, 1.8441538461538465);
});

test('editar muda título e artista nas anotações e renomeia o arquivo sem tocar no conteúdo', async () => {
  const { id, file } = get('solta.mp3');
  const before = await fs.readFile(lib.abs('solta.mp3'));
  await lib.editTrack(id, { title: 'Novo título', artist: 'Alguém', name: 'limpa' });
  assert.deepEqual(await fs.readFile(lib.abs('limpa.mp3')), before);
  assert.equal(note('limpa.mp3').customTitle, 'Novo título');
  await assert.rejects(lib.editTrack(id, { name: 'a/b' }), /não pode ter/);
  await lib.undo();
  assert.equal(lib.track(id).file, file);
  await lib.editTrack(id, { title: '', artist: '' });
  assert.equal(lib.annotation(get('solta.mp3')), undefined);
});

test('editar não sobrescreve outro arquivo', async () => {
  await fs.writeFile(lib.abs('outra.mp3'), 'x');
  await lib.scan();
  await assert.rejects(lib.editTrack(get('solta.mp3').id, { name: 'outra' }), /Já existe/);
  assert.equal((await fs.readFile(lib.abs('outra.mp3'))).toString(), 'x');
});

test('nomes de pasta inválidos são recusados', () => {
  for (const bad of ['', '  ', 'a/b', 'a\\b', '..', '.x', 'x.', 'CON', 'a:b']) assert.throws(() => validateFolderName(bad), undefined, bad);
  assert.equal(validateFolderName('Músicas 2026 (ao vivo)'), 'Músicas 2026 (ao vivo)');
});

test('anotações sobrevivem a reabrir e arquivo corrompido é preservado', async () => {
  const file = path.join(root, 'cfg', 'library.json');
  const a = new JsonStore(file, { annotations: {} });
  a.annotations.x = { energy: 3, tags: [] };
  a.save();
  a.flush();
  assert.equal(new JsonStore(file, { annotations: {} }).annotations.x.energy, 3);
  await fs.writeFile(file, '{quebrado');
  assert.deepEqual(new JsonStore(file, { annotations: {} }).annotations, {});
  assert.ok((await fs.readdir(path.dirname(file))).some((f) => f.includes('corrompido')));
});

// AIFF estéreo de 16 bits: primeira metade em silêncio, segunda metade alta.
function aiff(frames = 8000) {
  const dataSize = frames * 4;
  const b = Buffer.alloc(54 + dataSize);
  b.write('FORM', 0);
  b.writeUInt32BE(46 + dataSize, 4);
  b.write('AIFFCOMM', 8);
  b.writeUInt32BE(18, 16);
  b.writeUInt16BE(2, 20);
  b.writeUInt32BE(frames, 22);
  b.writeUInt16BE(16, 26);
  b.writeUInt16BE(0x400e, 28); // 44100 Hz
  b.writeUInt32BE(0xac440000, 30);
  b.write('SSND', 38);
  b.writeUInt32BE(8 + dataSize, 42);
  for (let i = frames / 2; i < frames; i++) {
    b.writeInt16BE(i % 2 ? 12345 : -12345, 54 + i * 4);
    b.writeInt16BE(i % 2 ? 12345 : -12345, 56 + i * 4);
  }
  return b;
}

test('AIFF: waveform correta e reprodução como WAV com as mesmas amostras', async () => {
  const file = await write('x.aiff', aiff());
  const fh = await fs.open(file);
  const info = await parsePcm(fh, (await fh.stat()).size);
  assert.equal(info.sampleRate, 44100);
  assert.equal(info.dataSize, 32000);
  const peaks = await pcmPeaks(fh, info, 10);
  assert.deepEqual([...peaks], [0, 0, 0, 0, 0, 255, 255, 255, 255, 255]);

  const whole = await readAiffAsWav(fh, info, 0, 44 + info.dataSize);
  assert.equal(whole.toString('latin1', 0, 4), 'RIFF');
  assert.equal(whole.readInt16LE(44 + 5001 * 4), 12345);
  // Trechos em posições ímpares têm de bater com o arquivo inteiro.
  for (const [a, b] of [[0, 45], [43, 101], [20047, 20050], [32001, 32044]]) assert.deepEqual(await readAiffAsWav(fh, info, a, b), whole.subarray(a, b));
  await fh.close();
});

test('streaming respeita Range e continua se o arquivo for movido no meio', async () => {
  const data = Buffer.from(Array.from({ length: 700_000 }, (_, i) => i % 251));
  const file = await write('longa.mp3', data);
  let current = file;
  const body = async (r) => Buffer.from(await r.arrayBuffer());

  const part = await serveAudio(() => current, 'mp3', 'bytes=100-199');
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('content-range'), 'bytes 100-199/700000');
  assert.deepEqual(await body(part), data.subarray(100, 200));
  assert.deepEqual(await body(await serveAudio(() => current, 'mp3', 'bytes=-10')), data.subarray(-10));
  assert.equal((await serveAudio(() => current, 'mp3', 'bytes=700000-')).status, 416);

  const res = await serveAudio(() => current, 'mp3', null);
  const reader = res.body.getReader();
  const chunks = [(await reader.read()).value];
  current = path.join(root, 'House', 'longa.mp3');
  await fs.rename(file, current);
  for (let r = await reader.read(); !r.done; r = await reader.read()) chunks.push(r.value);
  assert.deepEqual(Buffer.concat(chunks), data);
});
