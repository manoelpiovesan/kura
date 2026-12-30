// Exporta pastas da coleção para um pendrive no formato que os CDJs leem.
// Não depende do Electron, para poder ser testado isoladamente.
//
// Garantias:
//  - os originais são abertos só para leitura;
//  - no pendrive, só são trocados ou apagados arquivos que o próprio Kura gravou (listados em PIONEER/kura.json);
//  - uma biblioteca feita pelo rekordbox, ou por outro programa, nunca é sobrescrita.

import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { locale, t as tr } from '../shared/i18n/index.js';
import { convertedSize, convertTo24, inspectWav } from './convert24.js';
import { UserError } from './library.js';
import { anlzFolder, beatGrid, buildAnlz } from './rekordbox/anlz.js';
import { buildPdb, readTrackPaths } from './rekordbox/pdb.js';

const MANIFEST = '/PIONEER/kura.json';
const PDB = '/PIONEER/rekordbox/export.pdb';
const WAVES = 1; // aumentar quando o cálculo das waveforms mudar, para refazer as antigas
const FAT_LIMIT = 2 ** 32 - 1;
const MAX_ANALYSIS = 20 * 60;
/** Marca no título da cópia que o áudio foi convertido de mais de 24 bits. */
const CONVERTED = ' [24bits]';

const TYPES = { mp3: 1, m4a: 4, aac: 4, flac: 5, wav: 11, aif: 12, aiff: 12 };

/** Como os CDJs lidam com o formato: "ok", "new" (só CDJ-2000NXS2 em diante) ou o motivo de não tocar. */
export function compatibility({ ext, size }, meta) {
  if (!TYPES[ext]) return tr('skip.format', { format: ext.toUpperCase() });
  if (size > FAT_LIMIT) return tr('skip.size');
  if (meta.sampleRate > 96000) return tr('skip.rate', { n: meta.sampleRate / 1000 });
  // Só o WAV tem conversor; o plano confere se o cabeçalho é um que ele entende.
  if (meta.bits > 24 && ext !== 'wav') return tr('skip.bits', { bits: meta.bits });
  return ext === 'flac' || /alac/i.test(meta.codec) || meta.sampleRate > 48000 ? 'new' : 'ok';
}

// ---- Nomes no pendrive ----

/** Nome aceito pelo FAT32. */
function safeName(name) {
  const clean = name.normalize('NFC').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, '');
  return clean || '_';
}

function devicePath({ folder, file }, taken) {
  const ext = path.extname(file);
  const base = safeName(file.slice(0, -ext.length || undefined)).slice(0, 180);
  const parts = folder ? folder.split('/').map(safeName) : [];
  // Caminho longo demais atrapalha o CDJ; a pasta de verdade continua aparecendo como playlist.
  const dir = ['/Contents', ...(parts.join('/').length + base.length > 220 ? [] : parts)].join('/');
  for (let n = 1; ; n++) {
    const full = `${dir}/${base}${n > 1 ? ` (${n})` : ''}${ext}`;
    if (!taken.has(full.toLowerCase())) return full;
  }
}

/**
 * Silêncio que o CDJ toca no começo do arquivo e o decodificador do app remove, em segundos.
 * Sem compensar, a grade ficaria adiantada no CDJ. Regra e valor do M4A medidos pelo DJSync (GPL-3.0).
 */
export async function leadTime(file, ext) {
  if (ext === 'm4a') return 0.0325;
  if (ext !== 'mp3') return 0;
  const fh = await fs.open(file, 'r');
  try {
    const buf = Buffer.alloc(16 * 1024);
    const read = async (at) => buf.subarray(0, (await fh.read(buf, 0, buf.length, at)).bytesRead);
    let head = await read(0);
    if (head.toString('latin1', 0, 3) === 'ID3') {
      head = await read(10 + ((head[6] & 127) << 21 | (head[7] & 127) << 14 | (head[8] & 127) << 7 | (head[9] & 127)) + (head[5] & 0x10 ? 10 : 0));
    }
    let at = 0;
    while (at + 4 < head.length && !(head[at] === 0xff && (head[at + 1] & 0xe0) === 0xe0)) at++;
    if (at + 200 > head.length) return 0;
    const mpeg1 = ((head[at + 1] >> 3) & 3) === 3;
    const mono = head[at + 3] >> 6 === 3;
    const rate = [44100, 48000, 32000][(head[at + 2] >> 2) & 3] / (mpeg1 ? 1 : 2);
    const info = at + 4 + (mpeg1 ? (mono ? 17 : 32) : mono ? 9 : 17);
    if (!rate || !/^(Xing|Info)$/.test(head.toString('latin1', info, info + 4))) return 0;
    const flags = head.readUInt32BE(info + 4);
    const lame = info + 8 + (flags & 1 ? 4 : 0) + (flags & 2 ? 4 : 0) + (flags & 4 ? 100 : 0) + (flags & 8 ? 4 : 0);
    const delay = (head[lame + 21] << 4) | (head[lame + 22] >> 4);
    return delay ? (delay + 529) / rate : 0;
  } finally {
    await fh.close();
  }
}

// ---- Disco ----

const readOr = (file, fallback) => fs.readFile(file).catch((err) => {
  if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return fallback;
  throw err;
});

/** Grava ao lado e troca no fim: se o pendrive sair no meio, o arquivo anterior continua inteiro. */
async function write(file, data) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.kura-tmp`;
  const fh = await fs.open(tmp, 'w');
  try {
    await fh.writeFile(data);
    await fh.sync();
  } finally {
    await fh.close();
  }
  await fs.rename(tmp, file);
}

/**
 * Alguns WAVs de 16/24 bits usam o cabeçalho "extensible", que CDJs antigos recusam (erro E-8305).
 * Troca só esses 2 bytes, e só na cópia; o áudio não muda.
 */
async function simplifyWav(file) {
  const fh = await fs.open(file, 'r+');
  try {
    const head = Buffer.alloc(8);
    if ((await fh.read(head, 0, 8, 8)).bytesRead < 8 || head.toString('latin1', 0, 4) !== 'WAVE') return;
    for (let at = 12, i = 0; i < 64; i++) {
      if ((await fh.read(head, 0, 8, at)).bytesRead < 8) return;
      if (head.toString('latin1', 0, 4) === 'fmt ') {
        const fmt = Buffer.alloc(26);
        const { bytesRead } = await fh.read(fmt, 0, 26, at + 8);
        if (bytesRead === 26 && fmt.readUInt16LE(0) === 0xfffe && fmt.readUInt16LE(24) === 1) await fh.write(Buffer.from([1, 0]), 0, 2, at + 8);
        return;
      }
      const size = head.readUInt32LE(4);
      at += 8 + size + (size % 2);
    }
  } finally {
    await fh.close();
  }
}

const BLOCK = 4 * 1024 * 1024;

/**
 * Copia em blocos, esperando cada um chegar ao pendrive. Sem isso o sistema guarda tudo na memória,
 * diz que terminou e só depois grava: o progresso não teria relação com a realidade.
 */
async function copyBlocks(from, to, onBlock) {
  const source = await fs.open(from, 'r');
  try {
    const target = await fs.open(to, 'w');
    try {
      const buf = Buffer.alloc(BLOCK);
      for (let at = 0; ;) {
        const { bytesRead } = await source.read(buf, 0, BLOCK, at);
        if (!bytesRead) break;
        await target.writeFile(buf.subarray(0, bytesRead));
        await target.datasync();
        at += bytesRead;
        onBlock(bytesRead);
      }
    } finally {
      await target.close();
    }
  } finally {
    await source.close();
  }
}

/** Grava uma cópia em 24 bits, ao lado e trocando no fim, como `copyAudio`. Devolve o tamanho gravado. */
async function convertAudio(from, info, to, onBlock) {
  await fs.mkdir(path.dirname(to), { recursive: true });
  const tmp = `${to}.kura-tmp`;
  try {
    await convertTo24(from, info, tmp, onBlock);
    const fh = await fs.open(tmp, 'r+');
    let size;
    try {
      await fh.sync();
      size = (await fh.stat()).size;
    } finally {
      await fh.close();
    }
    if (size !== convertedSize(info)) throw new UserError(tr('error.incompleteCopy'));
    await fs.rename(tmp, to);
    return size;
  } catch (err) {
    await fs.rm(tmp, { force: true }).catch(() => {});
    throw err;
  }
}

async function copyAudio(from, to, ext, onBlock) {
  await fs.mkdir(path.dirname(to), { recursive: true });
  const tmp = `${to}.kura-tmp`;
  try {
    await copyBlocks(from, tmp, onBlock);
    if (ext === 'wav') await simplifyWav(tmp);
    const fh = await fs.open(tmp, 'r+');
    try {
      await fh.sync();
      if ((await fh.stat()).size !== (await fs.stat(from)).size) throw new UserError(tr('error.incompleteCopy'));
    } finally {
      await fh.close();
    }
    await fs.rename(tmp, to);
  } catch (err) {
    await fs.rm(tmp, { force: true }).catch(() => {});
    throw err;
  }
}

/** O registro vem do pendrive: nada nele pode apontar para fora das pastas que o Kura grava. */
function checkManifest({ folders, excluded, files }) {
  const safe = (p, start) => typeof p === 'string' && p.startsWith(start) && !/\\|(^|\/)\.\.?(\/|$)/.test(p);
  return Array.isArray(folders) && folders.every((f) => typeof f === 'string') && Array.isArray(excluded) && excluded.every((f) => typeof f === 'string') && files && typeof files === 'object'
    && Object.entries(files).every(([device, f]) => safe(device, '/Contents/') && f && Number.isFinite(f.size)
      && (f.anlz === undefined || safe(f.anlz, '/PIONEER/USBANLZ/')) && (f.art === undefined || Number.isInteger(f.art)));
}

const day = (time) => new Date(time).toLocaleDateString('sv');

const covers = (f, t) => (f === '.' ? !t.folder : t.folder === f || t.folder.startsWith(`${f}/`));

/** `excluded`: pastas (com as subpastas) tiradas da seleção, mesmo estando dentro de uma pasta marcada. */
export const inside = (folders, t, excluded = []) => folders.some((f) => covers(f, t)) && !excluded.some((f) => covers(f, t));

/**
 * root: raiz do pendrive.
 * onProgress(bytes): total de áudio já gravado nesta exportação.
 * metaOf(track): metadados do arquivo. thumbs(track): { small, large } em JPEG, ou null. keyName(key): texto do tom.
 */
export class UsbExport {
  constructor({ root, library, metaOf, thumbs, keyName, free, onProgress = () => {} }) {
    Object.assign(this, { root, library, metaOf, thumbs, keyName, free, onProgress, copied: 0, stopped: false });
  }

  #abs(device) {
    return path.join(this.root, ...device.split('/'));
  }

  /** O que o Kura gravou neste pendrive da última vez. Lança erro se houver uma biblioteca de outro programa. */
  async load() {
    const [saved, pdb] = await Promise.all([readOr(this.#abs(MANIFEST), null), readOr(this.#abs(PDB), null)]);
    let manifest = { folders: [], excluded: [], extras: true, files: {} };
    try {
      if (saved) manifest = { ...manifest, ...JSON.parse(saved) };
    } catch {
      manifest = {};
    }
    if (!checkManifest(manifest)) {
      throw new UserError(tr('error.manifest'));
    }
    let listed = [];
    if (pdb) {
      let foreign = true;
      try {
        listed = readTrackPaths(pdb);
        foreign = !saved || listed.some((p) => !manifest.files[p]);
      } catch { /* banco ilegível: não é do Kura */ }
      if (foreign) throw new UserError(tr('error.foreignLibrary'));
    }
    this.old = manifest;
    this.listed = listed;
    return { folders: manifest.folders, excluded: manifest.excluded, extras: manifest.extras };
  }

  /** Músicas que o CDJ encontra neste pendrive. `id` é nulo quando a original não está mais na coleção. */
  async content() {
    const saved = await this.load();
    const tracks = this.listed.flatMap((device) => {
      const { source, size, pending } = this.old.files[device];
      if (pending) return [];
      const at = source.lastIndexOf('/');
      return [{ id: this.library.byPath.get(source)?.id ?? null, folder: source.slice(0, Math.max(0, at)), file: source.slice(at + 1), size }];
    });
    return { ...saved, tracks };
  }

  #signature(t, entry) {
    const { grid } = this.library.annotation(t) ?? {};
    return [WAVES, entry.lead, grid?.bpm ?? 0, grid?.first ?? 0].join(':');
  }

  /**
   * Calcula o que muda no pendrive, sem gravar nada. `folders` (menos `excluded`) são as pastas a copiar ou
   * atualizar. O que o Kura já gravou continua no pendrive, a não ser que esteja em `removals`.
   */
  async plan(folders, extras, excluded = [], removals = []) {
    await this.load();
    const stamp = (f) => `${f.size}:${f.mtime}`;
    const bySource = new Map(Object.entries(this.old.files).map(([device, f]) => [f.source, device]));
    // Músicas movidas ou renomeadas no Kura são reencontradas por tamanho e data.
    const moved = new Map(Object.entries(this.old.files).filter(([, f]) => !this.library.byPath.has(f.source)).map(([device, f]) => [stamp(f), device]));
    const all = [...this.library.tracks.values()];
    const picked = new Set(all.filter((t) => inside(folders, t, excluded)).map((t) => t.id));
    // Já no pendrive e fora da seleção: fica como está, sem copiar nem analisar de novo. Cópia que ficou
    // pela metade numa exportação interrompida não conta: se a pasta não está marcada, ela é descartada.
    const done = (device) => device !== undefined && !this.old.files[device].pending;
    const tracks = all.filter((t) => picked.has(t.id) || ((done(bySource.get(t.path)) || done(moved.get(stamp(t)))) && !removals.some((f) => covers(f, t))));
    this.folders = folders;
    this.excluded = excluded;
    this.extras = extras;
    this.items = new Map();
    this.picked = 0;
    const skipped = [];
    const recent = [];
    const accepted = [];
    for (const t of tracks) {
      const meta = await this.metaOf(t).catch(() => null);
      let state = meta ? compatibility(t, meta) : tr('skip.unreadable');
      // Mais de 24 bits: converte na cópia, se for um WAV que o conversor entende.
      const convert = (state === 'ok' || state === 'new') && meta.bits > 24 ? await inspectWav(this.library.abs(t.path)).catch(() => null) : null;
      if (meta?.bits > 24 && !convert && (state === 'ok' || state === 'new')) state = tr('skip.bits', { bits: meta.bits });
      if (state !== 'ok' && state !== 'new') {
        skipped.push({ file: t.file, reason: state });
        continue;
      }
      if (state === 'new') recent.push(t.file);
      accepted.push({ t, meta, convert });
    }

    // Quem já está no pendrive mantém o caminho; assim as cues gravadas no CDJ continuam valendo.
    const taken = new Set(Object.keys(this.old.files).map((p) => p.toLowerCase()));
    const work = [];
    let bytes = 0;
    for (const { t, meta, convert } of accepted) {
      let device = bySource.get(t.path) ?? moved.get(stamp(t));
      moved.delete(stamp(t));
      if (!device) {
        do {
          device = devicePath(t, taken);
          taken.add(device.toLowerCase());
        } while (await fs.lstat(this.#abs(device)).then(() => true, () => false)); // arquivo do usuário: usa outro nome
      }
      if (picked.has(t.id)) this.picked++;
      const old = this.old.files[device];
      if (old && !picked.has(t.id) && !old.pending) {
        // Fora da seleção: o que está gravado continua valendo, mesmo que o arquivo tenha mudado no computador.
        this.items.set(t.id, { t, meta, device, copy: false, entry: { ...old, source: t.path } });
        continue;
      }
      const onDrive = old && !old.pending && await fs.stat(this.#abs(device)).then((s) => s.size, () => -1);
      // Convertida: o arquivo no pendrive tem outro tamanho (`out`), então é ele que se compara.
      const copy = !(onDrive === (old?.converted ? old.out : t.size) && old.size === t.size && old.mtime === t.mtime && Boolean(old.converted) === Boolean(convert));
      const lead = await leadTime(this.library.abs(t.path), t.ext);
      const entry = { ...(copy ? { anlz: old?.anlz } : old), source: t.path, size: t.size, mtime: t.mtime, lead };
      if (convert) Object.assign(entry, { converted: true, out: copy ? convertedSize(convert) : old.out });
      else if (copy) {
        delete entry.converted;
        delete entry.out;
      }
      const item = { t, meta, device, copy, convert, entry };
      this.items.set(t.id, item);
      const analyzable = meta.duration > 0 && meta.duration <= MAX_ANALYSIS;
      const grid = analyzable && !this.library.view(t).analyzed;
      const waves = analyzable && (copy || grid || item.entry.sig !== this.#signature(t, item.entry));
      if (copy) bytes += t.size;
      if (copy || waves) work.push({ id: t.id, lead, grid, waves });
    }
    const kept = new Set([...this.items.values()].map((i) => i.device));
    this.removed = Object.keys(this.old.files).filter((device) => !kept.has(device));
    const freed = this.removed.reduce((sum, d) => sum + (this.old.files[d].pending ? 0 : this.old.files[d].size), 0);
    // Folga para grades, waveforms e capas.
    const needed = bytes + work.length * 400 * 1024;
    const free = await this.free();
    this.pruneFirst = needed > free;
    const converted = [...this.items.values()].filter((i) => i.convert && i.copy).length;
    return { total: this.items.size, selected: this.picked, converted, bytes, work, skipped, recent, removed: this.removed.length, fits: needed <= free + freed };
  }

  #manifest(files) {
    return write(this.#abs(MANIFEST), JSON.stringify({ app: 'kura', version: 1, folders: this.folders, excluded: this.excluded, extras: this.extras, files }));
  }

  /** Registra o que será gravado antes de gravar: se algo der errado, a próxima exportação sabe o que é do Kura. */
  async start() {
    this.files = { ...this.old.files };
    if (this.pruneFirst) await this.#prune(false);
    for (const { device, copy, entry } of this.items.values()) if (copy) this.files[device] = { ...entry, pending: true };
    await this.#manifest(this.files);
  }

  /** Copia uma música e grava a análise dela. `waves` nulo: o CDJ analisa sozinho ao carregar. */
  async track(id, waves) {
    const item = this.items.get(id);
    if (!item) throw new UserError(tr('error.notInExport'));
    const { t, device, entry, meta } = item;
    // A música saiu da coleção enquanto as outras eram copiadas: segue sem ela.
    if (!await fs.access(this.library.abs(t.path)).then(() => true, () => false)) return false;
    if (item.copy) {
      const progress = (bytes) => {
        if (this.stopped) throw new UserError(tr('error.exportCancelled'));
        this.copied += bytes;
        this.onProgress(this.copied);
      };
      if (item.convert) entry.out = await convertAudio(this.library.abs(t.path), item.convert, this.#abs(device), progress);
      else await copyAudio(this.library.abs(t.path), this.#abs(device), t.ext, progress);
      await this.#artwork(t, entry);
    }
    if (waves) {
      const { grid } = this.library.annotation(t) ?? {};
      const base = this.#anlzBase(device, entry);
      const [dat, ext] = await Promise.all(['.DAT', '.EXT'].map((e) => readOr(this.#abs(base + e), null)));
      const beats = beatGrid({ bpm: grid?.bpm, first: grid?.first, duration: meta.duration, lead: entry.lead });
      const built = buildAnlz({ path: device, beats, bpm: grid?.bpm ?? 0, waves, old: { dat, ext } });
      await write(this.#abs(`${base}.EXT`), built.ext);
      await write(this.#abs(`${base}.DAT`), built.dat);
      entry.anlz = base;
      entry.sig = this.#signature(t, entry);
    }
    this.files[device] = entry;
    return true;
  }

  #anlzBase(device, entry) {
    if (entry.anlz) return entry.anlz;
    const used = new Set(Object.values(this.files).map((f) => f.anlz));
    for (let n = 0; ; n++) {
      const base = `${anlzFolder(device)}/ANLZ${String(n).padStart(4, '0')}`;
      if (!used.has(base)) return base;
    }
  }

  async #artwork(t, entry) {
    const art = await this.thumbs(t).catch(() => null);
    if (!art) return;
    const hash = createHash('sha1').update(art.small).digest('hex');
    const all = Object.values(this.files);
    const same = all.find((f) => f.artHash === hash);
    const number = same?.art ?? Math.max(0, ...all.map((f) => f.art ?? 0)) + 1;
    if (!same) {
      await write(this.#abs(artPath(number)), art.small);
      await write(this.#abs(artPath(number, '_m')), art.large);
    }
    Object.assign(entry, { art: number, artHash: hash });
  }

  /**
   * Apaga do pendrive o que saiu da seleção. Só arquivos gravados pelo Kura.
   * Antes do fim, o banco antigo ainda cita essas músicas; por isso elas seguem no registro, sem arquivos.
   */
  async #prune(final) {
    for (const device of this.removed) {
      const f = this.files[device];
      delete this.files[device];
      const art = f.art && !Object.values(this.files).some((o) => o.art === f.art) ? [artPath(f.art), artPath(f.art, '_m')] : [];
      const anlz = f.anlz ? [`${f.anlz}.DAT`, `${f.anlz}.EXT`] : [];
      for (const file of [device, ...anlz, ...art]) {
        await fs.rm(this.#abs(file), { force: true });
        // Remove pastas que ficaram vazias, sem passar das que são do formato.
        for (let dir = path.posix.dirname(file); dir.split('/').length > (dir.startsWith('/PIONEER') ? 3 : 2); dir = path.posix.dirname(dir)) {
          if (!await fs.rmdir(this.#abs(dir)).then(() => true, () => false)) break;
        }
      }
      if (!final) this.files[device] = { source: '', size: 0, mtime: 0, pending: true };
    }
  }

  /** Grava o banco que o CDJ lê. Até aqui o pendrive continua com o banco anterior. */
  async finish() {
    const ready = [...this.items.values()].filter(({ device }) => this.files[device] && !this.files[device].pending);
    await write(this.#abs(PDB), buildPdb(this.#database(ready)));
    await this.#prune(true);
    await this.#manifest(this.files);
    return ready.length;
  }

  /** Interrompe a cópia em andamento no próximo bloco; o arquivo incompleto é apagado. */
  stop() {
    this.stopped = true;
  }

  /** Guarda o que já foi copiado, para a próxima exportação continuar daí. */
  async abort() {
    if (this.files) await this.#manifest(this.files);
  }

  #database(items) {
    const today = day(Date.now());
    const table = () => {
      const ids = new Map();
      return { ids, id: (key) => (key ? ids.get(key) ?? ids.set(key, ids.size + 1).get(key) : 0) };
    };
    const [artists, albums, keys] = [table(), table(), table()];
    const albumArtist = new Map();
    const sorted = items
      .map(({ t, meta, device, entry }) => ({ t, meta, device, entry, view: this.library.view(t) }))
      .map((i) => ({ ...i, title: (i.view.customTitle || i.meta.title || i.t.file.slice(0, -(i.t.ext.length + 1))).slice(0, 250 - CONVERTED.length) + (i.entry.converted ? CONVERTED : '') }))
      .sort((a, b) => a.title.localeCompare(b.title, locale(), { numeric: true, sensitivity: 'base' }));

    const tracks = sorted.map(({ t, meta, device, entry, view, title }, i) => {
      const artistId = artists.id((view.customArtist || meta.artist).slice(0, 250));
      const album = meta.album.slice(0, 250);
      if (album && !albums.ids.has(album)) albumArtist.set(album, artistId);
      return {
        id: i + 1, path: device, title: title.slice(0, 250), artistId, albumId: albums.id(album),
        keyId: keys.id(view.key && this.keyName(view.key)), artworkId: entry.art ?? 0,
        bpm: view.bpm, rating: view.energy, comment: view.tags.join(', ').slice(0, 250),
        duration: meta.duration, size: entry.converted ? entry.out : t.size, sampleRate: meta.sampleRate || 44100, bits: entry.converted ? 24 : meta.bits || 16,
        bitrate: Math.round((meta.bitrate || 0) / 1000), fileType: TYPES[t.ext],
        added: day(t.added), analyzed: today, analyzePath: entry.anlz ? `${entry.anlz}.DAT` : '',
      };
    });
    const artworks = [...new Set(items.map((i) => i.entry.art).filter(Boolean))].map((id) => ({ id, path: artPath(id) }));
    return {
      date: today, tracks, artworks,
      artists: [...artists.ids].map(([name, id]) => ({ id, name })),
      albums: [...albums.ids].map(([name, id]) => ({ id, name, artistId: albumArtist.get(name) })),
      keys: [...keys.ids].map(([name, id]) => ({ id, name })),
      playlists: buildPlaylists(sorted.map((s, i) => ({ id: i + 1, folder: s.t.folder, energy: s.view.energy, tags: s.view.tags })), this.extras),
    };
  }
}

/** Vinte capas por pasta, como o rekordbox. */
const artPath = (n, suffix = '') => `/PIONEER/Artwork/${String(Math.floor(n / 20) + 1).padStart(5, '0')}/a${n}${suffix}.jpg`;

/** Pastas do Kura viram pastas e playlists no CDJ; energia e tags viram playlists à parte. */
export function buildPlaylists(tracks, extras) {
  const nodes = [];
  const compare = (a, b) => a.localeCompare(b, locale(), { numeric: true, sensitivity: 'base' });
  const add = (parent, name, ids) => {
    const node = { id: nodes.length + 1, parent, name: name.slice(0, 250), folder: !ids, tracks: ids, order: nodes.filter((n) => n.parent === parent).length };
    nodes.push(node);
    return node.id;
  };

  const own = new Map();
  const children = new Map();
  for (const t of tracks) {
    if (!own.has(t.folder)) own.set(t.folder, []);
    own.get(t.folder).push(t.id);
    for (let f = t.folder; f;) {
      const parent = f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : '';
      if (!children.has(parent)) children.set(parent, new Set());
      children.get(parent).add(f);
      f = parent;
    }
  }
  const walk = (folder, parent) => {
    for (const child of [...children.get(folder) ?? []].sort(compare)) {
      const name = child.split('/').pop();
      if (!children.has(child)) {
        add(parent, name, own.get(child));
        continue;
      }
      // Uma pasta do rekordbox não guarda músicas: as que estão soltas nela ganham uma playlist com o mesmo nome.
      const id = add(parent, name);
      if (own.has(child)) add(id, name, own.get(child));
      walk(child, id);
    }
  };
  walk('', 0);
  if (own.has('')) add(0, tr('folder.loose'), own.get(''));
  if (!extras) return nodes;

  const group = (title, names, has) => {
    if (!names.length) return;
    const parent = add(0, title);
    for (const name of names) add(parent, String(name), tracks.filter((t) => has(t, name)).map((t) => t.id));
  };
  group(tr('common.energy'), [5, 4, 3, 2, 1].filter((e) => tracks.some((t) => t.energy === e)), (t, e) => t.energy === e);
  group(tr('common.tags'), [...new Set(tracks.flatMap((t) => t.tags))].sort(compare), (t, tag) => t.tags.includes(tag));
  return nodes;
}
