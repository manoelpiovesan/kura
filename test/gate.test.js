import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { captureDownloads, gateUrl, isAudio, safeName } from '../src/main/gate.js';

test('a janela só abre sites de download grátis', () => {
  assert.equal(gateUrl('https://hypeddit.com/x/y'), 'https://hypeddit.com/x/y');
  for (const bad of ['https://www.beatport.com/track/a/1', 'https://exemplo.org/a', 'javascript:alert(1)', 'file:///etc/passwd', '']) {
    assert.throws(() => gateUrl(bad), /Endereço inválido/, bad);
  }
});

test('nome e tipo do arquivo baixado', () => {
  assert.equal(safeName('../../a:b?.mp3'), 'a_b_.mp3');
  assert.equal(safeName(''), 'download');
  assert.ok(isAudio('Faixa.WAV') && isAudio('a.mp3'));
  assert.ok(!isAudio('setup.exe') && !isAudio('pack.zip') && !isAudio('semextensao'));
});

/** Sessão e download falsos: o item grava o arquivo e avisa que terminou. */
function fakeItem(name, content, finish = 'completed') {
  const item = new EventEmitter();
  item.getFilename = () => name;
  item.cancelled = false;
  item.cancel = () => { item.cancelled = true; };
  item.setSavePath = (file) => { item.file = file; };
  item.finish = async () => {
    if (finish === 'completed') await fs.writeFile(item.file, content);
    item.emit('done', {}, finish);
  };
  return item;
}

test('move o áudio baixado para a raiz, sem sobrescrever, e ignora o que não é áudio', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kura-gate-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const root = path.join(dir, 'root');
  const tmp = path.join(dir, 'tmp');
  await fs.mkdir(root);
  const session = new EventEmitter();
  const reports = [];
  const done = () => new Promise((resolve) => { const wait = () => (reports.length ? resolve() : setTimeout(wait, 5)); wait(); });
  const progress = [];
  captureDownloads(session, { root: () => root, tmp, report: (r) => (r.progress === undefined ? reports.push(r) : progress.push(r)) });

  const first = fakeItem('Faixa.wav', 'um');
  session.emit('will-download', {}, first);
  assert.ok(first.file.startsWith(tmp), 'o caminho é definido na hora');
  await first.finish();
  await done();
  assert.deepEqual(progress[0], { progress: 0, name: 'Faixa.wav' });
  assert.deepEqual(reports.shift(), { added: ['Faixa.wav'], skipped: [] });
  assert.equal(await fs.readFile(path.join(root, 'Faixa.wav'), 'utf8'), 'um');

  const again = fakeItem('Faixa.wav', 'dois');
  session.emit('will-download', {}, again);
  await again.finish();
  await done();
  assert.deepEqual(reports.shift(), { added: [], skipped: ['Faixa.wav'] });
  assert.equal(await fs.readFile(path.join(root, 'Faixa.wav'), 'utf8'), 'um');

  const exe = fakeItem('setup.exe', 'x');
  session.emit('will-download', {}, exe);
  assert.ok(exe.cancelled);
  assert.match(reports.shift().error, /setup\.exe/);

  const broken = fakeItem('Falha.mp3', '', 'interrupted');
  session.emit('will-download', {}, broken);
  await broken.finish();
  await done();
  assert.match(reports.shift().error, /interrupted/);
  assert.deepEqual((await fs.readdir(root)).sort(), ['Faixa.wav']);
  assert.deepEqual(await fs.readdir(tmp), []);
});
