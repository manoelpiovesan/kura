import { useState } from "react"
import { DownloadIcon, Loader2Icon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { cancelDownload, startDownload, useDownload } from "@/lib/downloader"

/** Botão do cabeçalho; mostra o andamento quando o modal está fechado. */
export function DownloadButton() {
  const { busy, percent } = useDownload()
  return (
    <Button variant="ghost" size="sm" className="window-no-drag tabular-nums" title="Baixar do YouTube ou SoundCloud" onClick={() => useDownload.setState({ open: true })}>
      {busy ? <><Loader2Icon className="animate-spin" />{Math.round(percent)}%</> : <><DownloadIcon />Baixar</>}
    </Button>
  )
}

export function DownloadDialog() {
  const { open, busy, percent, error } = useDownload()
  const [url, setUrl] = useState("")
  return (
    <Dialog open={open} onOpenChange={(open) => useDownload.setState({ open, error: "" })}>
      <DialogContent showCloseButton={false}>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (url.trim() && !busy) void startDownload(url).then(() => { if (!useDownload.getState().error) setUrl("") })
          }}
        >
          <DialogHeader>
            <DialogTitle>Baixar música</DialogTitle>
            <DialogDescription>Cole um link do YouTube ou do SoundCloud. O MP3 é salvo na pasta raiz.</DialogDescription>
          </DialogHeader>
          <Input autoFocus aria-label="Link" placeholder="https://" spellCheck={false} disabled={busy} value={url} onChange={(e) => setUrl(e.target.value)} />
          {busy && (
            <div className="flex items-center gap-3 text-xs text-muted-foreground tabular-nums">
              <div role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(percent)} className="h-1 flex-1 overflow-hidden rounded-full bg-foreground/10">
                <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${percent}%` }} />
              </div>
              {percent >= 100 ? "Convertendo…" : `${Math.round(percent)}%`}
            </div>
          )}
          {error && <p role="alert" className="max-h-24 overflow-y-auto text-xs break-words text-destructive">{error}</p>}
          <DialogFooter>
            {busy && <Button type="button" variant="ghost" onClick={cancelDownload}>Cancelar download</Button>}
            <Button type="button" variant="outline" onClick={() => useDownload.setState({ open: false, error: "" })}>{busy ? "Ocultar" : "Fechar"}</Button>
            <Button type="submit" disabled={busy || !url.trim()}>Baixar</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
