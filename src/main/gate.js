// Janela para os "gates" de download grátis (Hypeddit, Droploud...): o usuário cumpre os passos da
// página e o Kura move o arquivo baixado direto para a pasta raiz da biblioteca.
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { t } from '../shared/i18n/index.js';
import { classifyLink } from '../shared/links.js';
import { AUDIO_EXTENSIONS, moveFile, UserError } from './library.js';

/** Só endereços http(s) de sites de gate. Outros links abrem no navegador do sistema. */
export function gateUrl(address) {
  const link = classifyLink(String(address ?? ''));
  if (!link || link.kind !== 'gate') throw new UserError(t('error.badAddress'));
  return link.url;
}

/** Nome sem pastas nem caracteres que o Windows não aceita. */
export function safeName(name) {
  const clean = String(name ?? '').replace(/\\/g, '/').split('/').pop().replace(/[<>:"|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, '').trim().slice(0, 180);
  return clean || 'download';
}

export const isAudio = (name) => AUDIO_EXTENSIONS.has(path.extname(name).slice(1).toLowerCase());

/**
 * Trata os downloads da sessão: baixa para a pasta temporária e, se for áudio, move para `root()`
 * sem sobrescrever nada. `report` recebe { progress, name } durante o download e, no fim,
 * { added, skipped } ou { error }.
 */
export function captureDownloads(session, { root, tmp, report }) {
  session.on('will-download', (_event, item) => {
    const name = safeName(item.getFilename());
    if (!isAudio(name)) {
      item.cancel();
      report({ error: t('error.gateNotAudio', { name }) });
      return;
    }
    // O caminho precisa ser definido já, senão o Electron abre a janela de "salvar como".
    mkdirSync(tmp, { recursive: true });
    const file = path.join(tmp, `${randomUUID()}-${name}`);
    item.setSavePath(file);
    report({ progress: 0, name });
    let last = 0;
    item.on('updated', () => {
      const total = item.getTotalBytes();
      const percent = total > 0 ? Math.min(99, Math.floor((item.getReceivedBytes() / total) * 100)) : 0;
      if (percent !== last) report({ progress: (last = percent), name });
    });
    item.on('done', async (_e, state) => {
      try {
        if (state !== 'completed') {
          if (state !== 'cancelled') report({ error: t('error.downloadFailed', { reason: state }) });
          return;
        }
        try {
          await moveFile(file, path.join(root(), name));
          report({ added: [name], skipped: [] });
        } catch (err) {
          if (!(err instanceof UserError)) throw err;
          report({ added: [], skipped: [name] });
        }
      } catch (err) {
        report({ error: err.message });
      } finally {
        await fs.rm(file, { force: true });
      }
    });
  });
}
