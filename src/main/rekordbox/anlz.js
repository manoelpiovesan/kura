// Arquivos de análise do pendrive (PIONEER/USBANLZ/…/ANLZ0000.DAT e .EXT): grade, waveforms e cues.
//
// Adaptado de DJSync, Copyright (C) 2026 Pikkol0, GPL-3.0, https://github.com/Pikkol0/djsync
// O cálculo da pasta vem de rkbdb2xml (MIT). Formato documentado por Deep Symmetry.

const be32 = (...values) => {
  const buf = Buffer.alloc(values.length * 4);
  values.forEach((v, i) => buf.writeUInt32BE(v >>> 0, i * 4));
  return buf;
};

/** Um bloco: código, tamanho do cabeçalho, tamanho total, cabeçalho e conteúdo. */
const tag = (code, head, body = Buffer.alloc(0)) =>
  Buffer.concat([Buffer.from(code), be32(12 + head.length, 12 + head.length + body.length), head, body]);

function file(tags) {
  const body = Buffer.concat(tags);
  return Buffer.concat([Buffer.from('PMAI'), be32(0x1c, 0x1c + body.length, 1, 0x10000, 0x10000, 0), body]);
}

/** Pasta que o CDJ espera para uma música, a partir do caminho dela no pendrive. */
export function anlzFolder(devicePath) {
  let v = 0;
  for (let i = 0; i < devicePath.length; i++) {
    const c = devicePath.charCodeAt(i);
    const t = (Math.imul(v, 0x5bc9) + c) >>> 0;
    v = (Math.imul(t, 0x93b5) + c) >>> 0;
  }
  const r = v % 200003;
  const p = (r & 1) | ((r >> 1) & 2) | ((r >> 4) & 4) | ((r >> 4) & 8) | ((r >> 5) & 0x10) | ((r >> 8) & 0x20) | ((r >> 10) & 0x40);
  const hex = (n, size) => n.toString(16).toUpperCase().padStart(size, '0');
  return `/PIONEER/USBANLZ/P${hex(p, 3)}/${hex(r, 8)}`;
}

/** Batidas da música toda. `first` é um tempo "1", em segundos; `lead` é o silêncio que o CDJ toca e o app não. */
export function beatGrid({ bpm, first, duration, lead = 0 }) {
  if (!bpm) return [];
  const period = 60 / bpm;
  const beats = [];
  for (let k = Math.ceil(-(first + lead) / period); first + k * period < duration; k++) {
    beats.push({ beat: (((k % 4) + 4) % 4) + 1, ms: Math.round((first + k * period + lead) * 1000) });
  }
  return beats;
}

function gridTag(beats, bpm) {
  const body = Buffer.alloc(beats.length * 8);
  beats.forEach(({ beat, ms }, i) => {
    body.writeUInt16BE(beat, i * 8);
    body.writeUInt16BE(Math.round(bpm * 100), i * 8 + 2);
    body.writeUInt32BE(ms, i * 8 + 4);
  });
  return tag('PQTZ', be32(0, 0x80000, beats.length), body);
}

const emptyCues = {
  dat: [tag('PCOB', be32(1, 0, 0xffffffff)), tag('PCOB', be32(0, 0, 0xffffffff))],
  ext: [tag('PCOB', be32(1, 0, 0xffffffff)), tag('PCOB', be32(0, 0, 0xffffffff)), tag('PCO2', be32(1, 0)), tag('PCO2', be32(0, 0))],
};

/** Cues que o DJ gravou no CDJ ficam nestes arquivos; ao refazer a análise, eles são mantidos. */
export function readCues(buf) {
  const cues = [];
  if (!buf || buf.length < 0x1c || buf.toString('latin1', 0, 4) !== 'PMAI') return cues;
  for (let at = buf.readUInt32BE(4); at + 12 <= buf.length;) {
    const size = buf.readUInt32BE(at + 8);
    if (size < 12 || at + size > buf.length) break;
    if (/^PCO[B2]$/.test(buf.toString('latin1', at, at + 4))) cues.push(buf.subarray(at, at + size));
    at += size;
  }
  return cues;
}

/**
 * waves: { preview (400), tiny (100), detail (150/s), colorPreview (1200 × 6), colorDetail (150/s × 2) }
 * old: { dat, ext } já gravados no pendrive, se houver.
 */
export function buildAnlz({ path, beats, bpm, waves, old = {} }) {
  const name = Buffer.from(`${path}\0`, 'utf16le').swap16();
  const pathTag = tag('PPTH', be32(name.length), name);
  const wave = (code, data) => tag(code, be32(data.length, 0x10000), Buffer.from(data));
  const cues = (kind) => {
    const kept = readCues(old[kind]);
    return kept.length === emptyCues[kind].length ? kept : emptyCues[kind];
  };
  return {
    dat: file([pathTag, tag('PVBR', be32(0), Buffer.alloc(1604)), gridTag(beats, bpm), wave('PWAV', waves.preview), wave('PWV2', waves.tiny), ...cues('dat')]),
    ext: file([
      pathTag,
      tag('PWV3', be32(1, waves.detail.length, 0x960000), Buffer.from(waves.detail)),
      ...cues('ext'),
      tag('PWV5', be32(2, waves.colorDetail.length / 2, 0x960305), Buffer.from(waves.colorDetail)),
      tag('PWV4', be32(6, waves.colorPreview.length / 6, 0), Buffer.from(waves.colorPreview)),
    ]),
  };
}
