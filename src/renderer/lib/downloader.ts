import { create } from "zustand"
import { toast } from "sonner"

import { call } from "./api"
import { t } from "./i18n"

type State = {
  /** O primeiro da fila é o que está baixando. Cada item é um link ou `file:<id>` (arquivo original). */
  queue: string[]
  percent: number; done: Set<string>; failed: Map<string, string>
  /** Download em andamento na janela de um site de download grátis. */
  gate: { name: string; percent: number } | null
}

export const useDownload = create<State>(() => ({ queue: [], percent: 0, done: new Set(), failed: new Map(), gate: null }))

window.api.on("download", (percent) => useDownload.setState({ percent: percent as number }))

// Arquivo recolhido da janela de download grátis (Hypeddit e similares).
window.api.on("gate", ({ added, skipped, error, mark, progress, name }) => {
  if (progress !== undefined) return void useDownload.setState({ gate: { name: name ?? "", percent: progress } })
  useDownload.setState({ gate: null })
  if (error) return void toast.error(error)
  if (added?.length) toast.success(added.length === 1 ? t("download.one", { name: added[0] }) : t("download.many", { n: added.length }))
  if (skipped?.length) toast(t("download.exists", { names: skipped.join(", ") }))
  if (mark) {
    useDownload.setState((s) => ({ done: new Set(s.done).add(mark) }))
    void call("markDownloaded", [mark]).catch(() => {})
  }
})

let running = false
// Nome da música de cada arquivo original na fila, para nomear o arquivo se o servidor não disser.
const titles = new Map<string, string>()
// Página da música no SoundCloud, aberta numa janela quando o arquivo original pede login.
const pages = new Map<string, string>()
// Música do SoundCloud a marcar como baixada quando o item vem de outra fonte (resultado do YouTube).
const marks = new Map<string, string>()

export const fileKey = (id: number) => `file:${id}`

function add(key: string) {
  const { queue, failed } = useDownload.getState()
  if (queue.includes(key)) return
  const rest = new Map(failed)
  rest.delete(key)
  useDownload.setState({ queue: [...queue, key], failed: rest })
  void work()
}

export function enqueue(url: string, mark?: string) {
  if (mark) marks.set(url, mark)
  add(url)
}

export function enqueueFile(id: number, title: string, page: string) {
  titles.set(fileKey(id), title)
  pages.set(fileKey(id), page)
  add(fileKey(id))
}

/** Cancela o download atual e esvazia a fila. */
export function cancelDownloads() {
  useDownload.setState({ queue: useDownload.getState().queue.slice(0, 1) })
  void call("cancelDownload")
}

async function work() {
  if (running) return
  running = true
  while (useDownload.getState().queue.length) {
    const key = useDownload.getState().queue[0]
    useDownload.setState({ percent: 0 })
    try {
      const { added, skipped } = key.startsWith("file:") ? await call("downloadOriginal", Number(key.slice(5)), titles.get(key) ?? "", pages.get(key) ?? "") : await call("download", key)
      const finished = [key, marks.get(key)].filter((k): k is string => Boolean(k))
      useDownload.setState((s) => ({ done: new Set([...s.done, ...finished]) }))
      // Guarda no disco: o check continua depois de fechar o app.
      void call("markDownloaded", finished).catch(() => {})
      if (added.length) toast.success(added.length === 1 ? t("download.one", { name: added[0] }) : t("download.many", { n: added.length }))
      if (skipped.length) toast(t("download.exists", { names: skipped.join(", ") }))
    } catch (err) {
      const message = (err as Error).message
      useDownload.setState((s) => ({ failed: new Map(s.failed).set(key, message) }))
      toast.error(message)
    }
    titles.delete(key)
    pages.delete(key)
    marks.delete(key)
    useDownload.setState((s) => ({ queue: s.queue.slice(1) }))
  }
  running = false
}
