import { create } from "zustand"
import { toast } from "sonner"

import { call } from "./api"
import { plural } from "./format"

type State = {
  open: boolean; tab: "link" | "likes"
  /** O primeiro da fila é o que está baixando. */
  queue: string[]
  percent: number; done: Set<string>; failed: Map<string, string>
}

export const useDownload = create<State>(() => ({ open: false, tab: "link", queue: [], percent: 0, done: new Set(), failed: new Map() }))

window.api.on("download", (percent) => useDownload.setState({ percent: percent as number }))

let running = false

export function enqueue(url: string) {
  const { queue, failed } = useDownload.getState()
  if (queue.includes(url)) return
  const rest = new Map(failed)
  rest.delete(url)
  useDownload.setState({ queue: [...queue, url], failed: rest })
  void work()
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
    const url = useDownload.getState().queue[0]
    useDownload.setState({ percent: 0 })
    try {
      const { added, skipped } = await call("download", url)
      useDownload.setState((s) => ({ done: new Set(s.done).add(url) }))
      if (added.length) toast.success(added.length === 1 ? `Baixada: ${added[0]}` : plural(added.length, "música baixada", "músicas baixadas"))
      if (skipped.length) toast(`Já existe na pasta raiz: ${skipped.join(", ")}`)
    } catch (err) {
      const message = (err as Error).message
      useDownload.setState((s) => ({ failed: new Map(s.failed).set(url, message) }))
      if (!useDownload.getState().open) toast.error(message)
    }
    useDownload.setState((s) => ({ queue: s.queue.slice(1) }))
  }
  running = false
}
