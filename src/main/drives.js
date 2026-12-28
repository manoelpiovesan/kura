// Lista os pendrives conectados e diz se um CDJ consegue ler o sistema de arquivos deles.
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const READABLE = new Set(['vfat', 'msdos', 'fat', 'fat16', 'fat32', 'hfsplus']);

export const isReadable = (type) => READABLE.has(type.toLowerCase());

/** Linhas de /proc/mounts que são mídias removíveis. Espaços vêm como \040. */
export function parseMounts(text) {
  return text.split('\n').flatMap((line) => {
    const [, mount, type] = line.split(' ');
    if (!/^\/(run\/)?media\//.test(mount ?? '')) return [];
    const root = Buffer.from(mount.replace(/\\([0-7]{3})/g, (_, o) => String.fromCharCode(parseInt(o, 8))), 'latin1').toString();
    return [{ root, name: path.posix.basename(root), type }];
  });
}

/** Saída do PowerShell: um objeto quando há um só pendrive, lista quando há vários, vazio quando não há. */
export function parseWindows(json) {
  if (!json.trim()) return [];
  return [JSON.parse(json)].flat().map((d) => ({ root: `${d.DeviceID}\\`, name: `${d.VolumeName || 'Pendrive'} (${d.DeviceID})`, type: d.FileSystem ?? '' }));
}

async function find() {
  if (process.platform !== 'win32') return parseMounts(await fs.readFile('/proc/mounts', 'utf8'));
  const script = '[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-CimInstance Win32_LogicalDisk -Filter "DriveType=2" | Select-Object DeviceID,VolumeName,FileSystem | ConvertTo-Json -Compress';
  const { stdout } = await promisify(execFile)('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 15000 });
  return parseWindows(stdout);
}

export async function listDrives() {
  const drives = await Promise.all((await find()).map(async (d) => {
    const s = await fs.statfs(d.root).catch(() => null);
    return s?.blocks && { ...d, readable: isReadable(d.type), size: s.blocks * s.bsize, free: s.bavail * s.bsize };
  }));
  return drives.filter(Boolean);
}
