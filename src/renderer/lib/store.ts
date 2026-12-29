import { create } from "zustand"
import { toast } from "sonner"

import { call, type Meta, type MoveResult, type Snapshot, type Sort, type KeyNotation, type SortKey, type Theme, type Track } from "./api"
import { camelot } from "./camelot"
import { compare, fold, parentOf } from "./format"
import { setLanguage, t as tr, type Language } from "./i18n"

export const ALL = "*" // todas as músicas
export const LOOSE = "." // só as que estão fora de qualquer pasta

export type Item = Track & { title: string; artist: string; duration: number; /** kbps; 0 enquanto desconhecido. */ bitrate: number; search: string }
export type Picker = { kind: "tags" | "folder"; ids: number[]; anchor: { getBoundingClientRect(): DOMRect } }
export type Sheet = {
  title: string; text?: string; value?: string; placeholder?: string; action: string
  submit: (value: string) => unknown
}

type State = {
  ready: boolean; root: string; missing: boolean
  folders: string[]; tracks: Map<number, Item>; meta: Map<number, Meta>
  view: string; open: Set<string>
  query: string; energies: Set<number>; tags: Set<string>; anyTag: boolean; untagged: boolean
  sort: Sort
  keyNotation: KeyNotation
  /** Colunas da lista ocultadas pelo usuário. */
  hidden: string[]
  picked: Set<number>; anchor: number | null; focus: number | null
  picker: Picker | null; sheet: Sheet | null
  /** Música aberta no modal de edição. */
  editing: number | null
  language: Language; theme: Theme
  /** Primeira abertura: a pergunta do idioma está na tela. */
  askLanguage: boolean
  /** Biblioteca ou a tela de explorar e baixar. */
  mode: "library" | "explore"
  /** Versão do app, mostrada no rodapé das configurações. */
  version: string
  settings: boolean
}

export const useStore = create<State>(() => ({
  ready: false, root: "", missing: false,
  folders: [], tracks: new Map(), meta: new Map(),
  view: ALL, open: new Set(),
  query: "", energies: new Set(), tags: new Set(), anyTag: false, untagged: false,
  sort: { key: "title", dir: 1 },
  keyNotation: "camelot", hidden: [],
  picked: new Set(), anchor: null, focus: null,
  picker: null, sheet: null, editing: null,
  language: "pt", theme: "light", askLanguage: false, version: "", mode: "library", settings: false,
}))

const get = useStore.getState
export const set = useStore.setState

export const toggled = <T>(source: Set<T>, value: T) => {
  const next = new Set(source)
  if (!next.delete(value)) next.add(value)
  return next
}

/** Recalcula só quando alguma das entradas muda. */
function memo<R>(deps: (s: State) => unknown[], fn: (s: State) => R) {
  let last: unknown[] | undefined
  let value: R
  return (s: State): R => {
    const now = deps(s)
    if (!last || now.some((d, i) => d !== last![i])) {
      last = now
      value = fn(s)
    }
    return value
  }
}

// ---- Derivados ----

export const selectTags = memo((s) => [s.tracks, s.language], (s) => {
  const tags = new Set<string>()
  for (const t of s.tracks.values()) for (const tag of t.tags) tags.add(tag)
  return [...tags].sort(compare)
})

export const selectCounts = memo((s) => [s.tracks], (s) => {
  const counts = new Map<string, number>()
  const add = (key: string) => counts.set(key, (counts.get(key) ?? 0) + 1)
  for (const t of s.tracks.values()) {
    add(ALL)
    if (!t.folder) add(LOOSE)
    for (let f = t.folder; f; f = parentOf(f)) add(f)
  }
  return counts
})

const byTitle = (a: Item, b: Item) => compare(a.title, b.title)
const SORTS: Record<SortKey, (a: Item, b: Item) => number> = {
  title: byTitle,
  energy: (a, b) => a.energy - b.energy,
  tags: (a, b) => compare(a.tags.join(), b.tags.join()),
  folder: (a, b) => compare(a.folder, b.folder),
  ext: (a, b) => compare(a.ext, b.ext),
  duration: (a, b) => a.duration - b.duration,
  bitrate: (a, b) => a.bitrate - b.bitrate,
  bpm: (a, b) => a.bpm - b.bpm,
  key: (a, b) => (camelot(a.key)?.order ?? 0) - (camelot(b.key)?.order ?? 0),
}

export const selectList = memo(
  (s) => [s.tracks, s.view, s.query, s.energies, s.tags, s.anyTag, s.untagged, s.sort, s.language],
  (s) => {
    const terms = fold(s.query).split(/\s+/).filter(Boolean)
    const tags = [...s.tags]
    const list = [...s.tracks.values()].filter((t) => {
      if (s.view === LOOSE ? t.folder : s.view !== ALL && t.folder !== s.view && !t.folder.startsWith(`${s.view}/`)) return false
      if (s.energies.size && !s.energies.has(t.energy)) return false
      if (s.untagged && t.tags.length) return false
      const has = (tag: string) => t.tags.includes(tag)
      if (tags.length && !(s.anyTag ? tags.some(has) : tags.every(has))) return false
      return terms.every((term) => t.search.includes(term))
    })
    const by = SORTS[s.sort.key] ?? byTitle
    return list.sort((a, b) => by(a, b) * s.sort.dir || byTitle(a, b) || a.id - b.id)
  },
)

/** Seleção visível: ações em lote nunca atingem uma música escondida por filtro. */
export const selectPicked = memo((s) => [s.picked, selectList(s)], (s) => selectList(s).filter((t) => s.picked.has(t.id)).map((t) => t.id))

export const isFiltered = (s: State) => Boolean(s.query.trim() || s.energies.size || s.tags.size || s.untagged)

export const folderName = (path: string) =>
  path === ALL ? tr("folder.all") : path === LOOSE || path === "" ? tr("folder.loose") : path.split("/").pop()!

// ---- Entrada de dados ----

function item(t: Track, meta?: Meta): Item {
  const title = t.customTitle || meta?.title || t.file.slice(0, -(t.ext.length + 1))
  const artist = t.customArtist || (meta?.artist ?? "")
  return { ...t, title, artist, duration: meta?.duration ?? 0, bitrate: Math.round((meta?.bitrate ?? 0) / 1000), search: fold([title, artist, meta?.album ?? "", t.path, ...t.tags].join(" ")) }
}

/** Tags que deixaram de existir saem do filtro. */
function keepTags(tracks: Map<number, Item>) {
  const { tags } = get()
  if (!tags.size) return {}
  const known = new Set([...tracks.values()].flatMap((t) => t.tags))
  return { tags: new Set([...tags].filter((t) => known.has(t))) }
}

export function loadSnapshot(s: Snapshot) {
  const old = get()
  const fresh = s.root !== old.root
  const tracks = new Map(s.tracks.map((t) => [t.id, item(t, old.meta.get(t.id))]))
  const lost = old.view !== ALL && old.view !== LOOSE && !s.folders.includes(old.view)
  set({
    ready: true, root: s.root, missing: s.missing, folders: s.folders, tracks, ...keepTags(tracks),
    ...(fresh || lost ? { view: ALL } : {}),
    ...(fresh ? { open: new Set<string>(), picked: new Set<number>(), focus: null, anchor: null } : {}),
  })
}

export function loadMeta(items: (Meta & { id: number })[]) {
  const meta = new Map(get().meta)
  const tracks = new Map(get().tracks)
  for (const m of items) {
    meta.set(m.id, m)
    const t = tracks.get(m.id)
    if (t) tracks.set(m.id, item(t, m))
  }
  set({ meta, tracks })
}

export function patch(views: Track[]) {
  const { meta } = get()
  const tracks = new Map(get().tracks)
  for (const v of views) tracks.set(v.id, item(v, meta.get(v.id)))
  set({ tracks, ...keepTags(tracks) })
}

// ---- Configurações ----

export function applyLanguage(language: Language) {
  setLanguage(language)
  document.documentElement.lang = language
  set({ language })
}

/** Aplica na hora e guarda no processo principal. */
export function chooseLanguage(language: Language) {
  applyLanguage(language)
  void call("setPreference", "language", language)
}

export function chooseTheme(theme: Theme) {
  set({ theme })
  void call("setPreference", "theme", theme)
}

// ---- Ações ----

const attempt = <A extends unknown[]>(fn: (...args: A) => Promise<unknown>) => async (...args: A) => {
  try {
    await fn(...args)
  } catch (err) {
    toast.error((err as Error).message)
  }
}

export const setEnergy = attempt(async (ids: number[], energy: number) => patch(await call("setEnergy", ids, energy)))

export const toggleTag = attempt(async (ids: number[], name: string) => {
  // Reaproveita a grafia existente para não criar “House” e “house”.
  const tag = selectTags(get()).find((t) => t.toLocaleLowerCase() === name.toLocaleLowerCase()) ?? name
  const all = ids.every((id) => get().tracks.get(id)?.tags.includes(tag))
  patch(await call("editTags", ids, all ? { remove: [tag] } : { add: [tag] }))
})

export const undo = attempt(async () => {
  const r = await call("undo")
  if (!r) toast(tr("store.nothingToUndo"))
  else if (r.failed.length) toast.error(`${r.failed[0].file}: ${r.failed[0].reason}`)
  else toast(tr("store.undone"))
})
const undoAction = () => ({ duration: 8000, action: { label: tr("common.undo"), onClick: () => void undo() } })

function reportMove({ moved, failed }: MoveResult, folder: string) {
  if (failed.length) {
    const [first] = failed
    toast.error(failed.length > 1 ? tr("store.notMovedMany", { n: failed.length }) : tr("store.notMovedOne", { file: first.file }), {
      description: failed.length > 1 ? `${first.file}: ${first.reason}` : first.reason,
      ...(moved ? undoAction() : {}),
    })
  } else if (moved) {
    toast(tr("store.moved", { n: moved, folder: folder ? `“${folderName(folder)}”` : tr("store.mainFolder") }), undoAction())
  }
}

export const moveTracks = attempt(async (ids: number[], folder: string) => reportMove(await call("moveTracks", ids, folder), folder))

export const moveToNewFolder = attempt(async (ids: number[], name: string) => {
  const folder = await call("createFolder", "", name)
  reportMove(await call("moveTracks", ids, folder), folder)
})

export const moveFolder = attempt(async (path: string, parent: string) => {
  const to = await call("moveFolder", path, { parent })
  followFolder(path, to)
  toast(tr("store.folderMoved", { name: folderName(to) }), undoAction())
})

/** Mantém a pasta selecionada e aberta depois de renomear ou mover. */
function followFolder(from: string, to: string) {
  const swap = (p: string) => (p === from || p.startsWith(`${from}/`) ? to + p.slice(from.length) : p)
  const open = new Set([...get().open].map(swap))
  if (parentOf(to)) open.add(parentOf(to))
  set({ open, view: to })
}

export function newFolder(parent: string) {
  set({
    sheet: {
      title: tr("store.newFolderTitle"), text: parent ? tr("store.inside", { name: folderName(parent) }) : tr("store.atRoot"),
      value: "", placeholder: tr("store.folderName"), action: tr("common.create"),
      submit: async (name) => {
        const view = await call("createFolder", parent, name)
        const open = new Set(get().open)
        if (parent) open.add(parent)
        set({ view, open })
      },
    },
  })
}

export const newFolderHere = () => newFolder(get().view === ALL || get().view === LOOSE ? "" : get().view)

export const renameFolder = (path: string) => set({
  sheet: {
    title: tr("store.renameFolder"), value: folderName(path), action: tr("common.rename"),
    submit: async (name) => followFolder(path, await call("moveFolder", path, { name })),
  },
})

export const renameTag = (tag: string) => set({
  sheet: {
    title: tr("store.renameTag"), value: tag, action: tr("common.rename"),
    submit: (name) => {
      if (!name.trim()) throw new Error(tr("store.typeName"))
      return call("renameTag", tag, name)
    },
  },
})

export const removeTag = (tag: string) => set({
  sheet: {
    title: tr("store.removeTag", { tag }), text: tr("store.removeTagText"), action: tr("common.remove"),
    submit: () => call("renameTag", tag, ""),
  },
})

export const reveal = attempt((target: { track: number } | { folder: string }) =>
  "track" in target ? call("revealTrack", target.track) : call("revealFolder", target.folder))
export const chooseRoot = attempt(() => call("chooseRoot"))

export function toggleKeyNotation() {
  const next = get().keyNotation === "camelot" ? "name" : "camelot"
  set({ keyNotation: next })
  void call("setPreference", "keyNotation", next)
}

export function toggleColumn(id: string) {
  const { hidden, sort } = get()
  const next = hidden.includes(id) ? hidden.filter((h) => h !== id) : [...hidden, id]
  // Ordenar por uma coluna que sumiu deixaria a lista em uma ordem que ninguém vê.
  const reset = next.includes(sort.key) && sort.key !== "title" && sort.key !== "duration"
  set({ hidden: next, ...(reset ? { sort: { key: "title", dir: 1 } } : {}) })
  void call("setPreference", "hiddenColumns", next)
  if (reset) void call("setPreference", "sort", { key: "title", dir: 1 })
}

export function sortBy(key: SortKey) {
  const { sort } = get()
  const next: Sort = { key, dir: sort.key === key && sort.dir === 1 ? -1 : 1 }
  set({ sort: next })
  void call("setPreference", "sort", next)
}

export const clearFilters = () => set({ query: "", energies: new Set(), tags: new Set(), untagged: false })

export function pick(id: number, { range = false, add = false } = {}) {
  const s = get()
  if (range && s.anchor !== null) {
    const ids = selectList(s).map((t) => t.id)
    const [a, b] = [ids.indexOf(s.anchor), ids.indexOf(id)]
    if (a >= 0 && b >= 0) return set({ picked: new Set(ids.slice(Math.min(a, b), Math.max(a, b) + 1)), focus: id })
  }
  set({ picked: add ? toggled(s.picked, id) : new Set([id]), anchor: id, focus: id })
}

export const pickAll = () => set({ picked: new Set(selectList(get()).map((t) => t.id)) })

// ---- Arrastar ----

export type Drag = { ids: number[] } | { folder: string }
let current: Drag | null = null
export const dragging = () => current

export function startDrag(e: React.DragEvent, drag: Drag, label: string) {
  current = drag
  const ghost = document.createElement("div")
  ghost.className = "fixed -top-40 left-0 max-w-64 truncate rounded-lg bg-primary px-3 py-1.5 text-[13px] font-medium text-primary-foreground"
  ghost.textContent = label
  document.body.append(ghost)
  e.dataTransfer.setDragImage(ghost, -8, 10)
  e.dataTransfer.effectAllowed = "move"
  e.dataTransfer.setData("text/plain", label)
  setTimeout(() => ghost.remove())
}
export const endDrag = () => { current = null }

export function canDrop(folder: string) {
  if (!current) return false
  if ("ids" in current) return true
  return !`${folder}/`.startsWith(`${current.folder}/`) && parentOf(current.folder) !== folder
}

export function drop(folder: string) {
  if (!current || !canDrop(folder)) return
  if ("ids" in current) void moveTracks(current.ids, folder)
  else void moveFolder(current.folder, folder)
}
