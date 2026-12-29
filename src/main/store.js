import fs from 'node:fs';
import path from 'node:path';

/**
 * JSON em disco com escrita atômica (grava em arquivo temporário e renomeia).
 * Várias alterações seguidas viram uma única gravação.
 */
export class JsonStore {
  constructor(file, defaults) {
    this.file = file;
    this.timer = null;
    let data = {};
    try {
      data = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (err) {
      if (err.code !== 'ENOENT') {
        // Arquivo ilegível: guarda uma cópia em vez de sobrescrever as anotações.
        try { fs.copyFileSync(file, `${file}.corrompido-${Date.now()}`); } catch { /* nada a preservar */ }
      }
    }
    Object.assign(this, structuredClone(defaults), data);
    this.keys = Object.keys(defaults);
  }

  /** Abandona o que faltava gravar e ignora as próximas gravações. */
  discard() {
    clearTimeout(this.timer);
    this.timer = null;
    this.discarded = true;
  }

  save() {
    if (this.discarded) return;
    this.timer ??= setTimeout(() => this.flush(), 300);
  }

  flush() {
    if (!this.timer) return;
    clearTimeout(this.timer);
    this.timer = null;
    const data = Object.fromEntries(this.keys.map((k) => [k, this[k]]));
    const tmp = `${this.file}.tmp`;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const fd = fs.openSync(tmp, 'w');
      try {
        fs.writeSync(fd, JSON.stringify(data));
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      fs.renameSync(tmp, this.file);
    } catch (err) {
      this.onError?.(err);
      this.timer = setTimeout(() => this.flush(), 5000);
      this.timer.unref?.();
    }
  }
}
