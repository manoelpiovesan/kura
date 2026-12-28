import { create } from "zustand"
import { toast } from "sonner"

import { call } from "./api"
import { decodeMono } from "./audio-data"
import { plural } from "./format"
import { patch, useStore } from "./store"

type Result = { bpm: number; first: number; key: string }

// Sets muito longos não têm um andamento só e gastariam memória demais.
const MAX_SECONDS = 20 * 60

/** Fila de análise, uma música por vez para não pesar no computador. */
export const useAnalyzer = create<{ queue: number[]; done: number; failed: number }>(() => ({ queue: [], done: 0, failed: 0 }))

// Músicas em que o usuário pediu para trocar até a grade corrigida à mão.
const replacing = new Set<number>()

let worker: Worker | null = null
let running = false

function run(samples: Float32Array) {
  worker ??= new Worker(new URL("./analysis.worker.ts", import.meta.url), { type: "module" })
  return new Promise<Result>((resolve, reject) => {
    worker!.onmessage = (e: MessageEvent<Result>) => resolve(e.data)
    worker!.onerror = (e) => {
      worker?.terminate()
      worker = null
      reject(new Error(e.message))
    }
    worker!.postMessage(samples, [samples.buffer])
  })
}

export const canAnalyze = (id: number) => (useStore.getState().tracks.get(id)?.duration ?? 0) <= MAX_SECONDS

/** Desiste de trocar a grade: o usuário acabou de corrigi-la enquanto a análise corria. */
export const keepGrid = (id: number) => void replacing.delete(id)

/** Grades corrigidas à mão são mantidas, a não ser com `replace`. */
export function analyzeTracks(ids: number[], replace = false) {
  const { queue } = useAnalyzer.getState()
  const fresh = ids.filter((id) => !queue.includes(id) && canAnalyze(id))
  if (ids.length && !fresh.length && !ids.some((id) => queue.includes(id))) toast("Músicas com mais de 20 minutos não são analisadas")
  if (replace) for (const id of fresh) replacing.add(id)
  useAnalyzer.setState({ queue: [...queue, ...fresh] })
  void work()
}

/** Analisa em segundo plano o que falta na pasta e nas subpastas, sem refazer grades já corrigidas. */
export function analyzeFolder(folder: string) {
  const inside = [...useStore.getState().tracks.values()].filter((t) => t.folder === folder || t.folder.startsWith(`${folder}/`))
  const missing = inside.filter((t) => !t.analyzed)
  if (!missing.length) return void toast(inside.length ? "Todas as músicas desta pasta já foram analisadas" : "Esta pasta não tem músicas")
  analyzeTracks(missing.map((t) => t.id))
}

export function cancelAnalysis() {
  replacing.clear()
  useAnalyzer.setState({ queue: [], done: 0, failed: 0 })
}

async function work() {
  if (running) return
  running = true
  while (useAnalyzer.getState().queue.length) {
    const id = useAnalyzer.getState().queue[0]
    let ok = false
    try {
      if (useStore.getState().tracks.has(id)) {
        const result = await run(await decodeMono(id))
        // Cancelado no meio do caminho: descarta.
        if (useAnalyzer.getState().queue[0] === id) patch(await call("setAnalysis", id, { ...result, replace: replacing.has(id) }))
        ok = true
      }
    } catch {
      ok = false
    }
    const s = useAnalyzer.getState()
    if (s.queue[0] === id) {
      replacing.delete(id)
      useAnalyzer.setState({ queue: s.queue.slice(1), done: s.done + 1, failed: s.failed + (ok ? 0 : 1) })
    }
  }
  const { failed } = useAnalyzer.getState()
  if (failed) toast.error(`${plural(failed, "música não pôde ser analisada", "músicas não puderam ser analisadas")}`)
  useAnalyzer.setState({ done: 0, failed: 0 })
  running = false
}
