// Regras da biblioteca: varrer pastas, mover, criar, renomear e guardar anotações.
// Não depende do Electron, para poder ser testado isoladamente.
//
// Garantias:
//  - o conteúdo das músicas nunca é alterado; energia e tags ficam em library.json;
//  - nada é sobrescrito: se já existir um item com o mesmo nome no destino, a operação falha;
//  - anotações de arquivos que sumiram nunca são apagadas (o disco pode estar desconectado).

import { createHash } from 'node:crypto';
import { constants as FS } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';

export const AUDIO_EXTENSIONS = new Set([
  'mp3', 'wav', 'flac', 'aif', 'aiff', 'aifc', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'wma',
]);

const SAMPLE = 64 * 1024;

// Global: ids não se repetem nem ao trocar de pasta principal.
let nextId = 1;

export class UserError extends Error {}

const exists = (p) => fs.lstat(p).then(() => true, () => false);

/** Impressão digital barata: tamanho + três amostras. Serve para reencontrar arquivos movidos por fora. */
export async function fingerprint(file) {
  const fh = await fs.open(file, 'r');
  try {
    const { size } = await fh.stat();
    const hash = createHash('sha1').update(String(size));
    const buf = Buffer.alloc(SAMPLE);
    for (const pos of [0, Math.floor(size / 2), Math.max(0, size - SAMPLE)]) {
      const { bytesRead } = await fh.read(buf, 0, SAMPLE, pos);
      hash.update(buf.subarray(0, bytesRead));
    }
    return hash.digest('hex');
  } finally {
    await fh.close();
  }
}

async function fullHash(file) {
  const hash = createHash('sha256');
  const fh = await fs.open(file, 'r');
  for await (const chunk of fh.createReadStream()) hash.update(chunk);
  return hash.digest('hex');
}

/** Move sem sobrescrever. Entre discos diferentes: copia, confere byte a byte e só então remove a origem. */
export async function moveFile(from, to, rename = fs.rename) {
  if (await exists(to)) throw new UserError(`Já existe “${path.basename(to)}” no destino.`);
  try {
    await rename(from, to);
  } catch (err) {
    if (err.code !== 'EXDEV') throw err;
    const { atime, mtime } = await fs.stat(from);
    await fs.copyFile(from, to, FS.COPYFILE_EXCL);
    try {
      if ((await fullHash(from)) !== (await fullHash(to))) throw new UserError('A cópia não ficou idêntica; o original foi mantido.');
      await fs.utimes(to, atime, mtime);
    } catch (e) {
      await fs.rm(to, { force: true });
      throw e;
    }
    await fs.unlink(from);
  }
}

export function validateFolderName(raw) {
  const name = String(raw ?? '').trim();
  if (!name) throw new UserError('Digite um nome para a pasta.');
  // Regras do Windows aplicadas nos dois sistemas, para a coleção continuar portátil.
  if (/[<>:"/\\|?*\u0000-\u001f]/.test(name)) throw new UserError('O nome não pode ter \\ / : * ? " < > |');
  if (/^\.|\.$/.test(name)) throw new UserError('O nome não pode começar nem terminar com ponto.');
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(name)) throw new UserError('Esse nome é reservado pelo Windows.');
  if (Buffer.byteLength(name) > 240) throw new UserError('O nome é longo demais.');
  return name;
}

// Aumentar quando a detecção mudar: as grades de versões anteriores são refeitas.
const GRID = 2;

// Antes de existir a marca, só uma correção à mão deixava mais de 3 casas decimais no primeiro tempo.
const isManual = (grid) => Boolean(grid.manual || (!grid.v && Number(grid.first.toFixed(3)) !== grid.first));
const isCurrent = (grid) => Boolean(grid && (grid.v === GRID || isManual(grid)));

const isEmpty = (a) => !a.energy && !a.tags.length && !a.grid && !a.title && !a.artist;

export function cleanTags(tags) {
  const seen = new Map();
  for (const t of tags) {
    const name = String(t).trim().replace(/\s+/g, ' ').slice(0, 60);
    if (name && !seen.has(name.toLocaleLowerCase())) seen.set(name.toLocaleLowerCase(), name);
  }
  return [...seen.values()];
}

function describe(err) {
  if (err instanceof UserError) return err.message;
  if (err.code === 'ENOENT') return 'O arquivo não existe mais nesse local.';
  if (err.code === 'EACCES' || err.code === 'EPERM') return 'Sem permissão, ou o arquivo está em uso.';
  if (err.code === 'EBUSY') return 'O arquivo está em uso por outro programa.';
  if (err.code === 'ENOSPC') return 'Não há espaço em disco.';
  return err.message;
}

export class Library {
  /** @param store objeto com { annotations } e save() */
  constructor(root, store) {
    this.root = path.resolve(root);
    this.store = store;
    this.folders = new Set(['']);
    this.tracks = new Map();
    this.byPath = new Map();
    this.undoStack = [];
    this.missing = false;
    this.queue = Promise.resolve();
  }

  /** Varreduras e movimentações nunca rodam ao mesmo tempo. */
  #exclusive(fn) {
    const run = this.queue.then(fn);
    this.queue = run.catch(() => {});
    return run;
  }

  abs(rel) {
    return rel ? path.join(this.root, ...rel.split('/')) : this.root;
  }

  track(id) {
    const t = this.tracks.get(id);
    if (!t) throw new UserError('Música não encontrada.');
    return t;
  }

  #folder(rel) {
    if (!this.folders.has(rel)) throw new UserError('Pasta não encontrada.');
    return rel;
  }

  annotation(t) {
    return this.store.annotations[this.abs(t.path)];
  }

  view(t) {
    const a = this.annotation(t);
    return {
      id: t.id, path: t.path, folder: t.folder, file: t.file, ext: t.ext,
      size: t.size, mtime: t.mtime, added: t.added,
      energy: a?.energy ?? 0, tags: a?.tags ?? [],
      customTitle: a?.title ?? '', customArtist: a?.artist ?? '',
      bpm: a?.grid?.bpm ?? 0, first: a?.grid?.first ?? 0, key: a?.grid?.key ?? '', analyzed: isCurrent(a?.grid),
    };
  }

  snapshot() {
    return {
      root: this.root,
      missing: this.missing,
      folders: [...this.folders],
      tracks: [...this.tracks.values()].map((t) => this.view(t)),
    };
  }

  /** Relê o disco. Retorna true se algo mudou. */
  scan() {
    return this.#exclusive(() => this.#scan());
  }

  async #scan() {
    const folders = new Set(['']);
    const found = [];
    const visited = new Set();
    let rootOk = true;

    const walk = async (rel) => {
      const dir = this.abs(rel);
      let entries;
      try {
        const real = await fs.realpath(dir);
        if (visited.has(real)) return; // evita ciclos de links simbólicos
        visited.add(real);
        entries = await fs.readdir(dir, { withFileTypes: true });
      } catch {
        if (!rel) rootOk = false;
        return;
      }
      if (rel) folders.add(rel);
      const files = [];
      const dirs = [];
      for (const e of entries) {
        if (e.name.startsWith('.') || e.name === '$RECYCLE.BIN' || e.name === 'System Volume Information') continue;
        const child = rel ? `${rel}/${e.name}` : e.name;
        let isDir = e.isDirectory();
        if (e.isSymbolicLink()) isDir = await fs.stat(this.abs(child)).then((s) => s.isDirectory(), () => false);
        if (isDir) dirs.push(child);
        else if (AUDIO_EXTENSIONS.has(path.extname(e.name).slice(1).toLowerCase())) files.push(child);
      }
      await Promise.all(files.map(async (child) => {
        const s = await fs.stat(this.abs(child)).catch(() => null);
        if (s?.isFile()) found.push({ path: child, size: s.size, mtime: s.mtimeMs, added: s.birthtimeMs || s.mtimeMs });
      }));
      for (const d of dirs) await walk(d);
    };
    await walk('');

    let changed = this.missing !== !rootOk || folders.size !== this.folders.size || [...folders].some((f) => !this.folders.has(f));
    this.missing = !rootOk;
    this.folders = folders;

    const tracks = new Map();
    const byPath = new Map();
    for (const f of found.sort((a, b) => (a.path < b.path ? -1 : 1))) {
      const old = this.byPath.get(f.path);
      if (!old || old.size !== f.size || old.mtime !== f.mtime) changed = true;
      const t = this.#place(old ?? { id: nextId++ }, f.path);
      t.size = f.size;
      t.mtime = f.mtime;
      t.added = f.added;
      tracks.set(t.id, t);
      byPath.set(t.path, t);
    }
    if (tracks.size !== this.tracks.size) changed = true;
    this.tracks = tracks;
    this.byPath = byPath;

    if (rootOk && (await this.#relink())) changed = true;
    return changed;
  }

  #place(t, rel) {
    const cut = rel.lastIndexOf('/');
    t.path = rel;
    t.folder = cut < 0 ? '' : rel.slice(0, cut);
    t.file = rel.slice(cut + 1);
    t.ext = path.extname(t.file).slice(1).toLowerCase();
    return t;
  }

  /** Reassocia anotações a arquivos que foram movidos ou renomeados fora do app. */
  async #relink() {
    const notes = this.store.annotations;
    const present = new Map([...this.tracks.values()].map((t) => [this.abs(t.path), t]));
    const free = new Map();
    for (const [abs, t] of present) {
      const a = notes[abs];
      if (!a) {
        if (!free.has(t.size)) free.set(t.size, []);
        free.get(t.size).push(abs);
      } else if (!a.fp || a.size !== t.size || a.mtime !== t.mtime) {
        await this.#stamp(abs, t);
      }
    }
    let changed = false;
    for (const [abs, a] of Object.entries(notes)) {
      if (present.has(abs) || !a.fp || !abs.startsWith(this.root + path.sep)) continue;
      const candidates = free.get(a.size) ?? [];
      for (let i = 0; i < candidates.length; i++) {
        if ((await fingerprint(candidates[i]).catch(() => null)) !== a.fp) continue;
        notes[candidates[i]] = a;
        delete notes[abs];
        candidates.splice(i, 1);
        changed = true;
        break;
      }
    }
    if (changed) this.store.save();
    return changed;
  }

  async #stamp(abs, t) {
    const fp = await fingerprint(abs).catch(() => null);
    const a = this.store.annotations[abs];
    if (!a || !fp) return;
    Object.assign(a, { fp, size: t.size, mtime: t.mtime });
    this.store.save();
  }

  // ---- Anotações ----

  /** Aplica fn(anotação) às músicas e devolve as visões atualizadas. */
  annotate(ids, fn) {
    const views = [];
    for (const id of ids) {
      const t = this.track(id);
      const abs = this.abs(t.path);
      const a = { energy: 0, tags: [], ...this.store.annotations[abs] };
      fn(a);
      if (!isEmpty(a)) {
        this.store.annotations[abs] = a;
        if (!a.fp) this.#exclusive(() => this.#stamp(this.abs(t.path), t));
      } else {
        delete this.store.annotations[abs];
      }
      views.push(this.view(t));
    }
    this.store.save();
    return views;
  }

  setEnergy(ids, energy) {
    if (!Number.isInteger(energy) || energy < 0 || energy > 5) throw new UserError('Energia inválida.');
    return this.annotate(ids, (a) => { a.energy = energy; });
  }

  editTags(ids, { add = [], remove = [] }) {
    const drop = new Set(remove.map((t) => t.toLocaleLowerCase()));
    return this.annotate(ids, (a) => {
      a.tags = cleanTags([...a.tags.filter((t) => !drop.has(t.toLocaleLowerCase())), ...add]);
    });
  }

  /**
   * Guarda BPM, primeiro tempo do compasso (segundos) e tom. Uma grade corrigida à mão (`manual`)
   * só é trocada por outra correção ou com `replace`; sem isso, a análise atualiza apenas o tom.
   */
  setAnalysis(id, { bpm, first, key, manual = false, replace = false }) {
    if (!(bpm === 0 || (bpm >= 30 && bpm <= 300)) || !Number.isFinite(first) || first < 0 || typeof key !== 'string') {
      throw new UserError('Análise inválida. O BPM deve ficar entre 30 e 300.');
    }
    return this.annotate([id], (a) => {
      const keep = a.grid && isManual(a.grid) && !manual && !replace;
      const kept = keep ? { ...a.grid, manual: true } : { bpm, first, v: GRID, ...(manual && { manual: true }) };
      a.grid = { ...kept, key: key.slice(0, 4) };
    });
  }

  /**
   * Título e artista ficam só nas anotações; `name` (sem extensão) renomeia o arquivo.
   * O conteúdo do arquivo nunca é alterado.
   */
  editTrack(id, { title, artist, name }) {
    return this.#exclusive(async () => {
      const t = this.track(id);
      const old = t.file.slice(0, -(t.ext.length + 1));
      if (name !== undefined && name.trim() !== old) {
        await this.#renameFile(t, name);
        this.undoStack.push({ type: 'rename', id, name: old });
      }
      const text = (v) => String(v).trim().replace(/\s+/g, ' ').slice(0, 300);
      this.annotate([id], (a) => {
        if (title !== undefined) a.title = text(title) || undefined;
        if (artist !== undefined) a.artist = text(artist) || undefined;
      });
    });
  }

  async #renameFile(t, rawName) {
    const file = `${validateFolderName(rawName)}${path.extname(t.file)}`;
    const rel = t.folder ? `${t.folder}/${file}` : file;
    const from = this.abs(t.path);
    const to = this.abs(rel);
    try {
      // Mudar só maiúsculas/minúsculas no Windows aponta para o mesmo arquivo.
      if (file.toLowerCase() === t.file.toLowerCase() && process.platform === 'win32') await fs.rename(from, to);
      else await moveFile(from, to);
    } catch (err) {
      throw new UserError(describe(err));
    }
    this.byPath.delete(t.path);
    this.byPath.set(rel, this.#place(t, rel));
    const a = this.store.annotations[from];
    if (a) {
      delete this.store.annotations[from];
      this.store.annotations[to] = a;
      this.store.save();
    }
  }

  /** Renomeia uma tag em toda a coleção; `to` vazio remove a tag. */
  renameTag(from, to) {
    const key = from.toLocaleLowerCase();
    for (const [abs, a] of Object.entries(this.store.annotations)) {
      if (!a.tags.some((t) => t.toLocaleLowerCase() === key)) continue;
      a.tags = cleanTags(a.tags.flatMap((t) => (t.toLocaleLowerCase() === key ? (to ? [to] : []) : [t])));
      if (isEmpty(a)) delete this.store.annotations[abs];
    }
    this.store.save();
  }

  // ---- Arquivos e pastas ----

  createFolder(parent, rawName) {
    return this.#exclusive(async () => {
      const name = validateFolderName(rawName);
      const rel = this.#folder(parent) ? `${parent}/${name}` : name;
      if (await exists(this.abs(rel))) throw new UserError(`Já existe “${name}” nessa pasta.`);
      await fs.mkdir(this.abs(rel)).catch((e) => { throw new UserError(describe(e)); });
      this.folders.add(rel);
      return rel;
    });
  }

  /** Move músicas para uma pasta. Falhas individuais não impedem as demais. */
  moveTracks(ids, folder) {
    return this.#exclusive(async () => {
      this.#folder(folder);
      const result = await this.#moveMany(ids.map((id) => ({ id, folder })));
      if (result.moved.length) this.undoStack.push({ type: 'tracks', items: result.moved.map(({ id, from }) => ({ id, folder: from })) });
      return { moved: result.moved.length, failed: result.failed };
    });
  }

  async #moveMany(items) {
    const moved = [];
    const failed = [];
    for (const { id, folder } of items) {
      const t = this.tracks.get(id);
      if (!t || t.folder === folder) continue;
      const from = t.folder;
      const oldAbs = this.abs(t.path);
      const rel = folder ? `${folder}/${t.file}` : t.file;
      try {
        await moveFile(oldAbs, this.abs(rel));
      } catch (err) {
        failed.push({ file: t.file, reason: describe(err) });
        continue;
      }
      this.byPath.delete(t.path);
      this.byPath.set(rel, this.#place(t, rel));
      const a = this.store.annotations[oldAbs];
      if (a) {
        delete this.store.annotations[oldAbs];
        this.store.annotations[this.abs(rel)] = a;
      }
      moved.push({ id, from });
    }
    if (moved.length) this.store.save();
    return { moved, failed };
  }

  /** Renomeia ou move uma pasta inteira. */
  moveFolder(rel, { parent, name }) {
    return this.#exclusive(async () => {
      if (!rel) throw new UserError('A pasta principal não pode ser movida.');
      this.#folder(rel);
      const cut = rel.lastIndexOf('/');
      const newParent = parent === undefined ? rel.slice(0, Math.max(0, cut)) : this.#folder(parent);
      const newName = name === undefined ? rel.slice(cut + 1) : validateFolderName(name);
      const to = newParent ? `${newParent}/${newName}` : newName;
      if (to === rel) return rel;
      await this.#relocate(rel, to);
      this.undoStack.push({ type: 'folder', from: to, to: rel });
      return to;
    });
  }

  async #relocate(from, to) {
    if (`${to}/`.startsWith(`${from}/`)) throw new UserError('Não dá para mover uma pasta para dentro dela mesma.');
    const absFrom = this.abs(from);
    const absTo = this.abs(to);
    // Mudar só maiúsculas/minúsculas no Windows aponta para a mesma pasta: isso é permitido.
    const [a, b] = await Promise.all([fs.stat(absFrom).catch(() => null), fs.stat(absTo).catch(() => null)]);
    const same = a && b && a.ino === b.ino && a.dev === b.dev && from.toLowerCase() === to.toLowerCase();
    if (!same && (await exists(absTo))) throw new UserError(`Já existe “${to.split('/').pop()}” no destino.`);
    await fs.rename(absFrom, absTo).catch((e) => {
      throw new UserError(e.code === 'EXDEV' ? 'As pastas estão em discos diferentes. Mova as músicas em vez da pasta.' : describe(e));
    });

    const swap = (p) => (p === from || p.startsWith(`${from}/`) ? to + p.slice(from.length) : p);
    this.folders = new Set([...this.folders].map(swap));
    this.byPath.clear();
    for (const t of this.tracks.values()) this.byPath.set(swap(t.path), this.#place(t, swap(t.path)));
    const prefix = absFrom + path.sep;
    for (const [abs, note] of Object.entries(this.store.annotations)) {
      if (!abs.startsWith(prefix)) continue;
      delete this.store.annotations[abs];
      this.store.annotations[absTo + path.sep + abs.slice(prefix.length)] = note;
    }
    for (const u of this.undoStack) {
      if (u.type === 'tracks') for (const i of u.items) i.folder = swap(i.folder);
    }
    this.store.save();
  }

  /** Desfaz a última movimentação. */
  undo() {
    return this.#exclusive(async () => {
      const last = this.undoStack.pop();
      if (!last) return null;
      if (last.type === 'rename') {
        await this.#renameFile(this.track(last.id), last.name);
        return { moved: 1, failed: [] };
      }
      if (last.type === 'folder') {
        await this.#relocate(last.from, last.to);
        return { moved: 1, failed: [] };
      }
      const { moved, failed } = await this.#moveMany(last.items);
      return { moved: moved.length, failed };
    });
  }
}
