// Gera o banco que os CDJs leem no pendrive: PIONEER/rekordbox/export.pdb.
//
// O formato não é documentado pela Pioneer. Este módulo se baseia nos trabalhos de:
//  - Deep Symmetry (análise do formato DeviceSQL);
//  - rekordcrate, de Jan Holthuis (linhas fixas de cores, colunas e menus);
//  - DJSync, Copyright (C) 2026 Pikkol0, GPL-3.0, https://github.com/Pikkol0/djsync (adaptado de Python).
//
// O arquivo é sempre escrito inteiro, em uma única "transação". Sem músicas, o resultado é
// idêntico, byte a byte, ao que o rekordbox 6 grava em um pendrive vazio.

import { t as tr } from '../../shared/i18n/index.js';

const PAGE = 4096;
const HEADER = 0x28;
const TABLES = 20;
const NO_PAGE = 0x03ffffff;
const MAX_ROWS = 255;

const T = { TRACKS: 0, ARTISTS: 2, ALBUMS: 3, KEYS: 5, COLORS: 6, TREE: 7, ENTRIES: 8, ARTWORK: 13, COLUMNS: 16, MENUS: 17, SORTS: 18, HISTORY: 19 };

const pad4 = (buf) => (buf.length % 4 ? Buffer.concat([buf, Buffer.alloc(4 - (buf.length % 4))]) : buf);
const u32 = (...values) => {
  const buf = Buffer.alloc(values.length * 4);
  values.forEach((v, i) => buf.writeUInt32LE(v >>> 0, i * 4));
  return buf;
};

export function encodeString(value) {
  const text = String(value ?? '').replaceAll('\0', '');
  const ascii = /^[\x01-\x7f]*$/.test(text);
  if (ascii && text.length <= 126) return Buffer.concat([Buffer.from([((text.length + 1) << 1) | 1]), Buffer.from(text, 'latin1')]);
  const raw = Buffer.from(text, ascii ? 'latin1' : 'utf16le');
  const head = Buffer.from([ascii ? 0x40 : 0x90, 0, 0, 0]);
  head.writeUInt16LE(raw.length + 4, 1);
  return Buffer.concat([head, raw]);
}

/** Junta partes fixas e textos. Um texto longo precisa começar em múltiplo de 4, ou alguns CDJs travam. */
function withStrings(fixed, strings, place) {
  const parts = [fixed];
  let length = fixed.length;
  strings.forEach((s, i) => {
    const encoded = encodeString(s);
    if (!(encoded[0] & 1) && length % 4) {
      const gap = 4 - (length % 4);
      parts.push(Buffer.alloc(gap));
      length += gap;
    }
    place?.(i, length);
    parts.push(encoded);
    length += encoded.length;
  });
  return pad4(Buffer.concat(parts));
}

// ---- Linhas ----

function trackRow(t) {
  const fx = Buffer.alloc(0x88);
  fx.writeUInt16LE(0x24, 0x00);
  fx.writeUInt32LE(0x000c0700, 0x04);
  fx.writeUInt32LE(t.sampleRate, 0x08);
  fx.writeUInt32LE(t.size, 0x10);
  fx.writeUInt32LE(t.artworkId, 0x1c);
  fx.writeUInt32LE(t.keyId, 0x20);
  fx.writeUInt32LE(t.bitrate, 0x30);
  fx.writeUInt32LE(Math.round(t.bpm * 100), 0x38);
  fx.writeUInt32LE(t.albumId, 0x40);
  fx.writeUInt32LE(t.artistId, 0x44);
  fx.writeUInt32LE(t.id, 0x48);
  fx.writeUInt16LE(t.bits, 0x52);
  fx.writeUInt16LE(Math.min(Math.round(t.duration), 0xffff), 0x54);
  fx.writeUInt16LE(41, 0x56);
  fx[0x59] = t.rating;
  fx.writeUInt16LE(t.fileType, 0x5a);
  fx.writeUInt16LE(3, 0x5c);
  const strings = [
    '', '', '', '1', '', '', 'ON', 'ON', '', '', t.added, '', '', '',
    t.analyzePath, t.analyzePath ? t.analyzed : '', t.comment, t.title, '', t.path.split('/').pop(), t.path,
  ];
  return withStrings(fx, strings, (i, at) => fx.writeUInt16LE(at, 0x5e + 2 * i));
}

function artistRow({ id, name }) {
  const head = Buffer.alloc(10);
  head.writeUInt16LE(0x60, 0);
  head.writeUInt32LE(id, 4);
  head[8] = 3;
  return withStrings(head, [name], (_, at) => { head[9] = at; });
}

function albumRow({ id, artistId, name }) {
  const head = Buffer.alloc(22);
  head.writeUInt16LE(0x80, 0);
  head.writeUInt32LE(artistId, 8);
  head.writeUInt32LE(id, 12);
  head[20] = 3;
  return withStrings(head, [name], (_, at) => { head[21] = at; });
}

const COLORS = ['Pink', 'Red', 'Orange', 'Yellow', 'Green', 'Aqua', 'Blue', 'Purple'];
const COLUMNS = [
  [1, 128, 'GENRE'], [2, 129, 'ARTIST'], [3, 130, 'ALBUM'], [4, 131, 'TRACK'], [5, 133, 'BPM'], [6, 134, 'RATING'],
  [7, 135, 'YEAR'], [8, 136, 'REMIXER'], [9, 137, 'LABEL'], [10, 138, 'ORIGINAL ARTIST'], [11, 139, 'KEY'], [12, 141, 'CUE'],
  [13, 142, 'COLOR'], [14, 146, 'TIME'], [15, 147, 'BITRATE'], [16, 148, 'FILE NAME'], [17, 132, 'PLAYLIST'],
  [18, 152, 'HOT CUE BANK'], [19, 149, 'HISTORY'], [20, 145, 'SEARCH'], [21, 150, 'COMMENTS'], [22, 140, 'DATE ADDED'],
  [23, 151, 'DJ PLAY COUNT'], [24, 144, 'FOLDER'], [25, 161, 'DEFAULT'], [26, 162, 'ALPHABET'], [27, 170, 'MATCHING'],
];
// Itens do menu "browse" do CDJ: [categoria, conteúdo, ?, visibilidade (1 = oculto), ordem].
const MENUS = [
  [1, 1, 99, 1, 0], [5, 6, 5, 1, 0], [6, 7, 99, 1, 0], [7, 8, 99, 1, 0], [8, 9, 99, 1, 0], [9, 10, 99, 1, 0], [10, 11, 99, 1, 0],
  [13, 15, 99, 1, 0], [14, 19, 4, 1, 0], [15, 20, 6, 1, 0], [16, 21, 99, 1, 0], [18, 23, 99, 1, 0], [2, 2, 2, 0, 1], [3, 3, 3, 0, 2],
  [4, 4, 1, 0, 3], [11, 12, 99, 0, 4], [17, 5, 99, 0, 5], [19, 22, 99, 0, 6], [20, 18, 99, 0, 7], [27, 26, 99, 2, 8],
  [24, 17, 99, 0, 9], [22, 27, 99, 0, 10],
];
const SORTS = [
  [1, 6, 1, 0, 0], [21, 7, 1, 0, 0], [14, 8, 1, 0, 0], [8, 9, 1, 0, 0], [9, 10, 1, 0, 0], [10, 11, 1, 0, 0], [15, 13, 1, 0, 0],
  [13, 15, 1, 0, 0], [23, 16, 1, 0, 0], [22, 17, 1, 0, 0], [25, 0, 0, 1, 0], [26, 1, 0, 2, 0], [2, 2, 0, 3, 0], [3, 3, 0, 4, 0],
  [5, 4, 0, 5, 0], [6, 5, 0, 6, 0], [11, 12, 0, 7, 0],
];
const small = ([a, b, c, d, e]) => Buffer.from([a, a >> 8, b, b >> 8, c, d, e, e >> 8]);

function rowsOf(db) {
  const rows = Array.from({ length: TABLES }, () => []);
  rows[T.TRACKS] = db.tracks.map(trackRow);
  rows[T.ARTISTS] = db.artists.map(artistRow);
  rows[T.ALBUMS] = db.albums.map(albumRow);
  rows[T.KEYS] = db.keys.map((k) => withStrings(u32(k.id, k.id), [k.name]));
  rows[T.COLORS] = COLORS.map((name, i) => withStrings(Buffer.from([0, 0, 0, 0, i + 1, i + 1, 0, 0]), [name]));
  rows[T.TREE] = db.playlists.map((p) => withStrings(u32(p.parent, 0, p.order, p.id, p.folder ? 1 : 0), [p.name]));
  rows[T.ENTRIES] = db.playlists.flatMap((p) => (p.tracks ?? []).map((track, i) => u32(i + 1, track, p.id)));
  rows[T.ARTWORK] = db.artworks.map((a) => withStrings(u32(a.id), [a.path]));
  rows[T.COLUMNS] = COLUMNS.map(([id, code, name]) => withStrings(Buffer.from([id, 0, code, 0]), [`\ufffa${name}\ufffb`]));
  rows[T.MENUS] = MENUS.map(small);
  rows[T.SORTS] = SORTS.map(small);
  const device = Buffer.concat([u32(0x280, db.tracks.length, 0), encodeString(db.date), Buffer.from([0x19, 0x1e]), encodeString('1000'), encodeString('')]);
  // O rekordbox reserva 40 bytes para esta linha.
  rows[T.HISTORY] = [Buffer.concat([device, Buffer.alloc(40 - device.length)])];
  return rows;
}

// ---- Páginas ----

const indexSize = (n) => Math.floor(n / 16) * 36 + (n % 16 ? 4 + 2 * (n % 16) : 0);
const HAS_SHIFT = new Set([T.TRACKS, T.ARTISTS, T.ALBUMS]);

/** Divide as linhas de uma tabela em páginas. */
function paginate(rows) {
  const pages = [];
  let used = 0;
  for (const row of rows) {
    if (HEADER + row.length + indexSize(1) > PAGE) throw new Error(tr('error.textTooLong'));
    const page = pages.at(-1);
    if (page && page.length < MAX_ROWS && HEADER + used + row.length + indexSize(page.length + 1) <= PAGE) {
      page.push(row);
      used += row.length;
    } else {
      pages.push([row]);
      used = row.length;
    }
  }
  return pages;
}

function pageHeader(page, index, type, next, sequence) {
  page.writeUInt32LE(index, 0x04);
  page.writeUInt32LE(type, 0x08);
  page.writeUInt32LE(next, 0x0c);
  page.writeUInt32LE(sequence, 0x10);
}

function indexPage(index, type, next, firstData) {
  const page = Buffer.alloc(PAGE);
  pageHeader(page, index, type, next, 1);
  page[0x1b] = 0x64;
  page.writeUInt32LE(0x1fff1fff, 0x20);
  page.writeUInt32LE(0x3ec, 0x24);
  page.writeUInt32LE(index, 0x28);
  page.writeUInt32LE(firstData, 0x2c);
  page.writeUInt32LE(NO_PAGE, 0x30);
  page.writeUInt16LE(0x1fff, 0x3a);
  for (let at = 0x3c; at < PAGE - 20; at += 4) page.writeUInt32LE(0x1ffffff8, at);
  return page;
}

function dataPage(rows, index, type, next, sequence) {
  const page = Buffer.alloc(PAGE);
  pageHeader(page, index, type, next, sequence);
  let used = 0;
  rows.forEach((row, i) => {
    row.copy(page, HEADER + used);
    if (HAS_SHIFT.has(type)) page.writeUInt16LE(0x20 * i, HEADER + used + 2);
    const group = PAGE - Math.floor(i / 16) * 36;
    page.writeUInt16LE(used, group - 6 - 2 * (i % 16));
    for (const at of [group - 4, group - 2]) page.writeUInt16LE(page.readUInt16LE(at) | (1 << i % 16), at);
    used += row.length;
  });
  page.writeUIntLE(rows.length | (rows.length << 13), 0x18, 3);
  page[0x1b] = 0x24;
  page.writeUInt16LE(PAGE - HEADER - used - indexSize(rows.length), 0x1c);
  page.writeUInt16LE(used, 0x1e);
  page.writeUInt16LE(rows.length, 0x20);
  return page;
}

/**
 * db: { date: 'AAAA-MM-DD', tracks, artists, albums, keys, artworks, playlists }
 * Cada playlist: { id, parent, order, name, folder, tracks: [ids] }.
 */
export function buildPdb(db) {
  const tables = rowsOf(db).map(paginate);
  // Páginas 2n+1 e 2n+2 são da tabela n (índice e primeiros dados); o resto vem depois.
  let free = TABLES * 2 + 1;
  const layout = tables.map((pages, type) => pages.map((_, i) => (i ? free++ : type * 2 + 2)));
  // Cada tabela com dados aponta para uma página ainda inexistente, onde ela cresceria.
  const spare = {};
  for (const type of [T.HISTORY, ...tables.keys()]) if (tables[type].length) spare[type] ??= free++;
  const pages = layout.reduce((n, numbers) => Math.max(n, ...numbers), TABLES * 2) + 1;
  const file = Array.from({ length: pages }, () => Buffer.alloc(PAGE));
  const [head] = file;
  // As tabelas fixas repetem os números de transação de um export real; o do arquivo é sempre maior.
  const sequences = { [T.COLORS]: 2, [T.COLUMNS]: 3, [T.MENUS]: 4, [T.SORTS]: 5, [T.HISTORY]: 1 };

  layout.forEach((numbers, type) => {
    const first = type * 2 + 1;
    const candidate = spare[type] ?? first + 1;
    file[first] = indexPage(first, type, first + 1, numbers[0] ?? NO_PAGE);
    numbers.forEach((n, i) => {
      file[n] = dataPage(tables[type][i], n, type, numbers[i + 1] ?? candidate, sequences[type] ?? 8);
    });
    [type, candidate, first, numbers.at(-1) ?? first].forEach((v, i) => head.writeUInt32LE(v, 0x1c + type * 16 + i * 4));
  });
  [0, PAGE, TABLES, free, 5, 9].forEach((v, i) => head.writeUInt32LE(v, i * 4));
  return Buffer.concat(file);
}

// ---- Leitura ----

function decodeString(buf, at) {
  const flag = buf[at];
  if (flag & 1) return buf.toString('latin1', at + 1, at + (flag >> 1));
  const end = at + buf.readUInt16LE(at + 1);
  return buf.toString(flag === 0x90 ? 'utf16le' : 'latin1', at + 4, end);
}

/** Caminhos das músicas de um export.pdb, para reconhecer um pendrive que não foi feito pelo Kura. */
export function readTrackPaths(buf) {
  if (buf.length < PAGE || buf.length % PAGE || buf.readUInt32LE(4) !== PAGE) throw new Error('export.pdb desconhecido');
  const paths = [];
  for (let base = PAGE; base < buf.length; base += PAGE) {
    if (buf.readUInt32LE(base + 4) !== base / PAGE || buf.readUInt32LE(base + 8) !== T.TRACKS || buf[base + 0x1b] & 0x40) continue;
    const slots = buf.readUIntLE(base + 0x18, 3) & 0x1fff;
    for (let i = 0; i < slots; i++) {
      const group = base + PAGE - Math.floor(i / 16) * 36;
      if (!((buf.readUInt16LE(group - 4) >> i % 16) & 1)) continue;
      const row = base + HEADER + buf.readUInt16LE(group - 6 - 2 * (i % 16));
      paths.push(decodeString(buf, row + buf.readUInt16LE(row + 0x5e + 40)));
    }
  }
  return paths;
}
