// Baixa do YouTube e do SoundCloud com o yt-dlp instalado no computador.
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { t } from '../shared/i18n/index.js';
import { moveFile, UserError } from './library.js';

const HOSTS = ['youtube.com', 'youtu.be', 'soundcloud.com'];

/** Aceita só endereços do YouTube e do SoundCloud. */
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
