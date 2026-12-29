// Traduções usadas pela interface e pelo processo principal. Não depende do Electron nem do navegador.
import en from './en.js';
import es from './es.js';
import pt from './pt.js';

export const DICTIONARIES = { pt, en, es };

/** Cada idioma aparece com o próprio nome, para ser reconhecido por quem não lê o atual. */
export const LANGUAGES = {
  pt: { name: 'Português', locale: 'pt-BR' },
  en: { name: 'English', locale: 'en-US' },
  es: { name: 'Español', locale: 'es-ES' },
};

/** @typedef {keyof typeof LANGUAGES} Language */
/** @typedef {keyof typeof pt} Key */

/** @type {Language} */
let current = 'pt';

/** @param {unknown} value @returns {value is Language} */
export const isLanguage = (value) => typeof value === 'string' && Object.hasOwn(LANGUAGES, value);

/** @param {unknown} language */
export function setLanguage(language) {
  if (isLanguage(language)) current = language;
}

export const getLanguage = () => current;
export const locale = () => LANGUAGES[current].locale;

/** Idioma sugerido na primeira abertura, a partir do idioma do sistema ("es-AR"). @param {string} system @returns {Language} */
export function suggestLanguage(system) {
  const prefix = String(system ?? '').slice(0, 2).toLowerCase();
  return isLanguage(prefix) ? prefix : 'en';
}

/**
 * Texto no idioma atual. `{nome}` é trocado pelo parâmetro; números saem formatados no idioma.
 * Textos com plural escolhem a forma por `params.n`.
 * @param {Key} key
 * @param {Record<string, string | number>} [params]
 * @returns {string}
 */
export function t(key, params = {}) {
  const entry = DICTIONARIES[current][key];
  const text = typeof entry === 'string' ? entry : params.n === 1 ? entry.one : entry.other;
  return text.replace(/\{(\w+)\}/g, (all, name) => {
    const value = params[name];
    if (value === undefined) return all;
    return typeof value === 'number' ? value.toLocaleString(locale()) : value;
  });
}
