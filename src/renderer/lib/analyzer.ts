import { create } from "zustand"
import { toast } from "sonner"

import type { Job } from "./analysis.worker"
import { call, type Grid, type Waves } from "./api"
import { decodeMono } from "./audio-data"
import { plural } from "./format"
import { patch, useStore } from "./store"


// Sets muito longos não têm um andamento só e gastariam memória demais.
const MAX_SECONDS = 20 * 60

/** Fila de análise, uma música por vez para não pesar no computador. */
export const useAnalyzer = create<{ queue: number[]; done: number; failed: number }>(() => ({ queue: [], done: 0, failed: 0 }))

let running = false

/** Thread própria de análise; recebe um trabalho por vez. */
export function createAnalyst() {
  let worker: Worker | null = null
  const stop = () => {
    worker?.terminate()
    worker = null
  }
  const run = (job: Job) => new Promise<{ grid: Grid | null; waves: Waves | null }>((resolve, reject) => {
    worker ??= new Worker(new URL("./analysis.worker.ts", import.meta.url), { type: "module" })
    worker.onmessage = (e) => resolve(e.data)
    worker.onerror = (e) => {
      stop()
      reject(new Error(e.message))
    }
    worker.postMessage(job, [job.samples.buffer])
  })
  return { run, stop }
}

const analyst = createAnalyst()

export const canAnalyze = (id: number) => (useStore.getState().tracks.get(id)?.duration ?? 0) <= MAX_SECONDS

export function analyzeTracks(ids: number[]) {
  const { queue } = useAnalyzer.getState()
  const fresh = ids.filter((id) => !queue.includes(id) && canAnalyze(id))
  if (ids.length && !fresh.length && !ids.some((id) => queue.includes(id))) toast("Músicas com mais de 20 minutos não são analisadas")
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

export const cancelAnalysis = () => useAnalyzer.setState({ queue: [], done: 0, failed: 0 })

async function work() {
  if (running) return
  running = true
  while (useAnalyzer.getState().queue.length) {
    const id = useAnalyzer.getState().queue[0]
    let ok = false
    try {
      if (useStore.getState().tracks.has(id)) {
        const { grid } = await analyst.run({ samples: await decodeMono(id), grid: true })
        // Cancelado no meio do caminho: descarta.
        if (useAnalyzer.getState().queue[0] === id) patch(await call("setAnalysis", id, grid!))
        ok = true
      }
    } catch {
      ok = false
    }
    const s = useAnalyzer.getState()
    if (s.queue[0] === id) useAnalyzer.setState({ queue: s.queue.slice(1), done: s.done + 1, failed: s.failed + (ok ? 0 : 1) })
  }
  const { failed } = useAnalyzer.getState()
  if (failed) toast.error(`${plural(failed, "música não pôde ser analisada", "músicas não puderam ser analisadas")}`)
  useAnalyzer.setState({ done: 0, failed: 0 })
  running = false
}
