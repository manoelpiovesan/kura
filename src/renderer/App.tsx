import { useEffect } from "react"

import { Toaster } from "@/components/ui/sonner"
import { AnalysisProgress } from "./components/AnalysisProgress"
import { Explore } from "./components/Explore"
import { ExportDialog, ExportProgress } from "./components/Export"
import { EditTrack } from "./components/EditTrack"
import { Filters, Header } from "./components/Header"
import { PickerPopover, SheetDialog } from "./components/Overlays"
import { Player } from "./components/Player"
import { Sidebar } from "./components/Sidebar"
import { TrackList } from "./components/TrackList"
import { t } from "./lib/i18n"
import { play, seekBy, togglePlay, usePlayer } from "./lib/player"
import { clearFilters, newFolderHere, pick, pickAll, selectList, selectPicked, set, setEnergy, undo, useStore } from "./lib/store"

function moveFocus(step: number, range: boolean) {
  const s = useStore.getState()
  const list = selectList(s)
  if (!list.length) return
  const at = list.findIndex((t) => t.id === s.focus)
  pick(list[at < 0 ? 0 : Math.min(list.length - 1, Math.max(0, at + step))].id, { range })
}

function openPicker(kind: "tags" | "folder", ids: number[]) {
  const { focus } = useStore.getState()
  const row = document.getElementById(`t${focus}`) ?? document.getElementById("waveform")!
  const { left, top, height } = row.getBoundingClientRect()
  const rect = new DOMRect(left + 56, top, 0, height)
  set({ picker: { kind, ids, anchor: { getBoundingClientRect: () => rect } } })
}

function onKeyDown(e: KeyboardEvent) {
  const s = useStore.getState()
  const target = e.target as HTMLElement
  const mod = e.ctrlKey || e.metaKey
  const key = e.key.toLowerCase()
  const search = document.getElementById("search") as HTMLInputElement

  if (s.mode !== "library" || s.picker || s.sheet || s.settings || s.askLanguage || target.closest("[role=menu]")) return
  if (mod && key === "f") {
    e.preventDefault()
    return search.select()
  }
  if (target === search && e.key === "Escape") {
    clearFilters()
    return document.getElementById("list")!.focus()
  }
  if (target.matches("input")) return
  // Botões e controles focados pelo teclado continuam respondendo às próprias teclas.
  if ((e.key === " " || e.key === "Enter") && target.matches("button:focus-visible")) return

  // Os atalhos valem para a seleção ou, sem seleção, para a música que está tocando.
  const current = usePlayer.getState().id
  const picked = selectPicked(s)
  const ids = picked.length ? picked : current === null ? [] : [current]

  if (mod && key === "z") void undo()
  else if (mod && key === "a") pickAll()
  else if (mod && key === "n") newFolderHere()
  else if (mod || e.altKey) return
  else if (e.key === " ") togglePlay()
  else if (e.key === "Enter") { if (s.focus !== null) play(s.focus) }
  else if (e.key === "ArrowDown") moveFocus(1, e.shiftKey)
  else if (e.key === "ArrowUp") moveFocus(-1, e.shiftKey)
  else if (e.key === "ArrowRight") seekBy(e.shiftKey ? 30 : 5)
  else if (e.key === "ArrowLeft") seekBy(e.shiftKey ? -30 : -5)
  else if (/^[0-5]$/.test(e.key)) { if (ids.length) void setEnergy(ids, Number(e.key)) }
  else if (key === "t") { if (ids.length) openPicker("tags", ids) }
  else if (key === "m") { if (ids.length) openPicker("folder", ids) }
  else return
  e.preventDefault()
}

export function App() {
  const mode = useStore((s) => s.mode)
  useEffect(() => {
    addEventListener("keydown", onKeyDown)
    // Escolher uma pasta na barra lateral volta para a biblioteca.
    const stop = useStore.subscribe((s, before) => { if (s.view !== before.view && s.mode === "explore") set({ mode: "library" }) })
    return () => { removeEventListener("keydown", onKeyDown); stop() }
  }, [])
  return (
    <div className="grid h-full grid-cols-[236px_minmax(0,1fr)] grid-rows-[minmax(0,1fr)_auto]">
      <Sidebar />
      <main className="flex min-h-0 min-w-0 flex-col">
        {mode === "library" ? <><Header /><Filters /><TrackList /></> : <Explore />}
      </main>
      <Player />
      <AnalysisProgress />
      <ExportProgress />
      <PickerPopover />
      <SheetDialog />
      <ExportDialog />
      <EditTrack />
      <Toaster position="bottom-center" offset={164} containerAriaLabel={t("toast.region")} />
    </div>
  )
}
