import { create } from "zustand"
import { toast } from "sonner"

import { createAnalyst } from "./analyzer"
import { call, type Drive, type Plan } from "./api"
import { decodeMono } from "./audio-data"
import { plural } from "./format"
import { LOOSE, patch, useStore } from "./store"

type State = {
  open: boolean
  drives: Drive[] | null
  root: string | null
  /** Pastas marcadas; cada uma inclui as subpastas. */
  folders: string[]
  extras: boolean
  plan: Plan | null; error: string
  running: { done: number; total: number; stopping: boolean } | null
}

export const useExport = create<State>(() => ({
  open: false, drives: null, root: null, folders: [], extras: true, plan: null, error: "", running: null,
}))
const get = useExport.getState
const set = useExport.setState

export function openExport(folder?: string) {
  set({ open: true, root: null, plan: null, error: "", folders: folder ? [folder] : [], extras: true })
  void refreshDrives()
}

/** Atualiza a lista de pendrives e escolhe o primeiro que serve. */
export async function refreshDrives() {
  const drives = await call("listDrives").catch(() => [])
  if (!get().open) return
  set({ drives })
  const { root } = get()
  if (root && !drives.some((d) => d.root === root)) set({ root: null, plan: null, error: "" })
  const first = drives.find((d) => d.readable)
  if (!get().root && first) void chooseDrive(first.root)
}

const covers = (parent: string, folder: string) => parent === folder || folder.startsWith(`${parent}/`)
export const isIncluded = (folders: string[], folder: string) => folders.some((f) => covers(f, folder))

export async function chooseDrive(root: string) {
  set({ root, plan: null, error: "" })
  try {
    const saved = await call("driveContent", root)
    if (get().root !== root) return
    // O que já estava no pendrive continua marcado, junto com o que a pessoa acabou de escolher.
    const known = new Set([...useStore.getState().folders, LOOSE])
    const all = [...new Set([...get().folders, ...saved.folders.filter((f) => known.has(f))])]
    set({ folders: all.filter((f) => !all.some((o) => o !== f && covers(o, f))), extras: saved.extras })
    await updatePlan()
  } catch (err) {
    if (get().root === root) set({ error: (err as Error).message })
  }
}

export function toggleFolder(folder: string) {
  const { folders } = get()
  set({ folders: folders.includes(folder) ? folders.filter((f) => f !== folder) : [...folders.filter((f) => !covers(folder, f)), folder] })
  void updatePlan()
}

export function setExtras(extras: boolean) {
  set({ extras })
  void updatePlan()
}

let turn = 0
async function updatePlan() {
  const { root, folders, extras } = get()
  const mine = ++turn
  set({ plan: null, error: "" })
  if (!root || !folders.length) return
  try {
    const plan = await call("planExport", root, folders, extras)
    if (mine === turn) set({ plan })
  } catch (err) {
    if (mine === turn) set({ error: (err as Error).message })
  }
}

export const cancelExport = () => set((s) => ({ running: s.running && { ...s.running, stopping: true } }))

export async function startExport() {
  const { root, folders, extras, running } = get()
  if (!root || running) return
  set({ running: { done: 0, total: 0, stopping: false }, open: false })
  const analyst = createAnalyst()
  try {
    const { work } = await call("startExport", root, folders, extras)
    set((s) => ({ running: { done: 0, total: work.length, stopping: s.running!.stopping } }))
    let plain = 0
    for (const job of work) {
      if (get().running!.stopping) {
        await call("abortExport")
        toast("Exportação cancelada", { description: "O pendrive continua com a lista anterior. Da próxima vez, o que já foi copiado é aproveitado." })
        return
      }
      let waves = null
      if (job.waves) {
        try {
          const result = await analyst.run({ samples: await decodeMono(job.id), grid: job.grid, lead: job.lead })
          if (result.grid) patch(await call("setAnalysis", job.id, result.grid))
          waves = result.waves
        } catch {
          plain++ // segue sem análise: o CDJ toca do mesmo jeito
        }
      }
      await call("exportTrack", job.id, waves)
      set((s) => ({ running: { ...s.running!, done: s.running!.done + 1 } }))
    }
    const count = await call("finishExport")
    toast.success(`${plural(count, "música", "músicas")} no pendrive`, {
      duration: 12000,
      description: ["Ejete o pendrive antes de tirar.", plain && `${plural(plain, "música foi", "músicas foram")} sem grade nem waveform.`].filter(Boolean).join(" "),
    })
  } catch (err) {
    await call("abortExport").catch(() => {})
    toast.error("A exportação parou", { description: (err as Error).message, duration: 12000 })
  } finally {
    analyst.stop()
    set({ running: null })
  }
}
