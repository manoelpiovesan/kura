// Likes públicos do SoundCloud, pela mesma API que o site deles usa (não é uma API oficial).
import { UserError } from './library.js';

const API = 'https://api-v2.soundcloud.com';

/** Aceita o nome de usuário ou o endereço do perfil. */
export function parseUser(raw) {
  const name = String(raw ?? '').trim()
    .replace(/^(https?:\/\/)?((www|m)\.)?soundcloud\.com\//i, '')
    .replace(/^@/, '')
    .split(/[/?#]/)[0];
  if (!/^[\w-]{1,100}$/.test(name)) throw new UserError('Digite seu nome de usuário do SoundCloud, como aparece no endereço do perfil.');
  return name;
}

export function toTrack({ track }) {
  if (!track?.permalink_url || track.policy === 'BLOCK') return null;
  return {
    id: track.id,
    title: track.title ?? '',
    artist: track.user?.username ?? '',
    duration: Math.round((track.full_duration ?? track.duration ?? 0) / 1000),
    thumb: track.artwork_url ?? track.user?.avatar_url ?? '',
    url: track.permalink_url,
    // "SNIP": o SoundCloud só libera um trecho de 30 segundos.
    preview: track.policy === 'SNIP',
  };
}

export function createSoundCloud(fetcher = fetch) {
  let clientId;

  const get = async (url) => {
    try {
      return await fetcher(url, { signal: AbortSignal.timeout(20000) });
    } catch {
      throw new UserError('Sem resposta do SoundCloud. Confira sua internet.');
    }
  };

  /** A chave pública fica nos scripts do próprio site e muda de tempos em tempos. */
  const findClientId = async () => {
    const html = await (await get('https://soundcloud.com/')).text();
    const scripts = [...html.matchAll(/<script[^>]+src="(https:\/\/a-v2\.sndcdn\.com\/[^"]+)"/g)].map((m) => m[1]);
    for (const src of scripts.reverse()) {
      const found = (await (await get(src)).text()).match(/client_id\s*:\s*"([0-9a-zA-Z]{32})"/);
      if (found) return found[1];
    }
    throw new UserError('Não consegui acessar o SoundCloud. O site pode ter mudado.');
  };

  const api = async (address) => {
    const url = new URL(address);
    if (url.origin !== API) throw new UserError('Endereço inválido.');
    for (let attempt = 0; ; attempt++) {
      clientId ??= await findClientId();
      url.searchParams.set('client_id', clientId);
      const response = await get(url.href);
      if (response.ok) return response.json();
      if (response.status === 401 && !attempt) {
        clientId = undefined;
        continue;
      }
      if (response.status === 404) throw new UserError('Usuário não encontrado no SoundCloud.');
      throw new UserError(`O SoundCloud recusou o pedido (${response.status}). Tente mais tarde.`);
    }
  };

  /** Uma página de likes. `next` é o valor devolvido pela página anterior. */
  return async function likes(user, next) {
    let address = next;
    if (!address) {
      const profile = await api(`${API}/resolve?url=${encodeURIComponent(`https://soundcloud.com/${parseUser(user)}`)}`);
      if (profile.kind !== 'user') throw new UserError('Usuário não encontrado no SoundCloud.');
      address = `${API}/users/${profile.id}/likes?limit=50&linked_partitioning=1`;
    }
    const page = await api(address);
    return { tracks: (page.collection ?? []).map(toTrack).filter(Boolean), next: page.next_href ?? null };
  };
}
