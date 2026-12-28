// O tom é guardado na grafia do rekordbox ("Gm"); aqui ele vira o que aparece na tela.

// Posição na roda Camelot: o índice mais 1 é o número.
const MINOR = ['Ab', 'Eb', 'Bb', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'F#', 'C#'];
const MAJOR = ['B', 'F#', 'C#', 'Ab', 'Eb', 'Bb', 'F', 'C', 'G', 'D', 'A', 'E'];

/** @param {string} key @returns {{ code: string, name: string, order: number } | null} */
export function camelot(key) {
  const minor = key.endsWith('m');
  const note = minor ? key.slice(0, -1) : key;
  const i = (minor ? MINOR : MAJOR).indexOf(note);
  if (i < 0) return null;
  return { code: `${i + 1}${minor ? 'A' : 'B'}`, name: `${note} ${minor ? 'minor' : 'major'}`, order: (i + 1) * 2 + (minor ? 0 : 1) };
}

/** Um formato por vez: "6A" ou "G minor". Vazio sem tom. @param {string} key @param {"camelot" | "name"} notation */
export function keyLabel(key, notation = 'camelot') {
  const c = camelot(key);
  if (!c) return '';
  return notation === 'name' ? c.name : c.code;
}
