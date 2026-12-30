import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, nativeTheme, protocol, session, shell } from 'electron';
import { createHash } from 'node:crypto';
import { watch } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { camelot } from '../renderer/lib/camelot.js';
import { isLanguage, setLanguage, t } from '../shared/i18n/index.js';
import { cleanHidden } from '../shared/columns.js';
import { loadConfig, remember, startLanguage } from './config.js';
import { download, downloadFile, searchYoutube } from './download.js';
import { ejectDrive, listDrives } from './drives.js';
import { captureDownloads, gateUrl } from './gate.js';
import { UsbExport } from './export.js';
import { Library, UserError } from './library.js';
import { serveAudio } from './media.js';
import { BUCKETS } from './pcm.js';
import { deleteAppData } from './reset.js';
import { classifyLink } from '../shared/links.js';
import { createSoundCloud, parseUser, trackPage } from './soundcloud.js';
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
let usb; // exportação em andamento
let askLanguage; // primeira abertura: ainda não há idioma salvo
let resetting = false; // excluindo os dados: nada mais é gravado
const soundcloud = createSoundCloud();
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

async function metaOf(t) {
  const key = cacheKey(t);
  cache.meta[key] ??= await run('meta', library.abs(t.path));
  return cache.meta[key];
}

// ---- Pendrive ----

/** Capa quadrada nos dois tamanhos que os CDJs usam. */
async function thumbs(t) {
  const cover = await run('cover', library.abs(t.path));
  const image = cover ? nativeImage.createFromBuffer(Buffer.from(cover.data)) : null;
  if (!image || image.isEmpty()) return null;
  const { width, height } = image.getSize();
  const side = Math.min(width, height);
  const square = image.crop({ x: (width - side) >> 1, y: (height - side) >> 1, width: side, height: side });
  const jpeg = (size) => square.resize({ width: size, height: size, quality: 'best' }).toJPEG(90);
  return { small: jpeg(80), large: jpeg(240) };
}

async function openDrive(root) {
  const drive = (await listDrives()).find((d) => d.root === root);
  if (!drive) throw new UserError(t('error.driveGone'));
  if (!drive.readable) throw new UserError(t('error.driveFormat'));
  return new UsbExport({
    root, library, metaOf, thumbs,
    onProgress: (bytes) => send('export', bytes),
    keyName: (key) => (config.keyNotation === 'camelot' ? camelot(key)?.code : key) ?? '',
    free: async () => (await fs.statfs(root).then((s) => s.bavail * s.bsize)),
  });
}

/** Erros do pendrive explicados; os demais seguem como estão. */
const onDrive = async (work) => {
  try {
    return await work();
  } catch (err) {
    if (err.code === 'ENOSPC') throw new UserError(t('error.driveFull'));
    if (err.code === 'EROFS' || err.code === 'EACCES' || err.code === 'EPERM') throw new UserError(t('error.driveProtected'));
    if (err.code === 'EIO' || err.code === 'ENODEV' || err.code === 'ENXIO') throw new UserError(t('error.driveBroken'));
    throw err;
  }
};
const activeExport = () => {
  if (!usb) throw new UserError(t('error.noExport'));
  return usb;
};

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

let gateMark = ''; // música do SoundCloud que abriu a janela do gate, para marcá-la como baixada

/** Janela do site de download grátis. O que ela baixar vai para a pasta raiz. */
function openGate(address, mark) {
  gateMark = mark;
  const partition = 'persist:gate'; // sessão separada: o login nesses sites não se mistura com o app
  const ses = session.fromPartition(partition);
  if (!ses.kuraGate) {
    ses.kuraGate = true;
    ses.setPermissionRequestHandler((_contents, _permission, allow) => allow(false));
    captureDownloads(ses, {
      root: () => library.root,
      tmp: data('downloads'),
      report: (result) => {
        if (result.added?.length) refresh().catch(() => {});
        // Barra de progresso no ícone da barra de tarefas; some quando o download termina.
        win?.setProgressBar(result.progress === undefined ? -1 : result.progress / 100);
        send('gate', { ...result, mark: gateMark });
      },
    });
  }
  const webPreferences = { partition, sandbox: true, contextIsolation: true, nodeIntegration: false };
  const gate = new BrowserWindow({ parent: win, width: 1040, height: 780, title: 'Kura', autoHideMenuBar: true, webPreferences });
  gate.removeMenu();
  // Os passos abrem janelas de login (SoundCloud, Spotify...): só http(s), na mesma sessão e sem acesso ao app.
  gate.webContents.setWindowOpenHandler(({ url }) => (/^https?:/i.test(url)
    ? { action: 'allow', overrideBrowserWindowOptions: { parent: gate, autoHideMenuBar: true, webPreferences } }
    : { action: 'deny' }));
  gate.webContents.on('will-navigate', (event, url) => { if (!/^https?:/i.test(url)) event.preventDefault(); });
  gate.loadURL(address).catch(() => {});
}

/** Andamento do download: vai para a tela e para o ícone na barra de tarefas. */
function progress(percent) {
  send('download', percent);
  win?.setProgressBar(percent / 100);
}

/** Só um download por vez; `start` devolve { done, cancel }. */
async function runDownload(start) {
  if (downloading) throw new UserError(t('error.downloadBusy'));
  // Guarda o cancelamento antes de esperar o endereço do arquivo.
  downloading = { done: null, cancel: () => {} };
  win?.setProgressBar(2); // indeterminada, até chegar o primeiro percentual
  try {
    downloading = await start();
    const result = await downloading.done;
    await refresh();
    return result;
  } finally {
    downloading = null;
    win?.setProgressBar(-1);
  }
}

const methods = {
  init() {
    loadMeta();
    const { language } = startLanguage(config, app.getLocale());
    return {
      ...library.snapshot(), volume: config.volume, sort: config.sort, keyNotation: config.keyNotation, hiddenColumns: cleanHidden(config.hiddenColumns),
      downloaded: Array.isArray(config.downloaded) ? config.downloaded : [],
      language, askLanguage, version: app.getVersion(), theme: nativeTheme.shouldUseDarkColors ? 'dark' : 'light',
    };
  },
  setPreference(key, value) {
    if (key === 'language' && isLanguage(value)) {
      config.language = value;
      askLanguage = false;
      setLanguage(value);
    }
    if (key === 'theme' && (value === 'dark' || value === 'light')) {
      config.theme = value;
      nativeTheme.themeSource = value;
    }
    if (key === 'keyNotation' && (value === 'camelot' || value === 'name')) config.keyNotation = value;
    if (key === 'hiddenColumns') config.hiddenColumns = cleanHidden(value);
    if (key === 'volume' && Number.isFinite(value)) config.volume = Math.min(1, Math.max(0, value));
    if (key === 'sort' && typeof value?.key === 'string') config.sort = { key: value.key, dir: value.dir === -1 ? -1 : 1 };
    config.save();
  },
  download: (url) => runDownload(() => download({
    url,
    root: library.root,
    tmp: data('downloads'),
    jsRuntime: process.execPath,
    onProgress: progress,
  })),
  /** O arquivo original que o artista liberou no SoundCloud. */
  downloadOriginal: async (id, title, page) => {
    try {
      return await runDownload(async () => downloadFile({
        url: await soundcloud.original(id),
        title: String(title ?? ''),
        root: library.root,
        tmp: data('downloads'),
        onProgress: progress,
      }));
    } catch (err) {
      // Sem conta, abre a música numa janela do Kura: depois do login, o "Download file" do site vai para a pasta raiz.
      if (err.login) openGate(trackPage(page), String(page));
      throw err;
    }
  },
  /** Lembra o que já foi baixado, para a tela Explorar marcar com um check. */
  markDownloaded(keys) {
    config.downloaded = remember(Array.isArray(config.downloaded) ? config.downloaded : [], keys);
    config.save();
  },
  searchYoutube: (query) => searchYoutube(query),
  /** Abre um site de download grátis numa janela do Kura e recolhe o arquivo que ele baixar. */
  openGate(address, mark) {
    openGate(gateUrl(address), String(mark ?? '').slice(0, 500));
  },
  /** Abre no navegador do sistema um link de compra ou de download grátis. */
  openLink(address) {
    const link = classifyLink(String(address ?? ''));
    if (!link) throw new UserError(t('error.badAddress'));
    return shell.openExternal(link.url);
  },
  cancelDownload: () => downloading?.cancel(),
  listDrives,
  driveContent: (root) => onDrive(async () => (await openDrive(root)).content()),
  async ejectDrive(root) {
    if (usb) throw new UserError(t('error.ejectWhileExport'));
    if (!(await listDrives()).some((d) => d.root === root)) throw new UserError(t('error.driveGone'));
    if (!await ejectDrive(root)) throw new UserError(t('error.driveInUse'));
  },
  planExport: (root, folders, extras, excluded, removals) => onDrive(async () => (await openDrive(root)).plan(folders, extras, excluded ?? [], removals ?? [])),
  startExport: (root, folders, extras, excluded, removals) => onDrive(async () => {
    if (usb) throw new UserError(t('error.exportBusy'));
    const next = await openDrive(root);
    usb = next;
    try {
      const plan = await next.plan(folders, extras, excluded ?? [], removals ?? []);
      if (!plan.fits) throw new UserError(t('error.noFit'));
      await next.start();
      return plan;
    } catch (err) {
      usb = null;
      throw err;
    }
  }),
  exportTrack: (id, waves) => onDrive(() => activeExport().track(id, waves)),
  finishExport: () => onDrive(async () => {
    const current = activeExport();
    const count = await current.finish();
    usb = null;
    return count;
  }),
  stopExport: () => usb?.stop(),
  async abortExport() {
    const current = usb;
    usb = null;
    await current?.abort().catch(() => {}); // o pendrive pode já ter saído
  },
  soundcloudUser: () => config.soundcloudUser,
  async soundcloudList(user, source, next) {
    if (source !== 'likes' && source !== 'uploads') throw new UserError(t('error.badAddress'));
    const page = await soundcloud.list(user, source, next);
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
    if (!library.folders.has(rel)) throw new UserError(t('error.folderNotFound'));
    const error = await shell.openPath(library.abs(rel));
    if (error) throw new UserError(error);
  },
  /** Apaga anotações, caches e preferências (nunca músicas) e reinicia o app. */
  async resetData() {
    if (usb) throw new UserError(t('error.resetExport'));
    if (downloading) throw new UserError(t('error.resetDownload'));
    resetting = true;
    metaRun++; // para a leitura de metadados
    clearTimeout(rescanTimer);
    const keep = { language: config.language, root: config.root };
    for (const s of [config, notes, cache]) s.discard();
    await Promise.allSettled(peakWrites);
    const failed = deleteAppData(app.getPath('userData'));
    // O idioma e a pasta de músicas continuam, para o app reabrir na mesma coleção.
    const fresh = loadConfig(data('config.json'));
    Object.assign(fresh, keep);
    fresh.save();
    fresh.flush();
    if (failed.length) dialog.showErrorBox('Kura', t('error.resetFailed', { files: failed.join('\n') }));
    app.relaunch();
    app.exit();
  },
  async chooseRoot() {
    const { filePaths } = await dialog.showOpenDialog(win, {
      title: t('error.chooseRoot'),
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

const peakWrites = new Set();

async function savePeaks(file, peaks) {
  if (resetting) return;
  const write = fs.mkdir(path.dirname(file), { recursive: true }).then(() => fs.writeFile(file, peaks));
  peakWrites.add(write);
  try {
    await write;
  } finally {
    peakWrites.delete(write);
  }
}

ipcMain.handle('call', async (_event, method, args) => {
  try {
    if (!Object.hasOwn(methods, method) || resetting) throw new Error(`Método indisponível: ${method}`);
    return { value: await methods[method](...args) };
  } catch (err) {
    if (!(err instanceof UserError)) console.error(method, err);
    return { error: err.message };
  }
});

// ---- Protocolo app:// ----

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' };
const CSP = "default-src 'self'; img-src 'self' data: https://*.sndcdn.com https://i.ytimg.com; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'";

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

const background = () => (nativeTheme.shouldUseDarkColors ? '#1c1c1e' : '#ffffff');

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
    backgroundColor: background(),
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
nativeTheme.on('updated', () => {
  if (!win || win.isDestroyed()) return;
  win.setTitleBarOverlay?.(overlay());
  win.setBackgroundColor(background());
});

// Sem "await" no topo do módulo: o Electron só fica pronto depois que ele termina de carregar.
app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);
  config = loadConfig(data('config.json'));
  const start = startLanguage(config, app.getLocale());
  askLanguage = start.ask;
  setLanguage(start.language);
  if (config.theme) nativeTheme.themeSource = config.theme;
  notes = new JsonStore(data('library.json'), { annotations: {} });
  cache = new JsonStore(data('cache.json'), { meta: {} });
  notes.onError = (err) => send('error', t('error.saveNotes', { message: err.message }));
  startWorker();
  protocol.handle('app', handle);
  await openRoot(config.root || app.getPath('music'));
  createWindow();
});
