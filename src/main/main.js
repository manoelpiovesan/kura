import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, protocol, shell } from 'electron';
import { createHash } from 'node:crypto';
import { watch } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { download } from './download.js';
import { Library, UserError } from './library.js';
import { serveAudio } from './media.js';
import { BUCKETS } from './pcm.js';
import { createSoundCloud, parseUser } from './soundcloud.js';
import { JsonStore } from './store.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const renderer = path.join(here, '../../out');

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

// Pasta com o primeiro nome do app, mantida para não perder as anotações já feitas.
if (!app.commandLine.hasSwitch('user-data-dir')) app.setPath('userData', path.join(app.getPath('appData'), 'my-collection'));

if (!app.requestSingleInstanceLock()) app.exit();

const data = (...p) => path.join(app.getPath('userData'), ...p);
let config;
let notes;
let cache;
let library;
let downloading;
const soundcloudLikes = createSoundCloud();
let win;

const send = (channel, payload) => {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
};

// ---- Worker ----

const pending = new Map();
let jobId = 0;
let worker;

function startWorker() {
  worker = new Worker(new URL('./worker.js', import.meta.url));
  worker.on('message', ({ id, result, error }) => {
    const p = pending.get(id);
    pending.delete(id);
    if (error) p?.reject(new Error(error));
    else p?.resolve(result);
  });
  worker.on('error', (err) => {
    for (const p of pending.values()) p.reject(err);
    pending.clear();
    startWorker();
  });
}

const run = (job, file) => new Promise((resolve, reject) => {
  const id = ++jobId;
  pending.set(id, { resolve, reject });
  worker.postMessage({ id, job, file });
});

// ---- Metadados (título, artista, duração), com cache ----

// A chave não inclui a pasta, então mover um arquivo não invalida o cache.
const cacheKey = (t) => `${t.size}:${Math.round(t.mtime)}:${t.file}`;
let metaRun = 0;

async function loadMeta() {
  const turn = ++metaRun;
  const ready = [];
  const todo = [];
  for (const t of library.tracks.values()) {
    const hit = cache.meta[cacheKey(t)];
    if (hit) ready.push({ id: t.id, ...hit });
    else todo.push(t);
  }
  if (ready.length) send('meta', ready);

  let batch = [];
  const flush = () => {
    if (batch.length) send('meta', batch);
    batch = [];
  };
  const timer = setInterval(flush, 250);
  const next = async () => {
    while (todo.length && turn === metaRun) {
      const t = todo.shift();
      const key = cacheKey(t);
      let meta;
      try {
        meta = await run('meta', library.abs(t.path));
      } catch {
        continue; // arquivo ilegível agora; tenta de novo na próxima varredura
      }
      cache.meta[key] = meta;
      cache.save();
      batch.push({ id: t.id, ...meta });
    }
  };
  await Promise.all([next(), next(), next(), next()]);
  clearInterval(timer);
  flush();
}

// ---- Observa mudanças feitas fora do app ----

let watchers = new Map();
let rescanTimer;

function queueRescan() {
  clearTimeout(rescanTimer);
  rescanTimer = setTimeout(() => refresh().catch(() => {}), 600);
}

function updateWatchers() {
  // No Windows um único observador recursivo basta e não trava as subpastas.
  const wanted = process.platform === 'win32' ? [library.root] : [...library.folders].map((f) => library.abs(f));
  const next = new Map();
  for (const dir of wanted) {
    let w = watchers.get(dir);
    watchers.delete(dir);
    if (!w) {
      try {
        w = watch(dir, { recursive: process.platform === 'win32' }, queueRescan);
        w.on('error', () => { w.close(); next.delete(dir); });
      } catch {
        continue; // sem observador: a varredura ao focar a janela cobre esse caso
      }
    }
    next.set(dir, w);
  }
  for (const w of watchers.values()) w.close();
  watchers = next;
}

async function refresh() {
  const changed = await library.scan();
  if (!changed) return;
  updateWatchers();
  publish();
}

function publish() {
  send('library', library.snapshot());
  loadMeta();
}

async function openRoot(root) {
  library = new Library(root, notes);
  await library.scan();
  updateWatchers();
}

// ---- Chamadas da interface ----

const peaksFile = (t) => data('peaks', createHash('sha1').update(cacheKey(t)).digest('hex'));

const methods = {
  init() {
    loadMeta();
    return { ...library.snapshot(), volume: config.volume, sort: config.sort, keyNotation: config.keyNotation };
  },
  setPreference(key, value) {
    if (key === 'keyNotation' && (value === 'camelot' || value === 'name')) config.keyNotation = value;
    if (key === 'volume' && Number.isFinite(value)) config.volume = Math.min(1, Math.max(0, value));
    if (key === 'sort' && typeof value?.key === 'string') config.sort = { key: value.key, dir: value.dir === -1 ? -1 : 1 };
    config.save();
  },
  async download(url) {
    if (downloading) throw new UserError('Já há um download em andamento.');
    downloading = download({
      url,
      root: library.root,
      tmp: data('downloads'),
      jsRuntime: process.execPath,
      onProgress: (percent) => send('download', percent),
    });
    try {
      const result = await downloading.done;
      await refresh();
      return result;
    } finally {
      downloading = null;
    }
  },
  cancelDownload: () => downloading?.cancel(),
  soundcloudUser: () => config.soundcloudUser,
  async soundcloudLikes(user, next) {
    const page = await soundcloudLikes(user, next);
    if (!next) {
      config.soundcloudUser = parseUser(user);
      config.save();
    }
    return page;
  },
  async editTrack(id, change) {
    await library.editTrack(id, change);
    publish();
  },
  setEnergy: (ids, energy) => library.setEnergy(ids, energy),
  setAnalysis: (id, grid) => library.setAnalysis(id, grid),
  editTags: (ids, change) => library.editTags(ids, change),
  renameTag(from, to) {
    library.renameTag(from, to);
    publish();
  },
  async createFolder(parent, name) {
    const rel = await library.createFolder(parent, name);
    updateWatchers();
    publish();
    return rel;
  },
  async moveTracks(ids, folder) {
    const result = await library.moveTracks(ids, folder);
    publish();
    return result;
  },
  async moveFolder(rel, change) {
    const to = await library.moveFolder(rel, change);
    updateWatchers();
    publish();
    return to;
  },
  async undo() {
    const result = await library.undo();
    updateWatchers();
    publish();
    return result;
  },
  revealTrack: (id) => shell.showItemInFolder(library.abs(library.track(id).path)),
  async revealFolder(rel) {
    if (!library.folders.has(rel)) throw new UserError('Pasta não encontrada.');
    const error = await shell.openPath(library.abs(rel));
    if (error) throw new UserError(error);
  },
  async chooseRoot() {
    const { filePaths } = await dialog.showOpenDialog(win, {
      title: 'Escolher a pasta de músicas',
      defaultPath: library.root,
      properties: ['openDirectory'],
    });
    if (!filePaths[0] || filePaths[0] === library.root) return false;
    await openRoot(filePaths[0]);
    config.root = filePaths[0];
    config.save();
    publish();
    return true;
  },
  async getPeaks(id) {
    const t = library.track(id);
    const file = peaksFile(t);
    const saved = await fs.readFile(file).catch(() => null);
    if (saved?.length === BUCKETS) return new Uint8Array(saved);
    const peaks = await run('peaks', library.abs(t.path));
    if (peaks) await savePeaks(file, peaks);
    return peaks;
  },
  async savePeaks(id, peaks) {
    if (!(peaks instanceof Uint8Array) || peaks.length !== BUCKETS) return;
    await savePeaks(peaksFile(library.track(id)), peaks);
  },
};

async function savePeaks(file, peaks) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, peaks);
}

ipcMain.handle('call', async (_event, method, args) => {
  try {
    if (!Object.hasOwn(methods, method)) throw new Error(`Método desconhecido: ${method}`);
    return { value: await methods[method](...args) };
  } catch (err) {
    if (!(err instanceof UserError)) console.error(method, err);
    return { error: err.message };
  }
});

// ---- Protocolo app:// ----

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' };
const CSP = "default-src 'self'; img-src 'self' data: https://*.sndcdn.com; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'";

// A Essentia (WASM) precisa de "eval". A permissão vale só para o worker de análise, sem rede.
const WORKER_CSP = "default-src 'none'; script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'; connect-src data:";

async function handle(request) {
  const [, area, ...rest] = decodeURIComponent(new URL(request.url).pathname).split('/');
  try {
    if (area === 'audio' || area === 'cover') {
      const id = Number(rest[0]);
      const current = () => library.abs(library.track(id).path);
      if (area === 'audio') return await serveAudio(current, library.track(id).ext, request.headers.get('range'));
      const cover = await run('cover', current());
      if (!cover || !/^image\//.test(cover.type)) return new Response(null, { status: 404 });
      return new Response(cover.data, { headers: { 'Content-Type': cover.type } });
    }
    const file = path.join(renderer, area, ...rest);
    if (!file.startsWith(renderer + path.sep)) return new Response(null, { status: 403 });
    return new Response(await fs.readFile(file), {
      headers: { 'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream', 'Content-Security-Policy': path.basename(file).startsWith('analysis.worker-') ? WORKER_CSP : CSP },
    });
  } catch {
    return new Response(null, { status: 404 });
  }
}

// ---- Janela ----

const overlay = () => ({
  color: '#00000000',
  symbolColor: nativeTheme.shouldUseDarkColors ? '#f5f5f7' : '#1d1d1f',
  height: 52,
});

function createWindow() {
  win = new BrowserWindow({
    width: 1240,
    height: 800,
    minWidth: 860,
    minHeight: 560,
    ...config.bounds,
    show: false,
    title: 'Kura',
    icon: path.join(here, '../../build/icon.png'),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1c1c1e' : '#ffffff',
    titleBarStyle: 'hidden',
    titleBarOverlay: overlay(),
    webPreferences: { preload: path.join(here, '../preload.cjs'), sandbox: true, contextIsolation: true },
  });
  if (config.maximized) win.maximize();
  win.once('ready-to-show', () => win.show());
  win.on('focus', queueRescan);
  win.on('close', () => {
    config.bounds = win.getNormalBounds();
    config.maximized = win.isMaximized();
    config.save();
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.loadURL('app://local/index.html');
}

app.on('second-instance', () => {
  if (win?.isMinimized()) win.restore();
  win?.focus();
});
app.on('window-all-closed', () => app.quit());
app.on('will-quit', () => {
  downloading?.cancel();
  for (const s of [config, notes, cache]) s?.flush();
});
nativeTheme.on('updated', () => win?.setTitleBarOverlay?.(overlay()));

// Sem "await" no topo do módulo: o Electron só fica pronto depois que ele termina de carregar.
app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);
  config = new JsonStore(data('config.json'), { root: '', volume: 1, sort: { key: 'title', dir: 1 }, keyNotation: 'camelot', soundcloudUser: '', bounds: {}, maximized: false });
  notes = new JsonStore(data('library.json'), { annotations: {} });
  cache = new JsonStore(data('cache.json'), { meta: {} });
  notes.onError = (err) => send('error', `Não foi possível salvar suas anotações: ${err.message}`);
  startWorker();
  protocol.handle('app', handle);
  await openRoot(config.root || app.getPath('music'));
  createWindow();
});
