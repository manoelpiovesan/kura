import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classifyLink } from '../src/shared/links.js';

test('distingue download grátis com gate, loja e outros links', () => {
  const kinds = (url) => { const l = classifyLink(url); return l && [l.name, l.kind]; };
  assert.deepEqual(kinds('https://hypeddit.com/x/y'), ['Hypeddit', 'gate']);
  assert.deepEqual(kinds('https://www.droploud.com/a'), ['Droploud', 'gate']);
  assert.deepEqual(kinds('https://www.beatport.com/track/a/1'), ['Beatport', 'store']);
  assert.deepEqual(kinds('https://artista.bandcamp.com/track/a'), ['Bandcamp', 'store']);
  assert.deepEqual(kinds('https://exemplo.org/a'), ['exemplo.org', 'other']);
});

test('um endereço parecido não é confundido com o site', () => {
  assert.deepEqual(classifyLink('https://hypeddit.com.evil.example/a').kind, 'other');
  assert.deepEqual(classifyLink('https://evilbeatport.com/a').kind, 'other');
});

test('só links http(s) viram botão', () => {
  for (const bad of ['javascript:alert(1)', 'file:///etc/passwd', 'ftp://a.com/x', 'não é link', '']) assert.equal(classifyLink(bad), null, bad);
});
