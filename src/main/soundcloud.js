// Likes e músicas enviadas (públicos) do SoundCloud, pela mesma API que o site deles usa (não é uma API oficial).
import { t } from '../shared/i18n/index.js';
import { classifyLink } from '../shared/links.js';
import { UserError } from './library.js';

const API = 'https://api-v2.soundcloud.com';

/** Aceita o nome de usuário ou o endereço do perfil. */
export function parseUser(raw) {
  const name = String(raw ?? '').trim()
    .replace(/^(https?:\/\/)?((www|m)\.)?soundcloud\.com\//i, '')
    .replace(/^@/, '')
    .split(/[/?#]/)[0];
  if (!/^[\w-]{1,100}$/.test(name)) throw new UserError(t('error.soundcloudUser'));
  return name;
}

const buy = (track) => {
  const link = track.purchase_url ? classifyLink(track.purchase_url) : null;
  return link && { ...link, title: track.purchase_title ?? '' };
};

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
    // O artista liberou o arquivo original para baixar.
    file: track.downloadable === true && track.has_downloads_left !== false,
    // Link de compra ou de download grátis que o artista colocou na música.
    buy: buy(track),
  };
}

/** Página de uma música no SoundCloud (a única que a janela de login abre); lança erro para outro endereço. */
export function trackPage(address) {
  let url;
  try {
    url = new URL(String(address ?? ''));
  } catch {
    throw new UserError(t('error.badAddress'));
  }
  if (url.protocol !== 'https:' || !/^(www\.)?soundcloud\.com$/i.test(url.hostname)) throw new UserError(t('error.badAddress'));
  return url.href;
}

export function createSoundCloud(fetcher = fetch) {
  let clientId;

  const get = async (url) => {
    try {
      return await fetcher(url, { signal: AbortSignal.timeout(20000) });
    } catch {
      throw new UserError(t('error.soundcloudOffline'));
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
    throw new UserError(t('error.soundcloudChanged'));
  };

  const api = async (address) => {
    const url = new URL(address);
    if (url.origin !== API) throw new UserError(t('error.badAddress'));
    for (let attempt = 0; ; attempt++) {
      clientId ??= await findClientId();
      url.searchParams.set('client_id', clientId);
      const response = await get(url.href);
      if (response.ok) return response.json();
      if (response.status === 401 && !attempt) {
        clientId = undefined;
        continue;
      }
      if (response.status === 404) throw new UserError(t('error.soundcloudNotFound'));
      throw Object.assign(new UserError(t('error.soundcloudRefused', { status: String(response.status) })), { status: response.status });
    }
  };

  /** Uma página de likes ou das músicas enviadas. `next` é o valor devolvido pela página anterior. */
  async function list(user, source, next) {
    let address = next;
    if (!address) {
      const profile = await api(`${API}/resolve?url=${encodeURIComponent(`https://soundcloud.com/${parseUser(user)}`)}`);
      if (profile.kind !== 'user') throw new UserError(t('error.soundcloudNotFound'));
      address = `${API}/users/${profile.id}/${source === 'uploads' ? 'tracks' : 'likes'}?limit=50&linked_partitioning=1`;
    }
    const page = await api(address);
    // Os likes vêm como { track }; as músicas enviadas vêm soltas.
    const items = (page.collection ?? []).map((item) => (source === 'uploads' ? { track: item } : item));
    return { tracks: items.map(toTrack).filter(Boolean), next: page.next_href ?? null };
  }

  /** Endereço temporário do arquivo original, quando o artista o liberou. */
  async function original(id) {
    if (!Number.isSafeInteger(id)) throw new UserError(t('error.badAddress'));
    let reply;
    try {
      reply = await api(`${API}/tracks/${id}/download`);
    } catch (err) {
      // O arquivo original só é liberado para quem entrou numa conta do SoundCloud.
      if (err.status === 401) throw Object.assign(new UserError(t('error.originalLogin')), { login: true });
      throw err;
    }
    let url;
    try {
      url = new URL(reply.redirectUri);
    } catch {
      throw new UserError(t('error.originalUnavailable'));
    }
    if (url.protocol !== 'https:' || !/(^|\.)(sndcdn|soundcloud)\.com$/i.test(url.hostname)) throw new UserError(t('error.originalUnavailable'));
    return url.href;
  }

  return { list, original };
}
