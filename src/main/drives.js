// Lista e ejeta os pendrives conectados e diz se um CDJ consegue ler o sistema de arquivos deles.
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { t } from '../shared/i18n/index.js';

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
  return [JSON.parse(json)].flat().map((d) => ({ root: `${d.DeviceID}\\`, name: `${d.VolumeName || t('drive.unnamed')} (${d.DeviceID})`, type: d.FileSystem ?? '' }));
}

const exec = promisify(execFile);
const powershell = async (script, timeout) =>
  (await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout })).stdout;

async function find() {
  if (process.platform !== 'win32') return parseMounts(await fs.readFile('/proc/mounts', 'utf8'));
  const script = '[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-CimInstance Win32_LogicalDisk -Filter "DriveType=2" | Select-Object DeviceID,VolumeName,FileSystem | ConvertTo-Json -Compress';
  return parseWindows(await powershell(script, 15000));
}

export async function listDrives() {
  const drives = await Promise.all((await find()).map(async (d) => {
    const s = await fs.statfs(d.root).catch(() => null);
    return s?.blocks && { ...d, readable: isReadable(d.type), size: s.blocks * s.bsize, free: s.bavail * s.bsize };
  }));
  return drives.filter(Boolean);
}

/**
 * Pede ao sistema para ejetar e só retorna true quando o pendrive saiu de fato.
 * `root` deve vir de listDrives. Se algum programa estiver usando o pendrive, o sistema recusa.
 */
export async function ejectDrive(root) {
  if (process.platform !== 'win32') {
    const { stdout } = await exec('findmnt', ['-no', 'SOURCE', '--mountpoint', root]);
    const device = stdout.trim();
    if (!await exec('udisksctl', ['unmount', '--no-user-interaction', '-b', device]).then(() => true, () => false)) return false;
    // Desmontado já é seguro; desligar a porta é um extra que nem todo leitor aceita.
    await exec('udisksctl', ['power-off', '--no-user-interaction', '-b', device]).catch(() => {});
    return true;
  }
  const letter = /^([A-Z]:)\\$/i.exec(root)?.[1];
  if (!letter) return false;
  // O comando do Explorer retorna antes de terminar, e é cancelado se o PowerShell fechar logo: por isso a espera.
  const script = `(New-Object -ComObject Shell.Application).Namespace(17).ParseName('${letter}').InvokeVerb('Eject'); `
    + `$d = [IO.DriveInfo]'${letter}'; for ($i = 0; $i -lt 40 -and $d.IsReady; $i++) { Start-Sleep -Milliseconds 250 }; if ($d.IsReady) { 'busy' } else { 'ok' }`;
  return (await powershell(script, 30000)).trim() === 'ok';
}
