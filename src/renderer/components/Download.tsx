import { useState } from "react"
import { DownloadIcon, Loader2Icon } from "lucide-react"
import { cn } from "cn"

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { cancelDownloads, enqueue, useDownload } from "@/lib/downloader"
import { t } from "@/lib/i18n"
import { Likes } from "./Likes"

/** Botão do cabeçalho; mostra o andamento quando o modal está fechado. */
export function DownloadButton() {
  const { queue, percent } = useDownload()
  return (
    <Button variant="ghost" size="sm" className="window-no-drag tabular-nums" title={t("download.hint")} onClick={() => useDownload.setState({ open: true })}>
      {queue.length
        ? <><Loader2Icon className="animate-spin" />{Math.round(percent)}%{queue.length > 1 && ` · +${queue.length - 1}`}</>
        : <><DownloadIcon />{t("download.button")}</>}
    </Button>
  )
}

function Progress() {
  const percent = useDownload((s) => s.percent)
  const waiting = useDownload((s) => s.queue.length - 1)
  return (
    <div className="flex items-center gap-3 text-xs text-muted-foreground tabular-nums">
      <div role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(percent)} className="h-1 flex-1 overflow-hidden rounded-full bg-foreground/10">
        <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${percent}%` }} />
      </div>
      {percent >= 100 ? t("download.converting") : `${Math.round(percent)}%`}
      {waiting > 0 && ` · ${t("download.waiting", { n: waiting })}`}
    </div>
  )
}

function LinkForm() {
  const [url, setUrl] = useState("")
  const [sent, setSent] = useState("")
  const busy = useDownload((s) => s.queue.length > 0)
  const error = useDownload((s) => s.failed.get(sent))
  return (
    <form
      id="download-link" className="grid min-w-0 gap-3"
      onSubmit={(e) => {
        e.preventDefault()
        const link = url.trim()
        if (!link) return
        setSent(link)
        enqueue(link)
        // Fecha o modal quando este link termina bem.
        const stop = useDownload.subscribe((s) => {
          if (s.queue.includes(link)) return
          stop()
          if (!s.failed.has(link) && s.tab === "link") useDownload.setState({ open: false })
        })
      }}
    >
      <Input autoFocus aria-label={t("download.link")} placeholder="https://" spellCheck={false} disabled={busy} value={url} onChange={(e) => setUrl(e.target.value)} />
      {error && <p role="alert" className="max-h-24 overflow-y-auto text-xs break-words text-destructive">{error}</p>}
      <Button type="submit" className="justify-self-end" disabled={busy || !url.trim()}>{t("download.button")}</Button>
    </form>
  )
}

export function DownloadDialog() {
  const { open, tab, queue } = useDownload()
  const busy = queue.length > 0
  return (
    <Dialog open={open} onOpenChange={(open) => useDownload.setState({ open })}>
      <DialogContent showCloseButton={false} className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("download.title")}</DialogTitle>
          <DialogDescription>{t("download.text")}</DialogDescription>
        </DialogHeader>
        <div role="tablist" className="grid grid-cols-2 rounded-lg bg-muted p-0.5 text-xs">
          {([["link", t("download.link")], ["likes", t("download.likesTab")]] as const).map(([value, label]) => (
            <button
              key={value} type="button" role="tab" aria-selected={tab === value} onClick={() => useDownload.setState({ tab: value })}
              className={cn("h-7 rounded-md text-muted-foreground", tab === value && "bg-background text-foreground shadow-sm")}
            >
              {label}
            </button>
          ))}
        </div>
        {tab === "link" ? <LinkForm /> : <Likes />}
        {busy && <Progress />}
        <DialogFooter>
          {busy && <Button type="button" variant="ghost" onClick={cancelDownloads}>{t("download.cancel")}</Button>}
          <Button type="button" variant="outline" onClick={() => useDownload.setState({ open: false })}>{t(busy ? "download.hide" : "common.close")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
