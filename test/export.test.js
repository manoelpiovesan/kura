import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { isReadable, parseMounts, parseWindows } from '../src/main/drives.js';
import { buildPlaylists, compatibility, UsbExport } from '../src/main/export.js';
import { Library } from '../src/main/library.js';
import { anlzFolder, beatGrid, readCues } from '../src/main/rekordbox/anlz.js';
import { buildPdb, encodeString, readTrackPaths } from '../src/main/rekordbox/pdb.js';
import { rekordboxWaves } from '../src/renderer/lib/rekordbox-wave.js';

const empty = { date: '2022-02-02', tracks: [], artists: [], albums: [], keys: [], artworks: [], playlists: [] };
const META = { title: '', artist: 'Ártista', album: 'Disco', duration: 8, codec: 'PCM', bitrate: 1411200, sampleRate: 44100, bits: 16 };

/** WAV mínimo; `extensible` usa o cabeçalho que CDJs antigos recusam. */
function wav(seed, extensible = false) {
  const fmt = Buffer.alloc(extensible ? 40 : 16);
  fmt.writeUInt16LE(extensible ? 0xfffe : 1, 0);
  fmt.writeUInt16LE(2, 2);
  fmt.writeUInt32LE(44100, 4);
  fmt.writeUInt16LE(16, 14);
  if (extensible) fmt.writeUInt16LE(1, 24);
  const chunk = (id, body) => Buffer.concat([Buffer.from(id), Buffer.from(Uint32Array.of(body.length).buffer), body]);
  const body = Buffer.concat([Buffer.from('WAVE'), chunk('fmt ', fmt), chunk('data', Buffer.alloc(400 + seed, seed))]);
  return chunk('RIFF', body);
}

async function setup(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kura-usb-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const music = path.join(dir, 'Músicas');
  const usb = path.join(dir, 'usb');
  await fs.mkdir(path.join(music, 'House', 'Deep'), { recursive: true });
  await fs.mkdir(usb);
  await fs.writeFile(path.join(music, 'House', 'Um: dois?.wav'), wav(1, true));
  await fs.writeFile(path.join(music, 'House', 'Deep', 'Três.wav'), wav(2));
  await fs.writeFile(path.join(music, 'solta.wav'), wav(3));
  await fs.writeFile(path.join(music, 'House', 'x.ogg'), 'ogg');
  const library = new Library(music, { annotations: {}, save() {} });
  await library.scan();
  const make = (free = 1e9) => new UsbExport({
    root: usb, library, metaOf: async () => META, keyName: () => '6A', free: async () => free,
    thumbs: async (track) => ({ small: Buffer.from(`p${track.size}`), large: Buffer.from('g') }),
  });
  const id = (file) => [...library.tracks.values()].find((x) => x.file === file).id;
  const run = async (folders, free, excluded = [], removals = []) => {
    const e = make(free);
    const plan = await e.plan(folders, true, excluded, removals);
    await e.start();
    for (const w of plan.work) {
      if (w.grid) library.setAnalysis(w.id, { bpm: 120, first: 0.5, key: 'Gm' });
      await e.track(w.id, w.waves ? rekordboxWaves(new Float32Array(22050 * 8).fill(0.5)) : null);
    }
    return { plan, count: await e.finish() };
  };
  const files = async () => (await fs.readdir(usb, { recursive: true, withFileTypes: true }))
    .filter((f) => f.isFile()).map((f) => path.relative(usb, path.join(f.parentPath, f.name))).sort();
  const pdb = () => fs.readFile(path.join(usb, 'PIONEER/rekordbox/export.pdb'));
  return { music, usb, library, make, id, run, files, pdb };
}

test('sem músicas, o banco é idêntico ao de um pendrive vazio do rekordbox 6', () => {
  assert.equal(createHash('sha1').update(buildPdb(empty)).digest('hex'), '3a13c0d58f97d8d3abeacd7625b21f72aa0a9885');
});

test('textos do banco: curto, longo e com acento', () => {
  assert.deepEqual([...encodeString('ON')], [7, 0x4f, 0x4e]);
  assert.equal(encodeString('a'.repeat(127))[0], 0x40);
  assert.equal(encodeString('é')[0], 0x90);
});

test('muitas músicas ocupam várias páginas e todas são lidas de volta', () => {
  const tracks = Array.from({ length: 900 }, (_, i) => ({
    id: i + 1, path: `/Contents/Coleção/Música ${i}.mp3`, title: `Música ${i}`, artistId: 0, albumId: 0, keyId: 0, artworkId: 0,
    bpm: 128, rating: 3, comment: '', duration: 300, size: 1, sampleRate: 44100, bits: 16, bitrate: 320, fileType: 1, added: '2026-01-01', analyzed: '', analyzePath: '',
  }));
  const pdb = buildPdb({ ...empty, tracks, playlists: [{ id: 1, parent: 0, order: 0, name: 'Tudo', folder: false, tracks: tracks.map((x) => x.id) }] });
  assert.deepEqual(readTrackPaths(pdb).sort(), tracks.map((x) => x.path).sort());
  // Em toda página, cabeçalho + linhas + espaço livre + índice fecham 4096 bytes.
  for (let p = 4096; p < pdb.length; p += 4096) {
    if (pdb[p + 0x1b] !== 0x24) continue;
    const n = pdb.readUIntLE(p + 0x18, 3) & 0x1fff;
    assert.equal(0x28 + pdb.readUInt16LE(p + 0x1c) + pdb.readUInt16LE(p + 0x1e) + Math.floor(n / 16) * 36 + (n % 16 ? 4 + 2 * (n % 16) : 0), 4096);
  }
});

test('pasta da análise segue a regra do rekordbox', () => {
  assert.equal(anlzFolder('/Contents/UnknownArtist/UnknownAlbum/NOISE.wav'), '/PIONEER/USBANLZ/P019/00020AA9');
});

test('a grade começa antes do primeiro "1" e respeita o silêncio do MP3', () => {
  const beats = beatGrid({ bpm: 120, first: 1.2, duration: 4, lead: 0.025 });
  assert.deepEqual(beats.slice(0, 4), [{ beat: 3, ms: 225 }, { beat: 4, ms: 725 }, { beat: 1, ms: 1225 }, { beat: 2, ms: 1725 }]);
  assert.deepEqual(beatGrid({ bpm: 0, first: 0, duration: 4 }), []);
});

test('formatos: o que toca, o que só toca nos novos e o que fica de fora', () => {
  const check = (ext, meta = {}, size = 1) => compatibility({ ext, size }, { ...META, ...meta });
  assert.equal(check('wav'), 'ok');
  assert.equal(check('mp3', { bits: 0 }), 'ok');
  assert.equal(check('flac'), 'new');
  assert.equal(check('wav', { sampleRate: 96000 }), 'new');
  assert.match(check('ogg'), /OGG/);
  assert.equal(check('wav', { bits: 32 }), 'ok'); // o WAV é convertido para 24 bits na cópia
  assert.match(check('flac', { bits: 32 }), /32 bits/);
  assert.match(check('aiff', { bits: 32 }), /32 bits/);
  assert.match(check('wav', {}, 5e9), /4 GB/);
});

test('pastas viram playlists; energia e tags também', () => {
  const nodes = buildPlaylists([
    { id: 1, folder: 'House', energy: 4, tags: ['vocal'] }, { id: 2, folder: 'House/Deep', energy: 0, tags: [] }, { id: 3, folder: '', energy: 4, tags: [] },
  ], true);
  const full = (n) => (n.parent ? `${full(nodes.find((p) => p.id === n.parent))}/` : '') + n.name;
  assert.deepEqual(nodes.map((n) => [full(n), n.tracks]), [
    ['House', undefined], ['House/House', [1]], ['House/Deep', [2]], ['Sem pasta', [3]],
    ['Energia', undefined], ['Energia/4', [1, 3]], ['Tags', undefined], ['Tags/vocal', [1]],
  ]);
});

test('exporta, reaproveita o que já está lá e remove só o que é do Kura', async (t) => {
  const { usb, music, library, id, run, files, pdb } = await setup(t);
  await fs.mkdir(path.join(usb, 'Contents'));
  await fs.writeFile(path.join(usb, 'Contents', 'minha.txt'), 'x');
  const original = await fs.readFile(path.join(music, 'House', 'Um: dois?.wav'));

  const first = await run(['House', '.']);
  assert.equal(first.count, 3);
  assert.deepEqual(first.plan.skipped.map((s) => s.file), ['x.ogg']);
  assert.deepEqual(readTrackPaths(await pdb()).sort(), ['/Contents/House/Deep/Três.wav', '/Contents/House/Um_ dois_.wav', '/Contents/solta.wav']);
  assert.ok(!(await files()).some((f) => f.endsWith('.kura-tmp')));

  // A cópia muda só os 2 bytes do cabeçalho; o original não muda.
  const copy = await fs.readFile(path.join(usb, 'Contents/House/Um_ dois_.wav'));
  assert.equal(copy.readUInt16LE(20), 1);
  assert.equal(Buffer.compare(copy.subarray(22), original.subarray(22)), 0);
  assert.equal(Buffer.compare(await fs.readFile(path.join(music, 'House', 'Um: dois?.wav')), original), 0);

  assert.equal((await run(['House', '.'])).plan.work.length, 0);

  // Mover no Kura não copia de novo.
  await library.moveTracks([id('solta.wav')], 'House/Deep');
  const moved = await run(['House']);
  assert.equal(moved.plan.work.length, 0);
  assert.equal(moved.plan.removed, 0);

  // Marcar só uma pasta não tira o resto do pendrive.
  const kept = await run(['House/Deep']);
  assert.equal(kept.plan.removed, 0);
  assert.equal(kept.plan.selected, 2); // só as da pasta marcada; as outras seguem no pendrive
  assert.equal(kept.plan.total, 3);
  assert.equal(kept.count, 3);

  // Só a lixeira remove.
  const last = await run([], undefined, [], ['House/Deep']);
  assert.equal(last.plan.removed, 2);
  assert.deepEqual((await files()).map((f) => f.replaceAll('\\', '/')).filter((f) => f.startsWith('Contents')), ['Contents/House/Um_ dois_.wav', 'Contents/minha.txt']);
  assert.equal((await files()).map((f) => f.replaceAll('\\', '/')).filter((f) => f.startsWith('PIONEER/USBANLZ')).length, 2);
  assert.equal((await files()).map((f) => f.replaceAll('\\', '/')).filter((f) => f.startsWith('PIONEER/Artwork')).length, 2);
});

test('tirar uma subpasta da seleção não a remove; a lixeira remove só ela', async (t) => {
  const { make, run, files, pdb } = await setup(t);
  assert.equal((await run(['House'])).count, 2);

  const unselected = await run(['House'], undefined, ['House/Deep']);
  assert.equal(unselected.plan.removed, 0);
  assert.equal(unselected.count, 2);

  const removed = await run(['House'], undefined, ['House/Deep'], ['House/Deep']);
  assert.equal(removed.plan.removed, 1);
  assert.equal(removed.plan.work.length, 0);
  assert.deepEqual(readTrackPaths(await pdb()).length, 1);
  assert.ok(!(await files()).some((f) => f.includes('Deep')));

  // Fora da lixeira e dentro da seleção, a subpasta volta a ser copiada.
  const back = await run(['House'], undefined, []);
  assert.equal(back.plan.work.length, 1);
  assert.equal(back.count, 2);
});

test('sem pasta marcada nada sai; com tudo na lixeira, remove o que é do Kura e deixa o resto do pendrive', async (t) => {
  const { usb, run, files: listed, pdb } = await setup(t);
  const files = async () => (await listed()).map((f) => f.replaceAll('\\', '/'));
  await fs.mkdir(path.join(usb, 'Contents'));
  await fs.writeFile(path.join(usb, 'Contents', 'minha.txt'), 'x');
  assert.equal((await run(['House', '.'])).count, 3);

  const same = await run([]);
  assert.equal(same.plan.removed, 0);
  assert.equal(same.count, 3);

  const none = await run([], undefined, [], ['House', '.']);
  assert.equal(none.plan.total, 0);
  assert.equal(none.plan.removed, 3);
  assert.equal(none.count, 0);
  assert.deepEqual(readTrackPaths(await pdb()), []);
  assert.deepEqual((await files()).filter((f) => f.startsWith('Contents')), ['Contents/minha.txt']);
  assert.deepEqual((await files()).filter((f) => f.startsWith('PIONEER/USBANLZ') || f.startsWith('PIONEER/Artwork')), []);
});

test('mostra o que já está no pendrive, e só o que o CDJ encontra', async (t) => {
  const { music, library, make, id, run } = await setup(t);
  assert.deepEqual((await make().content()).tracks, []);
  await run(['House/Deep']);
  const names = async () => (await make().content()).tracks.map((x) => [x.folder, x.file, x.id !== null]).sort();
  assert.deepEqual(await names(), [['House/Deep', 'Três.wav', true]]);

  // Copiada, mas a exportação parou antes de entrar no banco: o CDJ ainda não a vê.
  const e = make();
  await e.plan(['House/Deep', '.'], true);
  await e.start();
  await e.track(id('solta.wav'), null);
  await e.abort();
  assert.equal((await names()).length, 1);

  await fs.rm(path.join(music, 'House', 'Deep', 'Três.wav'));
  await library.scan();
  assert.deepEqual(await names(), [['House/Deep', 'Três.wav', false]]);
});

test('corrigir a grade refaz a análise sem copiar o áudio e mantém as cues do CDJ', async (t) => {
  const { usb, library, make, id, run } = await setup(t);
  await run(['.']);
  const base = path.join(usb, anlzFolder('/Contents/solta.wav'), 'ANLZ0000.DAT');
  const cue = Buffer.concat([Buffer.from('PCOB'), Buffer.from([0, 0, 0, 24, 0, 0, 0, 28, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0]), Buffer.from('cue!')]);
  const dat = await fs.readFile(base);
  const marked = Buffer.concat([dat.subarray(0, -24), cue]);
  marked.writeUInt32BE(marked.length, 8);
  await fs.writeFile(base, marked);

  library.setAnalysis(id('solta.wav'), { bpm: 121, first: 0.4, key: 'Gm' });
  const plan = await make().plan(['.'], true);
  assert.equal(plan.bytes, 0);
  assert.deepEqual(plan.work.map((w) => [w.waves, w.grid]), [[true, false]]);
  await run(['.']);
  const after = await fs.readFile(base);
  assert.equal(readCues(after).at(-1).toString('latin1', 24), 'cue!');
  assert.equal(after.readUInt32BE(8), after.length);
});

test('exportação interrompida continua de onde parou', async (t) => {
  const { make, run, pdb } = await setup(t);
  await run(['.']);
  const before = await pdb();
  const e = make();
  const plan = await e.plan(['House'], true);
  await e.start();
  await e.track(plan.work[0].id, null);
  await e.abort();
  assert.equal(Buffer.compare(await pdb(), before), 0);

  // Marcando outra pasta, a cópia que ficou pela metade é descartada em vez de terminada.
  const other = await make().plan(['.'], true);
  assert.equal(other.bytes, 0);
  assert.equal(other.removed, 1);
  const next = await run(['House']);
  assert.equal(next.count, 3); // as duas de House e a que já estava no pendrive
  assert.ok(next.plan.bytes < plan.bytes);
});

test('cancelar interrompe a cópia no meio e não deixa sobra', async (t) => {
  const { music, usb, library, id, make, files } = await setup(t);
  await fs.writeFile(path.join(music, 'grande.wav'), Buffer.alloc(10 * 1024 * 1024, 7));
  await library.scan();
  const seen = [];
  const e = make();
  e.onProgress = (bytes) => { seen.push(bytes); e.stop(); };
  await e.plan(['.'], true);
  await e.start();
  await assert.rejects(e.track(id('grande.wav'), null), /cancelada/);
  await e.abort();
  assert.deepEqual(seen, [4 * 1024 * 1024]);
  assert.ok(!(await files()).some((f) => f.includes('grande')));

  const again = make();
  again.onProgress = (bytes) => seen.push(bytes);
  await again.plan(['.'], true);
  await again.start();
  await again.track(id('grande.wav'), null);
  assert.equal(seen.at(-1), 10 * 1024 * 1024);
  assert.equal(Buffer.compare(await fs.readFile(path.join(usb, 'Contents/grande.wav')), await fs.readFile(path.join(music, 'grande.wav'))), 0);
});

test('pendrive cheio: libera antes o que saiu da seleção, e segue válido se parar no meio', async (t) => {
  const { make, run, files } = await setup(t);
  await run(['.']);
  const e = make(409_800);
  const plan = await e.plan(['House/Deep'], true, [], ['.']);
  assert.equal(plan.fits, true);
  await e.start();
  assert.ok(!(await files()).includes('Contents/solta.wav'));
  await e.abort();
  assert.equal((await run(['House/Deep'], undefined, [], ['.'])).count, 1);
  assert.equal((await make(10).plan(['House'], true)).fits, false);
});

test('recusa pendrive com biblioteca de outro programa ou registro adulterado', async (t) => {
  const { usb, make, run } = await setup(t);
  await run(['.']);
  const manifest = path.join(usb, 'PIONEER/kura.json');
  const good = JSON.parse(await fs.readFile(manifest, 'utf8'));
  for (const bad of ['/Contents/../../fora.wav', '/etc/passwd', '/Contents/..\\..\\fora.wav']) {
    await fs.writeFile(manifest, JSON.stringify({ ...good, files: { [bad]: { size: 1 } } }));
    await assert.rejects(make().plan(['House'], true), /danificado/);
  }
  await fs.rm(manifest);
  await assert.rejects(make().plan(['House'], true), /outro programa/);
});

test('encontra os pendrives do Linux e do Windows', () => {
  assert.deepEqual(parseMounts('/dev/sda1 / ext4 rw 0 0\n/dev/sdb1 /media/dj/MEU\\040PEN vfat rw 0 0\n/dev/sdc1 /run/media/dj/X exfat rw 0 0\n'), [
    { root: '/media/dj/MEU PEN', name: 'MEU PEN', type: 'vfat' }, { root: '/run/media/dj/X', name: 'X', type: 'exfat' },
  ]);
  assert.deepEqual(parseWindows('{"DeviceID":"E:","VolumeName":"SET","FileSystem":"FAT32"}'), [{ root: 'E:\\', name: 'SET (E:)', type: 'FAT32' }]);
  assert.deepEqual(parseWindows(''), []);
  assert.equal(isReadable('FAT32') && !isReadable('NTFS') && !isReadable('exfat'), true);
});

test('WAV de 32 bits é convertido para 24 na cópia, com [24bits] no título, e não é copiado de novo', async (t) => {
  const { music, usb, library, files, pdb } = await setup(t);
  const frames = 4000;
  const body = Buffer.alloc(frames * 8);
  for (let i = 0; i < frames * 2; i++) body.writeFloatLE(Math.sin(i / 20) * 0.5, i * 4);
  const fmt = Buffer.alloc(16);
  Object.entries({ 0: [3, 2], 2: [2, 2], 4: [48000, 4], 8: [48000 * 8, 4], 12: [8, 2], 14: [32, 2] }).forEach(([at, [v, n]]) => (n === 2 ? fmt.writeUInt16LE(v, Number(at)) : fmt.writeUInt32LE(v, Number(at))));
  const chunk = (name, data) => Buffer.concat([Buffer.from(name), Buffer.from(Uint32Array.of(data.length).buffer), data]);
  await fs.writeFile(path.join(music, 'f32.wav'), chunk('RIFF', Buffer.concat([Buffer.from('WAVE'), chunk('fmt ', fmt), chunk('data', body)])));
  await fs.writeFile(path.join(music, 'f32.flac'), 'flac');
  await library.scan();

  const meta = (track) => ({ ...META, bits: track.file.startsWith('f32') ? 32 : 16 });
  const make = () => new UsbExport({
    root: usb, library, metaOf: async (track) => meta(track), keyName: () => '6A', free: async () => 1e9, thumbs: async () => null,
  });
  const run = async () => {
    const e = make();
    const plan = await e.plan(['.'], true);
    await e.start();
    for (const w of plan.work) await e.track(w.id, null);
    return { plan, count: await e.finish() };
  };

  const first = await run();
  assert.equal(first.plan.converted, 1);
  assert.deepEqual(first.plan.skipped.map((s) => [s.file, s.reason]), [['f32.flac', 'CDJs não tocam áudio de 32 bits']]);
  const copy = await fs.readFile(path.join(usb, 'Contents/f32.wav'));
  assert.equal(copy.readUInt16LE(34), 24);
  assert.equal(copy.length, 44 + frames * 2 * 3);
  assert.ok((await pdb()).includes(encodeString('f32 [24bits]')));
  assert.ok(!(await files()).some((f) => f.endsWith('.kura-tmp')));
  assert.equal((await fs.stat(path.join(music, 'f32.wav'))).size, 44 + frames * 8); // o original não muda

  // Na próxima, o arquivo de 24 bits que já está lá vale: nada é copiado nem convertido.
  const again = await run();
  assert.equal(again.plan.bytes, 0);
  assert.equal(again.plan.converted, 0);
  assert.equal(again.count, first.count);
  assert.equal((await fs.stat(path.join(usb, 'Contents/f32.wav'))).size, copy.length);
});
