// Tira dos nomes os avisos de "free download" que costumam vir junto nas músicas baixadas.

const JUNK = /(?<![A-Za-z0-9])(?:free[\s_.-]*(?:download|dl|d\/l)|download[\s_.-]*free)(?![A-Za-z0-9])!*/gi;

/** @param {string} text @returns {string} o mesmo texto quando não há nada para tirar */
export function cleanName(text) {
  JUNK.lastIndex = 0;
  if (!JUNK.test(text)) return text;
  const clean = text
    .replace(JUNK, '')
    // separadores e enfeites que sobraram dentro ou em volta dos colchetes
    .replace(/([[({【])[\s\-–—|:*~+._]+/g, '$1')
    .replace(/[\s\-–—|:*~+._]+([\])}】])/g, '$1')
    .replace(/\[\s*\]|\(\s*\)|\{\s*\}|【\s*】|\*\s*\*/g, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s\-–—|:*~+_]+|[\s\-–—|:*~+_]+$/g, '');
  return clean || text;
}
