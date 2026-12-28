import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cleanName } from '../src/renderer/lib/clean.js';

test('tira os avisos de free download e preserva o resto', () => {
  for (const [from, to] of [
    ['Artista - Faixa [FREE DOWNLOAD]', 'Artista - Faixa'],
    ['Faixa (Free DL)', 'Faixa'],
    ['Faixa (JNZO edit - FREE DOWNLOAD)', 'Faixa (JNZO edit)'],
    ['Faixa - Free Download', 'Faixa'],
    ['FREE DL | Artista - Faixa (Edit)', 'Artista - Faixa (Edit)'],
    ['Faixa **FREE DOWNLOAD**', 'Faixa'],
    ['Faixa_free_download', 'Faixa'],
    ['Freedom (Download Mix)', 'Freedom (Download Mix)'],
    ['Free', 'Free'],
    ['Free Download', 'Free Download'],
  ]) assert.equal(cleanName(from), to, from);
});
