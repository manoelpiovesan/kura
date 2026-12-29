import { create } from "zustand"
import { toast } from "sonner"

import type { Job } from "./analysis.worker"
import { call, type Grid, type Waves } from "./api"
import { decodeMono } from "./audio-data"
import { plural } from "./format"
import { patch, useStore } from "./store"


// Sets muito longos não têm um andamento só e gastariam memória demais.
const MAX_SECONDS = 20 * 60

// Músicas analisadas ao mesmo tempo. Cada uma fica inteira na memória, por isso o teto é baixo mesmo com muitos núcleos.
const PARALLEL = Math.min(4, Math.max(1, Math.floor(navigator.hardwareConcurrency / 2)))

/** Fila de análise; as que estão em andamento continuam nela até terminar. */
export const useAnalyzer = create<{ queue: number[]; done: number; failed: number }>(() => ({ queue: [], done: 0, failed: 0 }))

// Músicas em que o usuário pediu para trocar até a grade corrigida à mão.
const replacing = new Set<number>()

/** Músicas em andamento. Cancelar troca o conjunto, e o que ainda estava rodando é descartado. */
let active = new Set<number>()
let running = 0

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
  while (running < Math.min(PARALLEL, useAnalyzer.getState().queue.length)) void work()
}

/** Músicas da pasta e das subpastas que podem ser analisadas, separadas entre as que faltam e as prontas. */
export function folderAnalysis(folder: string) {
  const inside = [...useStore.getState().tracks.values()].filter((t) => (t.folder === folder || t.folder.startsWith(`${folder}/`)) && canAnalyze(t.id))
  const ids = (analyzed: boolean) => inside.filter((t) => t.analyzed === analyzed).map((t) => t.id)
  return { missing: ids(false), ready: ids(true) }
}

/** Analisa a pasta em segundo plano: só o que falta ou, com `again`, tudo. Grades corrigidas à mão são mantidas. */
export function analyzeFolder(folder: string, again = false) {
  const { missing, ready } = folderAnalysis(folder)
  const ids = again ? [...missing, ...ready] : missing
  if (!ids.length) return void toast("Esta pasta não tem músicas para analisar")
  analyzeTracks(ids)
}

export function cancelAnalysis() {
  replacing.clear()
  active = new Set()
  useAnalyzer.setState({ queue: [], done: 0, failed: 0 })
}

/** Analisa músicas da fila, uma após a outra, até não sobrar nenhuma livre. */
async function work() {
  running++
  const analyst = createAnalyst()
  for (;;) {
    const id = useAnalyzer.getState().queue.find((q) => !active.has(q))
    if (id === undefined) break
    const batch = active
    batch.add(id)
    let ok = false
    try {
      if (useStore.getState().tracks.has(id)) {
        const { grid } = await analyst.run({ samples: await decodeMono(id), grid: true })
        // Cancelado no meio do caminho: descarta.
        if (batch === active) patch(await call("setAnalysis", id, { ...grid!, replace: replacing.has(id) }))
        ok = true
      }
    } catch {
      ok = false
    }
    if (batch === active) finish(id, ok)
  }
  analyst.stop()
  running--
}

function finish(id: number, ok: boolean) {
  active.delete(id)
  replacing.delete(id)
  const s = useAnalyzer.getState()
  const queue = s.queue.filter((q) => q !== id)
  const failed = s.failed + (ok ? 0 : 1)
  if (queue.length) return useAnalyzer.setState({ queue, done: s.done + 1, failed })
  if (failed) toast.error(plural(failed, "música não pôde ser analisada", "músicas não puderam ser analisadas"))
  useAnalyzer.setState({ queue, done: 0, failed: 0 })
}
