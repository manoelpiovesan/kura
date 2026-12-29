import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { DICTIONARIES, LANGUAGES, setLanguage, suggestLanguage, t } from '../src/shared/i18n/index.js';

const holes = (text) => [...text.matchAll(/\{\w+\}/g)].map((m) => m[0]).sort();
const forms = (entry) => (typeof entry === 'string' ? { text: entry } : entry);

test('os três idiomas têm as mesmas chaves, formas e parâmetros', () => {
  const { pt, ...others } = DICTIONARIES;
  assert.deepEqual(Object.keys(DICTIONARIES).sort(), Object.keys(LANGUAGES).sort());
  for (const [language, dictionary] of Object.entries(others)) {
    assert.deepEqual(Object.keys(dictionary).sort(), Object.keys(pt).sort(), language);
    for (const [key, entry] of Object.entries(dictionary)) {
      assert.deepEqual(Object.keys(forms(entry)), Object.keys(forms(pt[key])), `${language} ${key}`);
      for (const [form, text] of Object.entries(forms(entry))) {
        assert.ok(text.trim(), `${language} ${key} está vazio`);
        assert.deepEqual(holes(text), holes(forms(pt[key])[form]), `${language} ${key}`);
      }
    }
  }
});

test('toda chave usada no código existe', async () => {
  const src = path.join(import.meta.dirname, '..', 'src');
  for (const file of await fs.readdir(src, { recursive: true })) {
    if (!/\.(js|ts|tsx)$/.test(file) || file.startsWith('shared')) continue;
    const code = await fs.readFile(path.join(src, file), 'utf8');
    for (const [, key] of code.matchAll(/\b(?:t|tr)\(\s*['"]([\w.]+)['"]/g)) assert.ok(Object.hasOwn(DICTIONARIES.pt, key), `${file}: ${key}`);
  }
});

test('plurais, números e sugestão de idioma', (context) => {
  context.after(() => setLanguage('pt'));
  assert.equal(t('count.tracks', { n: 1 }), '1 música');
  assert.equal(t('count.tracks', { n: 1500 }), '1.500 músicas');
  setLanguage('en');
  assert.equal(t('count.tracks', { n: 1500 }), '1,500 tracks');
  setLanguage('es');
  assert.equal(t('skip.rate', { n: 176.4 }), '176,4 kHz es demasiado para un CDJ');
  setLanguage('xx'); // idioma desconhecido não troca nada
  assert.equal(t('common.close'), 'Cerrar');
  assert.deepEqual(['pt-BR', 'es-419', 'en-GB', 'de', ''].map(suggestLanguage), ['pt', 'es', 'en', 'en', 'en']);
});
