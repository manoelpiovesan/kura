import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSoundCloud, parseUser, trackPage } from '../src/main/soundcloud.js';

test('nome de usuário ou endereço do perfil', () => {
  assert.equal(parseUser(' https://soundcloud.com/meu-nome/likes '), 'meu-nome');
  assert.equal(parseUser('@dj_x'), 'dj_x');
  assert.throws(() => parseUser('nome com espaço'), /usuário/);
});

test('lista os likes, ignora playlists e renova a chave vencida', async () => {
  const id = 'a'.repeat(32);
  let expired = true;
  const { list } = createSoundCloud(async (url) => {
    const reply = (body, status = 200) => ({ ok: status < 300, status, json: async () => body, text: async () => body });
    if (url === 'https://soundcloud.com/') return reply('<script crossorigin src="https://a-v2.sndcdn.com/assets/1.js"></script>');
    if (url.includes('sndcdn')) return reply(`client_id:"${id}"`);
    if (expired) {
      expired = false;
      return reply({}, 401);
    }
    if (url.includes('/resolve')) return reply({ kind: 'user', id: 7 });
    return reply({
      collection: [
        { track: { id: 1, title: 'A', full_duration: 61400, permalink_url: 'https://soundcloud.com/x/a', policy: 'SNIP', user: { username: 'X' } } },
        { playlist: { id: 2 } },
      ],
      next_href: 'https://api-v2.soundcloud.com/users/7/likes?offset=z',
    });
  });
  const page = await list('alguem', 'likes');
  assert.deepEqual(page.tracks, [{ id: 1, title: 'A', artist: 'X', duration: 61, thumb: '', url: 'https://soundcloud.com/x/a', preview: true, file: false, buy: null }]);
  assert.match(page.next, /offset=z/);
  await assert.rejects(list('alguem', 'likes', 'https://evil.example/x'), /Endereço inválido/);
});

const fake = (routes) => async (url) => {
  const reply = (body, status = 200) => ({ ok: status < 300, status, json: async () => body, text: async () => body });
  if (url === 'https://soundcloud.com/') return reply('<script src="https://a-v2.sndcdn.com/assets/1.js"></script>');
  if (url.includes('a-v2.sndcdn')) return reply(`client_id:"${'b'.repeat(32)}"`);
  for (const [part, body] of Object.entries(routes)) if (url.includes(part)) return reply(body);
  return reply({}, 404);
};

test('músicas enviadas: arquivo original e link de compra aparecem', async () => {
  const { list } = createSoundCloud(fake({
    '/resolve': { kind: 'user', id: 9 },
    '/users/9/tracks': {
      collection: [
        { id: 1, title: 'Livre', permalink_url: 'https://soundcloud.com/x/livre', downloadable: true, has_downloads_left: true, user: { username: 'X' } },
        { id: 2, title: 'Esgotada', permalink_url: 'https://soundcloud.com/x/esgotada', downloadable: true, has_downloads_left: false },
        { id: 3, title: 'Gate', permalink_url: 'https://soundcloud.com/x/gate', purchase_url: 'https://www.hypeddit.com/abc', purchase_title: 'Free Download' },
        { id: 4, title: 'Loja', permalink_url: 'https://soundcloud.com/x/loja', purchase_url: 'https://label.bandcamp.com/track/a' },
        { id: 5, title: 'Estranho', permalink_url: 'https://soundcloud.com/x/estranho', purchase_url: 'javascript:alert(1)' },
        { id: 6, title: 'Bloqueada', permalink_url: 'https://soundcloud.com/x/b', policy: 'BLOCK' },
      ],
      next_href: null,
    },
  }));
  const { tracks, next } = await list('alguem', 'uploads');
  assert.equal(next, null);
  assert.deepEqual(tracks.map((t) => t.id), [1, 2, 3, 4, 5]);
  assert.deepEqual(tracks.map((t) => t.file), [true, false, false, false, false]);
  assert.deepEqual(tracks[2].buy, { url: 'https://www.hypeddit.com/abc', name: 'Hypeddit', kind: 'gate', title: 'Free Download' });
  assert.equal(tracks[3].buy.kind, 'store');
  assert.equal(tracks[3].buy.name, 'Bandcamp');
  assert.equal(tracks[4].buy, null);
});

test('endereço do arquivo original só vale em sndcdn.com e soundcloud.com', async () => {
  const redirect = (redirectUri) => createSoundCloud(fake({ '/tracks/5/download': { redirectUri } })).original(5);
  assert.equal(await redirect('https://cf-media.sndcdn.com/abc?x=1'), 'https://cf-media.sndcdn.com/abc?x=1');
  for (const bad of ['https://evil.example/a', 'http://cf-media.sndcdn.com/a', 'https://sndcdn.com.evil.example/a', undefined]) {
    await assert.rejects(redirect(bad), /arquivo original/, String(bad));
  }
  await assert.rejects(createSoundCloud(fake({})).original(5), /Não encontrado|não/i);
  await assert.rejects(createSoundCloud(fake({})).original('5'), /Endereço inválido/);
});

test('arquivo original sem login do SoundCloud: avisa que precisa de conta', async () => {
  const id = 'a'.repeat(32);
  const sc = createSoundCloud(async (url) => {
    const reply = (body, status = 200) => ({ ok: status < 300, status, json: async () => body, text: async () => body });
    if (url === 'https://soundcloud.com/') return reply('<script src="https://a-v2.sndcdn.com/assets/1.js"></script>');
    if (url.includes('sndcdn')) return reply(`client_id:"${id}"`);
    return reply({}, 401);
  });
  await assert.rejects(sc.original(5), (err) => err.login === true && /conta/.test(err.message));
});

test('a janela de login só abre páginas do SoundCloud', () => {
  assert.equal(trackPage('https://soundcloud.com/a/b'), 'https://soundcloud.com/a/b');
  for (const bad of ['http://soundcloud.com/a', 'https://soundcloud.com.evil.example/a', 'file:///c:/x', '', undefined]) {
    assert.throws(() => trackPage(bad), /Endereço inválido/, String(bad));
  }
});
