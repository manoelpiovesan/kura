import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSoundCloud, parseUser } from '../src/main/soundcloud.js';

test('nome de usuário ou endereço do perfil', () => {
  assert.equal(parseUser(' https://soundcloud.com/meu-nome/likes '), 'meu-nome');
  assert.equal(parseUser('@dj_x'), 'dj_x');
  assert.throws(() => parseUser('nome com espaço'), /usuário/);
});

test('lista os likes, ignora playlists e renova a chave vencida', async () => {
  const id = 'a'.repeat(32);
  let expired = true;
  const likes = createSoundCloud(async (url) => {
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
  const page = await likes('alguem');
  assert.deepEqual(page.tracks, [{ id: 1, title: 'A', artist: 'X', duration: 61, thumb: '', url: 'https://soundcloud.com/x/a', preview: true }]);
  assert.match(page.next, /offset=z/);
  await assert.rejects(likes('alguem', 'https://evil.example/x'), /Endereço inválido/);
});
