// Preferências gravadas em config.json.
import { suggestLanguage } from '../shared/i18n/index.js';
import { DEFAULT_HIDDEN } from '../shared/columns.js';
import { JsonStore } from './store.js';

// `language` vazio: ainda não foi escolhido, e a interface pergunta. `theme` vazio: segue o sistema.
export const CONFIG_DEFAULTS = {
  language: '', theme: '', root: '', volume: 1, sort: { key: 'title', dir: 1 }, keyNotation: 'camelot', hiddenColumns: DEFAULT_HIDDEN, soundcloudUser: '', bounds: {}, maximized: false,
};

export const loadConfig = (file) => new JsonStore(file, CONFIG_DEFAULTS);

/** Idioma com que o app abre e se é preciso perguntar (primeira abertura). */
export function startLanguage(config, systemLocale) {
  return config.language
    ? { language: config.language, ask: false }
    : { language: suggestLanguage(systemLocale), ask: true };
}
