import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { checkUrl, download, downloadFile, fileName, parseSearch, ytDlpArgs } from '../src/main/download.js';

test('só aceita links do YouTube, do SoundCloud e do Bandcamp', () => {
  assert.equal(checkUrl(' youtu.be/abc '), 'https://youtu.be/abc');
  assert.ok(checkUrl('https://music.youtube.com/watch?v=a'));
  assert.ok(checkUrl('https://on.soundcloud.com/xyz'));
  assert.ok(checkUrl('https://artista.bandcamp.com/track/faixa'));
  for (const bad of ['', 'https://example.com/a', 'https://youtube.com.evil.com/a', '--exec=rm', 'file:///etc/passwd']) {
    assert.throws(() => checkUrl(bad), /YouTube, do SoundCloud ou do Bandcamp/, bad);
  }
});

test('o link vai depois de "--" e não vira opção', () => {
  const args = ytDlpArgs('https://youtu.be/a', '/tmp/x', null);
  assert.deepEqual(args.slice(-2), ['--', 'https://youtu.be/a']);
});

test('move o MP3 para a raiz e não sobrescreve', { skip: process.platform === 'win32' }, async () => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'kura-dl-'));
  const bin = path.join(base, 'bin');
  const root = path.join(base, 'root');
  await fs.mkdir(bin);
  await fs.mkdir(root);
  // yt-dlp de mentira: grava o arquivo na pasta pedida com -P.
  await fs.writeFile(path.join(bin, 'yt-dlp'), '#!/bin/sh\nwhile [ "$1" != "-P" ]; do shift; done\necho "KURA  50.0%"\necho novo > "$2/Faixa.mp3"\n', { mode: 0o755 });
  await fs.writeFile(path.join(bin, 'ffmpeg'), '#!/bin/sh\n', { mode: 0o755 });
  const before = process.env.PATH;
  process.env.PATH = `${bin}:${before}`;
  try {
    const options = { url: 'https://youtu.be/a', root, tmp: path.join(base, 'tmp') };
    const seen = [];
    assert.deepEqual(await download({ ...options, onProgress: (p) => seen.push(p) }).done, { added: ['Faixa.mp3'], skipped: [] });
    assert.deepEqual(seen, [50]);
    await fs.writeFile(path.join(root, 'Faixa.mp3'), 'meu');
    assert.deepEqual(await download(options).done, { added: [], skipped: ['Faixa.mp3'] });
    assert.equal(await fs.readFile(path.join(root, 'Faixa.mp3'), 'utf8'), 'meu');
    assert.deepEqual(await fs.readdir(options.tmp), []);
  } finally {
    process.env.PATH = before;
    await fs.rm(base, { recursive: true, force: true });
  }
});

const stream = (text) => new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(text)); c.close(); } });
const reply = (body, headers = {}) => ({ ok: true, status: 200, headers: new Headers(headers), body: stream(body) });

test('nome do arquivo original: do servidor, sem pastas, ou do título', () => {
  assert.equal(fileName(new Headers({ 'content-disposition': 'attachment; filename="Faixa (Original Mix).wav"' }), 'x'), 'Faixa (Original Mix).wav');
  assert.equal(fileName(new Headers({ 'content-disposition': "attachment; filename*=UTF-8''Cora%C3%A7%C3%A3o.flac" }), 'x'), 'Coração.flac');
  assert.equal(fileName(new Headers({ 'content-disposition': 'attachment; filename="../../etc/passwd.mp3"' }), 'x'), 'passwd.mp3');
  assert.equal(fileName(new Headers({ 'content-disposition': 'filename="a:b?.mp3"' }), 'x'), 'a_b_.mp3');
  assert.equal(fileName(new Headers({ 'content-type': 'audio/wav' }), 'Meu: título?'), 'Meu_ título_.wav');
  assert.equal(fileName(new Headers(), ''), 'soundcloud.mp3');
});

test('baixa o arquivo original para a raiz, sem sobrescrever', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kura-file-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const root = path.join(dir, 'root');
  await fs.mkdir(root);
  const run = () => downloadFile({
    url: 'https://cf-media.sndcdn.com/a', title: 'T', root, tmp: path.join(dir, 'tmp'),
    fetcher: async () => reply('conteudo', { 'content-disposition': 'attachment; filename="a.wav"', 'content-length': '8' }),
  }).done;
  assert.deepEqual(await run(), { added: ['a.wav'], skipped: [] });
  assert.equal(await fs.readFile(path.join(root, 'a.wav'), 'utf8'), 'conteudo');
  assert.deepEqual(await run(), { added: [], skipped: ['a.wav'] });
  assert.deepEqual(await fs.readdir(path.join(dir, 'tmp')), []);
});

test('arquivo original: recusa outro servidor e erro de resposta', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kura-file-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const args = { title: 'T', root: dir, tmp: path.join(dir, 'tmp') };
  await assert.rejects(downloadFile({ ...args, url: 'https://evil.example/a', fetcher: async () => assert.fail() }).done, /Endereço inválido/);
  await assert.rejects(downloadFile({ ...args, url: 'https://cf-media.sndcdn.com/a', fetcher: async () => ({ ok: false, status: 403, headers: new Headers(), body: null }) }).done, /403/);
});

test('lê os resultados da busca do YouTube e ignora linhas inválidas', () => {
  const out = [
    JSON.stringify({ id: 'abcdefghijk', title: 'Artista - Faixa', channel: 'Canal', duration: 245.6, thumbnails: [{ url: 'https://i.ytimg.com/a.jpg' }, { url: 'https://i.ytimg.com/b.jpg' }] }),
    'aviso que não é JSON',
    JSON.stringify({ id: 'curto', title: 'id inválido' }),
    JSON.stringify({ id: '12345678901', title: 'Sem canal', uploader: 'Quem enviou' }),
  ].join('\n');
  assert.deepEqual(parseSearch(out), [
    { id: 'abcdefghijk', title: 'Artista - Faixa', channel: 'Canal', duration: 246, thumb: 'https://i.ytimg.com/b.jpg', url: 'https://www.youtube.com/watch?v=abcdefghijk' },
    { id: '12345678901', title: 'Sem canal', channel: 'Quem enviou', duration: 0, thumb: '', url: 'https://www.youtube.com/watch?v=12345678901' },
  ]);
  assert.deepEqual(parseSearch(''), []);
});
