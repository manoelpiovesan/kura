// Colunas da lista de músicas. Título e tempo ficam sempre visíveis; as demais podem ser ocultadas.
export const HIDEABLE = ['energy', 'tags', 'bpm', 'key', 'bitrate', 'folder', 'ext'];

// O bitrate começa oculto para a lista de quem já usa o app não mudar de uma versão para outra.
export const DEFAULT_HIDDEN = ['bitrate'];

/** Aceita só colunas que existem, sem repetir. */
export const cleanHidden = (value) => (Array.isArray(value) ? HIDEABLE.filter((id) => value.includes(id)) : DEFAULT_HIDDEN);
