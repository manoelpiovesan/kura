import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { loadConfig, remember, startLanguage } from '../src/main/config.js';
import { deleteAppData } from '../src/main/reset.js';
import { JsonStore } from '../src/main/store.js';

async function temp(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kura-cfg-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}
const put = async (file, content = 'x') => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, content);
};
const list = async (dir) => (await fs.readdir(dir, { recursive: true, withFileTypes: true }))
  .filter((f) => f.isFile()).map((f) => path.relative(dir, path.join(f.parentPath, f.name)).replaceAll('\\', '/')).sort();

test('excluir os dados não toca nas músicas nem em arquivos que não são do Kura', async (t) => {
  const dir = await temp(t);
  const data = path.join(dir, 'dados');
  const hash = 'a'.repeat(40);
  const own = [
    'config.json', 'library.json', 'library.json.tmp', 'library.json.corrompido-123', 'cache.json',
    `peaks/${hash}`, 'downloads/d-abc/meio.mp3',
  ];
  // Do Electron, ou postos ali por outra pessoa.
  const others = ['Local Storage/leveldb/000003.log', 'Preferences', 'musica.mp3', 'library.json.bak', 'peaks/minha.wav', 'Músicas/House/faixa.mp3'];
  for (const file of [...own, ...others]) await put(path.join(data, file));
  await put(path.join(dir, 'musicas', 'House', 'faixa.mp3'), 'audio');

  assert.deepEqual(deleteAppData(data), []);
  assert.deepEqual(await list(data), others.toSorted());
  assert.equal(await fs.readFile(path.join(dir, 'musicas', 'House', 'faixa.mp3'), 'utf8'), 'audio');
  assert.deepEqual(deleteAppData(path.join(dir, 'nao-existe')), []);
});

test('depois de descartado, o JsonStore não regrava o que foi excluído', async (t) => {
  const dir = await temp(t);
  const file = path.join(dir, 'library.json');
  const store = new JsonStore(file, { annotations: {} });
  store.annotations.a = { energy: 5 };
  store.save(); // gravação atrasada ainda pendente
  store.discard();
  deleteAppData(dir);
  store.save();
  store.flush();
  await new Promise((r) => setTimeout(r, 400));
  assert.deepEqual(await list(dir), []);
});

test('o idioma é perguntado na primeira abertura e só até ser escolhido', async (t) => {
  const file = path.join(await temp(t), 'config.json');
  assert.deepEqual(startLanguage(loadConfig(file), 'es-AR'), { language: 'es', ask: true });

  const config = loadConfig(file);
  config.language = 'en';
  config.save();
  config.flush();
  assert.deepEqual(startLanguage(loadConfig(file), 'es-AR'), { language: 'en', ask: false });
});

test('quem já usava o app vê a pergunta sem perder as preferências', async (t) => {
  const file = path.join(await temp(t), 'config.json');
  await put(file, JSON.stringify({ root: 'D:/Músicas', volume: 0.4, keyNotation: 'name' }));
  const config = loadConfig(file);
  assert.equal(startLanguage(config, 'pt-BR').ask, true);
  assert.deepEqual([config.root, config.volume, config.keyNotation, config.theme], ['D:/Músicas', 0.4, 'name', '']);
});

test('colunas ocultas: só valem as que existem, e o bitrate começa oculto', async () => {
  const { cleanHidden, DEFAULT_HIDDEN, HIDEABLE } = await import('../src/shared/columns.js');
  assert.deepEqual(DEFAULT_HIDDEN, ['bitrate']);
  assert.deepEqual(cleanHidden(undefined), ['bitrate']);
  assert.deepEqual(cleanHidden([]), []);
  assert.deepEqual(cleanHidden(['folder', 'title', 'duration', 'x', 'folder', 'bpm']), ['bpm', 'folder']);
  assert.ok(!HIDEABLE.includes('title') && !HIDEABLE.includes('duration'));
});

test('lembra o que foi baixado, sem repetir e sem crescer sem limite', () => {
  assert.deepEqual(remember([], ['a', 'b', 'a']), ['a', 'b']);
  assert.deepEqual(remember(['a'], ['a', 'c']), ['a', 'c']);
  assert.deepEqual(remember(['a'], [1, '', 'x'.repeat(501), null, 'ok']), ['a', 'ok']);
  assert.deepEqual(remember(['a'], 'não é lista'), ['a']);
  assert.deepEqual(remember(['a', 'b', 'c'], ['d'], 3), ['b', 'c', 'd']);
});
