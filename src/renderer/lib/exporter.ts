import { create } from "zustand"
import { toast } from "sonner"

import { createAnalyst } from "./analyzer"
import { call, type Drive, type DriveTrack, type Plan } from "./api"
import { decodeMono } from "./audio-data"
import { t } from "./i18n"
import { patch } from "./store"

type State = {
  open: boolean
  drives: Drive[] | null
  root: string | null
  /** O que já está no pendrive escolhido; null enquanto não foi lido. */
  content: DriveTrack[] | null
  /** Pendrive sendo ejetado. */
  ejecting: string | null
  /** Pastas marcadas para copiar ou atualizar; cada uma inclui as subpastas. O que já está no pendrive fica lá. */
  folders: string[]
  /** Pastas tiradas de dentro de uma pasta marcada (e as subpastas delas). */
  excluded: string[]
  /** Pastas mandadas para a lixeira: saem do pendrive na próxima exportação. */
  removals: string[]
  extras: boolean
  plan: Plan | null; error: string
  running: {
    done: number; total: number; stopping: boolean
    /** Áudio já gravado e total a gravar, em bytes. */
    copied: number; bytes: number
    /** Segundos que faltam; null enquanto não dá para estimar. */
    left: number | null
  } | null
}

export const useExport = create<State>(() => ({
  open: false, drives: null, root: null, content: null, ejecting: null, folders: [], excluded: [], removals: [], extras: true, plan: null, error: "", running: null,
}))
const get = useExport.getState
const set = useExport.setState

export function openExport(folder?: string) {
  set({ open: true, root: null, content: null, plan: null, error: "", folders: folder ? [folder] : [], excluded: [], removals: [], extras: true })
  void refreshDrives()
}

/** Atualiza a lista de pendrives e escolhe o primeiro que serve. */
export async function refreshDrives() {
  const drives = await call("listDrives").catch(() => [])
  if (!get().open) return
  set({ drives })
  const { root } = get()
  if (root && !drives.some((d) => d.root === root)) set({ root: null, content: null, plan: null, error: "" })
  const first = drives.find((d) => d.readable)
  if (!get().root && first) void chooseDrive(first.root)
}

const covers = (parent: string, folder: string) => parent === folder || folder.startsWith(`${parent}/`)
export const isIncluded = (folders: string[], folder: string) => folders.some((f) => covers(f, folder))
export const isExcluded = (excluded: string[], folder: string) => excluded.some((f) => covers(f, folder))
/** Vai sair do pendrive: a pasta, ou uma pasta acima dela, está na lixeira. */
export const isRemoved = (removals: string[], folder: string) => removals.some((f) => covers(f, folder))
/** Vai para o pendrive: marcada (direta ou por uma pasta acima) e não excluída. */
export const isSelected = (folders: string[], excluded: string[], folder: string) => isIncluded(folders, folder) && !isExcluded(excluded, folder)

/** Mantém só as exclusões que ainda fazem sentido: dentro de uma pasta marcada e sem repetir uma à outra. */
function tidy(folders: string[], excluded: string[]) {
  const inside = excluded.filter((e) => folders.some((f) => f !== e && covers(f, e)))
  return inside.filter((e) => !inside.some((o) => o !== e && covers(o, e)))
}

export async function chooseDrive(root: string) {
  set({ root, content: null, plan: null, error: "" })
  try {
    const saved = await call("driveContent", root)
    if (get().root !== root) return
    // O que já está no pendrive fica lá sem precisar de marca: as pastas marcadas são só o que copiar ou atualizar.
    set({ extras: saved.extras, content: saved.tracks })
    await updatePlan()
  } catch (err) {
    if (get().root === root) set({ error: (err as Error).message })
  }
}

export async function ejectDrive(root: string) {
  if (get().ejecting || get().running) return
  set({ ejecting: root })
  try {
    await call("ejectDrive", root)
    toast.success(t("export.ejected"))
  } catch (err) {
    toast.error(t("export.ejectFailed"), { description: (err as Error).message })
  } finally {
    set({ ejecting: null })
    void refreshDrives()
  }
}

/**
 * Marca ou desmarca uma pasta para copiar ou atualizar. Desmarcar nunca tira nada do pendrive (isso é a
 * lixeira); desmarcar uma pasta que vem de uma pasta acima a exclui da seleção.
 */
export function toggleFolder(folder: string) {
  const { folders, excluded, removals } = get()
  if (isRemoved(removals, folder) && !removals.includes(folder)) return // dentro de uma pasta na lixeira
  if (removals.includes(folder)) {
    set({ removals: removals.filter((r) => r !== folder) })
    void updatePlan()
    return
  }
  // Marcar uma pasta tira da lixeira o que há dentro dela.
  if (removals.some((r) => covers(folder, r))) set({ removals: removals.filter((r) => !covers(folder, r)) })
  if (excluded.includes(folder)) {
    set({ excluded: excluded.filter((e) => e !== folder) })
  } else if (isExcluded(excluded, folder)) {
    return // dentro de uma pasta excluída: volta a valer só quando ela volta
  } else if (isIncluded(folders, folder)) {
    const rest = folders.filter((f) => !covers(folder, f))
    set({ folders: rest, excluded: tidy(rest, isIncluded(rest, folder) ? [...excluded, folder] : excluded) })
  } else {
    const next = [...folders.filter((f) => !covers(folder, f)), folder]
    set({ folders: next, excluded: tidy(next, excluded.filter((e) => !covers(folder, e))) })
  }
  void updatePlan()
}

/** Manda uma pasta para a lixeira (ou tira de lá): ela sai do pendrive na próxima exportação. */
export function removeFolder(folder: string) {
  const { folders, excluded, removals } = get()
  if (removals.includes(folder)) {
    set({ removals: removals.filter((r) => r !== folder) })
  } else if (!isRemoved(removals, folder)) {
    const rest = folders.filter((f) => !covers(folder, f))
    const gone = isIncluded(rest, folder) ? [...excluded.filter((e) => !covers(folder, e)), folder] : excluded.filter((e) => !covers(folder, e))
    set({ folders: rest, excluded: tidy(rest, gone), removals: [...removals.filter((r) => !covers(folder, r)), folder] })
  }
  void updatePlan()
}

export function setExtras(extras: boolean) {
  set({ extras })
  void updatePlan()
}

let turn = 0
async function updatePlan() {
  const { root, folders, excluded, removals, extras, content } = get()
  const mine = ++turn
  set({ plan: null, error: "" })
  // Sem pasta marcada só há o que fazer se já existe algo gravado pelo Kura: mantê-lo ou removê-lo.
  if (!root || (!folders.length && !content?.length)) return
  try {
    const plan = await call("planExport", root, folders, extras, excluded, removals)
    if (mine === turn) set({ plan })
  } catch (err) {
    if (mine === turn) set({ error: (err as Error).message })
  }
}

export function cancelExport() {
  set((s) => ({ running: s.running && { ...s.running, stopping: true } }))
  void call("stopExport")
}

let startedAt = 0
window.api.on("export", (copied) => set((s) => {
  if (!s.running) return {}
  const elapsed = (Date.now() - startedAt) / 1000
  // Nos primeiros segundos a velocidade ainda oscila demais para prever alguma coisa.
  const left = elapsed < 5 ? null : (elapsed / copied) * (s.running.bytes - copied)
  return { running: { ...s.running, copied, left } }
}))

export async function startExport() {
  const { root, folders, excluded, removals, extras, running } = get()
  if (!root || running) return
  set({ running: { done: 0, total: 0, stopping: false, copied: 0, bytes: 0, left: null }, open: false })
  const analyst = createAnalyst()
  let plain = 0
  const prepare = async (job?: Plan["work"][number]) => {
    if (!job?.waves) return null
    try {
      const result = await analyst.run({ samples: await decodeMono(job.id), grid: job.grid, lead: job.lead })
      if (result.grid) patch(await call("setAnalysis", job.id, result.grid))
      return result.waves
    } catch {
      plain++ // segue sem análise: o CDJ toca do mesmo jeito
      return null
    }
  }
  const checkStop = () => { if (get().running!.stopping) throw new Error("cancelled") }
  try {
    const { work, bytes } = await call("startExport", root, folders, extras, excluded, removals)
    set((s) => ({ running: { ...s.running!, total: work.length, bytes } }))
    startedAt = Date.now()
    let next = prepare(work[0])
    for (const [i, job] of work.entries()) {
      checkStop()
      const waves = await next
      checkStop()
      // Enquanto esta é copiada, a seguinte já é analisada.
      next = prepare(work[i + 1])
      await call("exportTrack", job.id, waves)
      set((s) => ({ running: { ...s.running!, done: s.running!.done + 1 } }))
    }
    checkStop()
    const count = await call("finishExport")
    toast.success(t("export.done", { n: count }), {
      duration: 12000,
      action: { label: t("export.eject"), onClick: () => void ejectDrive(root) },
      description: [t("export.ejectBefore"), plain && t("export.plain", { n: plain })].filter(Boolean).join(" "),
    })
  } catch (err) {
    await call("abortExport").catch(() => {})
    if (get().running!.stopping) toast(t("export.cancelled"), { description: t("export.cancelledHint") })
    else toast.error(t("export.stopped"), { description: (err as Error).message, duration: 12000 })
  } finally {
    analyst.stop()
    set({ running: null })
  }
}
