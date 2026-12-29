import { create } from "zustand"
import { toast } from "sonner"

import { analyzeTracks, canAnalyze } from "./analyzer"
import { call } from "./api"
import { t as tr } from "./i18n"
import { clearFilters, LOOSE, pick, selectList, selectPicked, set, useStore } from "./store"
import { decodePeaks } from "./waveform"

export const usePlayer = create<{ id: number | null; playing: boolean; peaks: Uint8Array | null; volume: number }>(() => ({
  id: null, playing: false, peaks: null, volume: 1,
}))

export const audio = new Audio()
audio.preload = "auto"
let queue: number[] = []

const url = (id: number) => `/audio/${id}`
const track = (id: number | null) => (id === null ? undefined : useStore.getState().tracks.get(id))

export function play(id: number) {
  // A fila é a lista visível no momento do play; filtrar depois não interrompe a sequência.
  queue = selectList(useStore.getState()).map((t) => t.id)
  load(id)
}

function load(id: number) {
  const t = track(id)
  if (!t) return
  usePlayer.setState({ id, peaks: null })
  audio.src = url(id)
  audio.play().catch(() => {}) // falhas chegam pelo evento "error"
  navigator.mediaSession.metadata = new MediaMetadata({ title: t.title, artist: t.artist })
  void loadPeaks(id)
  if (!t.analyzed && canAnalyze(id)) analyzeTracks([id])
}

async function loadPeaks(id: number) {
  const cancelled = () => usePlayer.getState().id !== id
  try {
    let peaks = await call("getPeaks", id)
    const t = track(id)
    if (!peaks && t && !cancelled()) {
      peaks = await decodePeaks(url(id), t.ext, t.duration, cancelled)
      if (peaks) await call("savePeaks", id, peaks)
    }
    if (peaks && !cancelled()) usePlayer.setState({ peaks })
  } catch {
    // Sem waveform a barra continua clicável; erros de reprodução têm aviso próprio.
  }
}

export function stop() {
  usePlayer.setState({ id: null, peaks: null, playing: false })
  audio.removeAttribute("src")
  audio.load()
}

export function togglePlay() {
  if (usePlayer.getState().id === null) {
    const s = useStore.getState()
    const id = selectPicked(s)[0] ?? selectList(s)[0]?.id
    if (id !== undefined) play(id)
  } else if (audio.paused) audio.play().catch(() => {})
  else audio.pause()
}

export function skip(step: 1 | -1) {
  const { id } = usePlayer.getState()
  if (id === null) return
  if (step < 0 && audio.currentTime > 3) {
    audio.currentTime = 0
    return
  }
  for (let i = queue.indexOf(id) + step; i >= 0 && i < queue.length; i += step) {
    if (track(queue[i])) return load(queue[i])
  }
}

export function seekBy(seconds: number) {
  if (audio.duration) audio.currentTime = Math.min(audio.duration, Math.max(0, audio.currentTime + seconds))
}

export function setVolume(volume: number, save = false) {
  audio.volume = volume
  usePlayer.setState({ volume })
  if (save) void call("setPreference", "volume", volume)
}

/** Leva a lista até a música que está tocando. */
export function showCurrent() {
  const t = track(usePlayer.getState().id)
  if (!t) return
  if (!selectList(useStore.getState()).some((x) => x.id === t.id)) {
    clearFilters()
    set({ view: t.folder || LOOSE })
  }
  pick(t.id)
}

audio.addEventListener("play", () => usePlayer.setState({ playing: true }))
audio.addEventListener("pause", () => usePlayer.setState({ playing: false }))
audio.addEventListener("ended", () => skip(1))
audio.addEventListener("error", () => {
  const t = track(usePlayer.getState().id)
  if (!t || !audio.hasAttribute("src")) return
  usePlayer.setState({ playing: false })
  toast.error(tr("player.failed", { title: t.title }), {
    description: tr("player.failedHint", { format: t.ext.toUpperCase() }),
  })
})

const media = navigator.mediaSession
media.setActionHandler("play", togglePlay)
media.setActionHandler("pause", togglePlay)
media.setActionHandler("previoustrack", () => skip(-1))
media.setActionHandler("nexttrack", () => skip(1))

// Se a música sumiu do disco (ou a pasta principal mudou), para de tocar.
useStore.subscribe((s, old) => {
  const { id } = usePlayer.getState()
  if (s.tracks !== old.tracks && id !== null && !s.tracks.has(id)) stop()
})

