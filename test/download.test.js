import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { checkUrl, download, ytDlpArgs } from '../src/main/download.js';

test('só aceita links do YouTube e do SoundCloud', () => {
  assert.equal(checkUrl(' youtu.be/abc '), 'https://youtu.be/abc');
  assert.ok(checkUrl('https://music.youtube.com/watch?v=a'));
  assert.ok(checkUrl('https://on.soundcloud.com/xyz'));
  for (const bad of ['', 'https://example.com/a', 'https://youtube.com.evil.com/a', '--exec=rm', 'file:///etc/passwd']) {
    assert.throws(() => checkUrl(bad), /YouTube ou do SoundCloud/, bad);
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
