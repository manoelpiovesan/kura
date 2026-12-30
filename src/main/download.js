// Baixa do YouTube, do SoundCloud e do Bandcamp com o yt-dlp instalado no computador.
import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { t } from '../shared/i18n/index.js';
import { moveFile, UserError } from './library.js';

const HOSTS = ['youtube.com', 'youtu.be', 'soundcloud.com', 'bandcamp.com'];

/** Aceita só endereços do YouTube, do SoundCloud e do Bandcamp. */
export function checkUrl(raw) {
  const text = String(raw ?? '').trim();
  let url;
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    throw new UserError(t('error.badLink'));
  }
  const host = url.hostname.toLowerCase();
  if (!HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) throw new UserError(t('error.badLink'));
  return url.href;
}

/** Procura um programa no PATH e em ~/.local/bin, onde o pipx instala. */
export async function findProgram(name, env = process.env, home = os.homedir()) {
  const file = process.platform === 'win32' ? `${name}.exe` : name;
  const dirs = [...(env.PATH ?? env.Path ?? '').split(path.delimiter), path.join(home, '.local', 'bin')];
  for (const dir of dirs.filter(Boolean)) {
    const full = path.join(dir, file);
    try {
      await fs.access(full, fs.constants.X_OK);
      return full;
    } catch {
      // tenta a próxima pasta
    }
  }
  return null;
}

export function ytDlpArgs(url, dir, jsRuntime) {
  return [
    '--ignore-config', '--no-playlist', '--newline', '--windows-filenames',
    // Melhor áudio disponível. Se a origem já for MP3, ele é mantido sem recodificar.
    '-f', 'bestaudio/best', '-x', '--audio-format', 'mp3', '--audio-quality', '320K',
    '--embed-metadata', '--embed-thumbnail', '--convert-thumbnails', 'jpg',
    '--progress-template', 'download:KURA %(progress._percent_str)s',
    ...(jsRuntime ? ['--js-runtimes', `node:${jsRuntime}`] : []),
    '-P', dir, '-o', '%(title).150B.%(ext)s',
    '--', url,
  ];
}

/**
 * Baixa para uma pasta temporária e só então move os MP3 prontos para `root`, sem sobrescrever nada.
 * @returns {{ done: Promise<{added: string[], skipped: string[]}>, cancel: () => void }}
 */
export function download({ url, root, tmp, jsRuntime, onProgress }) {
  let child;
  let cancelled = false;
  const cancel = () => {
    cancelled = true;
    if (!child?.pid) return;
    try {
      // Fora do Windows encerra o grupo inteiro, incluindo o ffmpeg.
      if (process.platform === 'win32') child.kill();
      else process.kill(-child.pid);
    } catch {
      // já terminou
    }
  };

  const run = async () => {
    const address = checkUrl(url);
    const [program, ffmpeg] = await Promise.all([findProgram('yt-dlp'), findProgram('ffmpeg')]);
    if (!program || !ffmpeg) throw new UserError(t('error.install', { programs: [!program && 'yt-dlp', !ffmpeg && 'ffmpeg'].filter(Boolean).join(t('error.and')) }));

    await fs.mkdir(tmp, { recursive: true });
    const dir = await fs.mkdtemp(path.join(tmp, 'd-'));
    try {
      if (cancelled) throw new UserError(t('error.downloadCancelled'));
      let error = '';
      const code = await new Promise((resolve, reject) => {
        child = spawn(program, ytDlpArgs(address, dir, jsRuntime), {
          detached: process.platform !== 'win32',
          windowsHide: true,
          // Faz o executável do Electron se comportar como Node, que o yt-dlp usa no YouTube.
          env: jsRuntime ? { ...process.env, ELECTRON_RUN_AS_NODE: '1' } : process.env,
        });
        child.stdout.setEncoding('utf8').on('data', (text) => {
          const percent = [...text.matchAll(/KURA\s+([\d.]+)%/g)].pop();
          if (percent) onProgress?.(Number(percent[1]));
        });
        child.stderr.setEncoding('utf8').on('data', (text) => { error = (error + text).slice(-4000); });
        child.on('error', reject);
        child.on('close', resolve);
      });
      if (cancelled) throw new UserError(t('error.downloadCancelled'));

      const files = (await fs.readdir(dir)).filter((f) => f.toLowerCase().endsWith('.mp3'));
      if (!files.length) {
        const reason = error.split('\n').filter((l) => l.startsWith('ERROR:')).pop()?.slice(7).trim();
        throw new UserError(t('error.downloadFailed', { reason: reason ?? t('error.ytdlpCode', { code: String(code) }) }));
      }
      const added = [];
      const skipped = [];
      for (const name of files) {
        try {
          await moveFile(path.join(dir, name), path.join(root, name));
          added.push(name);
        } catch (err) {
          if (!(err instanceof UserError)) throw err;
          skipped.push(name);
        }
      }
      return { added, skipped };
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  };

  return { done: run(), cancel };
}

const AUDIO_EXTENSIONS = { 'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav', 'audio/flac': 'flac', 'audio/x-flac': 'flac', 'audio/aiff': 'aiff', 'audio/x-aiff': 'aiff', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/ogg': 'ogg' };

/** Nome do arquivo que o servidor indicou, sem pastas nem caracteres que o Windows não aceita. */
export function fileName(headers, title) {
  const disposition = headers.get('content-disposition') ?? '';
  const encoded = disposition.match(/filename\*\s*=\s*UTF-8''([^;]+)/i)?.[1];
  let name = '';
  try {
    name = encoded ? decodeURIComponent(encoded) : disposition.match(/filename\s*=\s*"?([^";]+)"?/i)?.[1] ?? '';
  } catch {
    name = '';
  }
  const clean = (text) => text.replace(/\\/g, '/').split('/').pop().replace(/[<>:"|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, '').trim().slice(0, 180);
  name = clean(name);
  if (name && path.extname(name)) return name;
  const type = (headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  return `${name || clean(title) || 'soundcloud'}.${AUDIO_EXTENSIONS[type] ?? 'mp3'}`;
}

/**
 * Baixa um arquivo de áudio direto (o original que o artista liberou), sem converter.
 * Segue o mesmo caminho do `download`: pasta temporária e depois `root`, sem sobrescrever nada.
 */
export function downloadFile({ url, title, root, tmp, onProgress, fetcher = fetch }) {
  const abort = new AbortController();
  const cancel = () => abort.abort();

  const run = async () => {
    const address = new URL(url);
    if (address.protocol !== 'https:' || !/(^|\.)(sndcdn|soundcloud)\.com$/i.test(address.hostname)) throw new UserError(t('error.badAddress'));
    await fs.mkdir(tmp, { recursive: true });
    const dir = await fs.mkdtemp(path.join(tmp, 'd-'));
    try {
      let response;
      try {
        response = await fetcher(address, { signal: abort.signal });
      } catch (err) {
        if (abort.signal.aborted) throw new UserError(t('error.downloadCancelled'));
        throw new UserError(t('error.downloadFailed', { reason: err.message }));
      }
      if (!response.ok || !response.body) throw new UserError(t('error.downloadFailed', { reason: `HTTP ${response.status}` }));
      const name = fileName(response.headers, title);
      const total = Number(response.headers.get('content-length')) || 0;
      let received = 0;
      const count = new Transform({
        transform(chunk, _enc, done) {
          received += chunk.length;
          if (total) onProgress?.(Math.min(100, (received / total) * 100));
          done(null, chunk);
        },
      });
      try {
        await pipeline(Readable.fromWeb(response.body), count, createWriteStream(path.join(dir, name)), { signal: abort.signal });
      } catch (err) {
        if (abort.signal.aborted) throw new UserError(t('error.downloadCancelled'));
        throw new UserError(t('error.downloadFailed', { reason: err.message }));
      }
      try {
        await moveFile(path.join(dir, name), path.join(root, name));
        return { added: [name], skipped: [] };
      } catch (err) {
        if (!(err instanceof UserError)) throw err;
        return { added: [], skipped: [name] };
      }
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  };

  return { done: run(), cancel };
}

/** Lê a saída de `yt-dlp --flat-playlist --dump-json`: um JSON por linha. */
export function parseSearch(stdout) {
  const results = [];
  for (const line of String(stdout).split('\n')) {
    let item;
    try {
      item = JSON.parse(line);
    } catch {
      continue;
    }
    if (!/^[\w-]{11}$/.test(item?.id ?? '')) continue;
    results.push({
      id: item.id,
      title: String(item.title ?? ''),
      channel: String(item.channel ?? item.uploader ?? ''),
      duration: Math.round(Number(item.duration) || 0),
      thumb: String(item.thumbnails?.at(-1)?.url ?? ''),
      url: `https://www.youtube.com/watch?v=${item.id}`,
    });
  }
  return results;
}

/** Procura no YouTube pelo yt-dlp, sem baixar nada. */
export async function searchYoutube(query, count = 8) {
  const text = String(query ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
  if (!text) throw new UserError(t('error.badLink'));
  const program = await findProgram('yt-dlp');
  if (!program) throw new UserError(t('error.install', { programs: 'yt-dlp' }));
  return new Promise((resolve, reject) => {
    // "ytsearchN:" vem na frente, então o texto nunca é lido como opção.
    const child = spawn(program, ['--ignore-config', '--flat-playlist', '--dump-json', '--no-warnings', `ytsearch${count}:${text}`], { windowsHide: true, timeout: 40000 });
    let out = '';
    let error = '';
    child.stdout.setEncoding('utf8').on('data', (chunk) => { out += chunk; });
    child.stderr.setEncoding('utf8').on('data', (chunk) => { error = (error + chunk).slice(-4000); });
    child.on('error', reject);
    child.on('close', (code) => {
      const results = parseSearch(out);
      if (results.length || !code) return resolve(results);
      const reason = error.split('\n').filter((l) => l.startsWith('ERROR:')).pop()?.slice(7).trim();
      reject(new UserError(t('error.downloadFailed', { reason: reason ?? t('error.ytdlpCode', { code: String(code) }) })));
    });
  });
}
