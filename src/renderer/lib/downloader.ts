import { create } from "zustand"
import { toast } from "sonner"

import { call } from "./api"
import { plural } from "./format"

export const useDownload = create<{ open: boolean; busy: boolean; percent: number; error: string }>(() => ({
  open: false, busy: false, percent: 0, error: "",
}))

window.api.on("download", (percent) => useDownload.setState({ percent: percent as number }))

export async function startDownload(url: string) {
  useDownload.setState({ busy: true, percent: 0, error: "" })
  try {
    const { added, skipped } = await call("download", url)
    useDownload.setState({ busy: false, open: false })
    if (added.length) toast.success(added.length === 1 ? `Baixada: ${added[0]}` : plural(added.length, "música baixada", "músicas baixadas"))
    if (skipped.length) toast(`Já existe na pasta raiz: ${skipped.join(", ")}`)
  } catch (err) {
    const message = (err as Error).message
    useDownload.setState({ busy: false, error: message })
    if (!useDownload.getState().open) toast.error(message)
  }
}

export const cancelDownload = () => void call("cancelDownload")
