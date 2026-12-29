// Preferências gravadas em config.json.
import { suggestLanguage } from '../shared/i18n/index.js';
import { DEFAULT_HIDDEN } from '../shared/columns.js';
import { JsonStore } from './store.js';

// `language` vazio: ainda não foi escolhido, e a interface pergunta. `theme` vazio: segue o sistema.
export const CONFIG_DEFAULTS = {
  language: '', theme: '', root: '', volume: 1, sort: { key: 'title', dir: 1 }, keyNotation: 'camelot', hiddenColumns: DEFAULT_HIDDEN, downloaded: [], soundcloudUser: '', bounds: {}, maximized: false,
};

/** Acrescenta ao fim da lista o que ainda não está nela e guarda só os `max` mais recentes. */
export function remember(list, keys, max = 5000) {
  const known = new Set(list);
  const fresh = (Array.isArray(keys) ? keys : []).filter((k) => typeof k === 'string' && k.length > 0 && k.length <= 500 && !known.has(k));
  return [...list, ...new Set(fresh)].slice(-max);
}

export const loadConfig = (file) => new JsonStore(file, CONFIG_DEFAULTS);

/** Idioma com que o app abre e se é preciso perguntar (primeira abertura). */
export function startLanguage(config, systemLocale) {
  return config.language
    ? { language: config.language, ask: false }
    : { language: suggestLanguage(systemLocale), ask: true };
}
