import type { Language } from "./i18n"

export type Theme = "dark" | "light"

export type Track = {
  id: number; path: string; folder: string; file: string; ext: string
  size: number; mtime: number; added: number; energy: number; tags: string[]
  bpm: number; first: number; key: string
  /** Falso também quando a grade é de uma versão antiga da detecção; ela aparece até ser refeita. */
  analyzed: boolean
  customTitle: string; customArtist: string
}
export type Meta = { title: string; artist: string; album: string; duration: number; bitrate: number }
export type Sort = { key: SortKey; dir: 1 | -1 }
export type Buy = { url: string; name: string; kind: "gate" | "store" | "other"; title: string }
/** Música do SoundCloud na tela Explorar. */
export type Remote = {
  id: number; title: string; artist: string; duration: number; thumb: string; url: string; preview: boolean
  /** O artista liberou o arquivo original. */
  file: boolean
  buy: Buy | null
}
export type YoutubeResult = { id: string; title: string; channel: string; duration: number; thumb: string; url: string }
export type Source = "likes" | "uploads"
export type KeyNotation = "camelot" | "name"
export type SortKey = "title" | "energy" | "tags" | "folder" | "ext" | "duration" | "bpm" | "key" | "bitrate"
export type Snapshot = { root: string; missing: boolean; folders: string[]; tracks: Track[] }
export type MoveResult = { moved: number; failed: { file: string; reason: string }[] }

export type Grid = { bpm: number; first: number; key: string }
export type Waves = Record<"preview" | "tiny" | "detail" | "colorPreview" | "colorDetail", Uint8Array>
export type Drive = { root: string; name: string; type: string; readable: boolean; size: number; free: number }
/** Música que já está no pendrive; `id` nulo quando a original saiu da coleção. */
export type DriveTrack = { id: number | null; folder: string; file: string; size: number }
export type Plan = {
  /** Músicas no pendrive depois da exportação; `selected`: as das pastas marcadas. */
  total: number; selected: number; /** Que serão convertidas para 24 bits na cópia. */ converted: number; bytes: number; removed: number; fits: boolean
  /** Músicas a copiar ou a analisar de novo. */
  work: { id: number; lead: number; grid: boolean; waves: boolean }[]
  /** Formatos que nenhum CDJ toca, e os que só tocam nos modelos recentes. */
  skipped: { file: string; reason: string }[]; recent: string[]
}

type Api = {
  init(): Snapshot & { volume: number; sort: Sort; keyNotation: KeyNotation; hiddenColumns: string[]; downloaded: string[]; language: Language; askLanguage: boolean; version: string; theme: Theme }
  setPreference(key: "volume" | "sort" | "keyNotation" | "hiddenColumns" | "language" | "theme", value: number | string[] | Sort | KeyNotation | Language | Theme): void
  resetData(): void
  setEnergy(ids: number[], energy: number): Track[]
  setAnalysis(id: number, grid: Grid & { manual?: boolean; replace?: boolean }): Track[]
  download(url: string): { added: string[]; skipped: string[] }
  cancelDownload(): void
  listDrives(): Drive[]
  driveContent(root: string): { folders: string[]; excluded: string[]; extras: boolean; tracks: DriveTrack[] }
  ejectDrive(root: string): void
  planExport(root: string, folders: string[], extras: boolean, excluded: string[], removals: string[]): Plan
  startExport(root: string, folders: string[], extras: boolean, excluded: string[], removals: string[]): Plan
  exportTrack(id: number, waves: Waves | null): boolean
  finishExport(): number
  stopExport(): void
  abortExport(): void
  soundcloudUser(): string
  soundcloudList(user: string, source: Source, next?: string): { tracks: Remote[]; next: string | null }
  downloadOriginal(id: number, title: string, page: string): { added: string[]; skipped: string[] }
  searchYoutube(query: string): YoutubeResult[]
  markDownloaded(keys: string[]): void
  openGate(url: string, mark: string): void
  openLink(url: string): void
  editTrack(id: number, change: { title: string; artist: string; name: string }): void
  editTags(ids: number[], change: { add?: string[]; remove?: string[] }): Track[]
  renameTag(from: string, to: string): void
  createFolder(parent: string, name: string): string
  moveTracks(ids: number[], folder: string): MoveResult
  moveFolder(path: string, change: { parent?: string; name?: string }): string
  undo(): MoveResult | null
  revealTrack(id: number): void
  revealFolder(path: string): void
  chooseRoot(): boolean
  getPeaks(id: number): Uint8Array | null
  savePeaks(id: number, peaks: Uint8Array): void
}

declare global {
  interface Window {
    api: {
      call(method: string, ...args: unknown[]): Promise<unknown>
      on(channel: "library", fn: (s: Snapshot) => void): void
      on(channel: "meta", fn: (items: (Meta & { id: number })[]) => void): void
      on(channel: "error", fn: (text: string) => void): void
      on(channel: "download", fn: (percent: number) => void): void
      on(channel: "export", fn: (bytes: number) => void): void
      on(channel: "gate", fn: (result: { added?: string[]; skipped?: string[]; error?: string; mark?: string; progress?: number; name?: string }) => void): void
    }
  }
}

/** Chama o processo principal, que é quem acessa o disco. */
export const call = <K extends keyof Api>(method: K, ...args: unknown[] & Partial<Parameters<Api[K]>>) =>
  window.api.call(method, ...args) as Promise<ReturnType<Api[K]>>
