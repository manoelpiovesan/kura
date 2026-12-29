// Apaga os dados que o Kura criou. Só nomes conhecidos, dentro da pasta de dados do app:
// nunca a pasta de músicas, o pendrive ou os arquivos do próprio Electron.
import fs from 'node:fs';
import path from 'node:path';

// Os três JSONs, o temporário da gravação e as cópias de arquivos ilegíveis.
const FILES = /^(config|library|cache)\.json(\.tmp|\.corrompido-\d+)?$/;

// Em cada pasta do app, o que ele mesmo cria: waveforms (SHA-1) e downloads incompletos.
const FOLDERS = { peaks: /^[0-9a-f]{40}$/, downloads: /^d-/ };

/** Síncrono de propósito: nada do app consegue gravar no meio. Devolve o que não pôde ser apagado. */
export function deleteAppData(dir) {
  const failed = [];
  const list = (folder) => {
    try {
      return fs.readdirSync(folder, { withFileTypes: true });
    } catch (err) {
      if (err.code !== 'ENOENT') failed.push(folder);
      return [];
    }
  };
  const remove = (target) => {
    try {
      fs.rmSync(target, { recursive: true, force: true });
    } catch {
      failed.push(target);
    }
  };

  for (const entry of list(dir)) {
    const full = path.join(dir, entry.name);
    if (FILES.test(entry.name) && !entry.isDirectory()) remove(full);
    else if (Object.hasOwn(FOLDERS, entry.name) && entry.isDirectory()) {
      for (const child of list(full)) {
        if (FOLDERS[entry.name].test(child.name)) remove(path.join(full, child.name));
      }
      try {
        fs.rmdirSync(full); // fica se sobrou algo que não é do Kura
      } catch { /* não está vazia */ }
    }
  }
  return failed;
}
