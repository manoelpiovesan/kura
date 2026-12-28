import { useEffect } from "react"
import { Loader2Icon, UsbIcon } from "lucide-react"
import { cn } from "cn"

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { cancelExport, chooseDrive, isIncluded, openExport, refreshDrives, setExtras, startExport, toggleFolder, useExport } from "@/lib/exporter"
import { bytes, compare, longTime, number, parentOf, plural } from "@/lib/format"
import { folderName, LOOSE, selectCounts, useStore } from "@/lib/store"
import { ProgressStrip } from "./AnalysisProgress"

export function ExportButton() {
  const running = useExport((s) => s.running !== null)
  return (
    <Button variant="ghost" size="sm" className="window-no-drag" disabled={running} title="Exportar pastas para um pendrive de CDJ" onClick={() => openExport()}>
      <UsbIcon />Exportar
    </Button>
  )
}

export function ExportProgress() {
  const running = useExport((s) => s.running)
  if (!running) return null
  const { done, total, stopping, copied, bytes: size, left } = running
  const detail = [
    `Exportando ${number(done + 1)} de ${number(total)}`,
    size > 0 && `${bytes(copied)} de ${bytes(size)}`,
    left !== null && copied < size && (left < 60 ? "falta menos de 1 min" : `faltam ${longTime(left)}`),
  ].filter(Boolean).join(" · ")
  const text = stopping ? "Cancelando…" : !total ? "Preparando o pendrive…" : done < total ? detail : "Finalizando…"
  return <ProgressStrip text={text} done={size ? copied : done} total={(size || total) || 1} cancelLabel="Cancelar a exportação" onCancel={cancelExport} />
}

function Drives() {
  const { drives, root } = useExport()
  if (!drives) return <p className="text-xs text-muted-foreground">Procurando pendrives…</p>
  if (!drives.length) return <p className="text-xs text-muted-foreground">Nenhum pendrive encontrado. Conecte um formatado em FAT32.</p>
  return (
    <div role="radiogroup" aria-label="Pendrive" className="grid gap-1">
      {drives.map((d) => (
        <button
          key={d.root} type="button" role="radio" aria-checked={root === d.root} disabled={!d.readable} onClick={() => void chooseDrive(d.root)}
          className={cn("flex items-center gap-2 rounded-md border px-3 py-2 text-left text-[13px] disabled:opacity-60", root === d.root && "border-primary bg-primary/8")}
        >
          <UsbIcon className="size-4 shrink-0 text-primary" />
          <span className="flex-1 truncate">{d.name}</span>
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{d.readable ? `${bytes(d.free)} livres` : `${d.type || "formato desconhecido"}: precisa ser FAT32`}</span>
        </button>
      ))}
    </div>
  )
}

function Folders() {
  const folders = useStore((s) => s.folders)
  const counts = useStore(selectCounts)
  const chosen = useExport((s) => s.folders)
  const row = (folder: string, depth: number) => {
    const inherited = isIncluded(chosen, folder) && !chosen.includes(folder)
    return (
      <label key={folder} className="flex h-7 items-center gap-2 rounded-md pr-2 text-[13px] hover:bg-foreground/5" style={{ paddingLeft: 8 + depth * 16 }}>
        <input type="checkbox" className="accent-primary" checked={inherited || chosen.includes(folder)} disabled={inherited} onChange={() => toggleFolder(folder)} />
        <span className="flex-1 truncate">{folderName(folder)}</span>
        <span className="text-[11.5px] text-muted-foreground tabular-nums">{number(counts.get(folder) ?? 0)}</span>
      </label>
    )
  }
  const branch = (parent: string, depth: number): React.ReactNode[] =>
    folders.filter((f) => f && parentOf(f) === parent).sort(compare).flatMap((f) => [row(f, depth), ...branch(f, depth + 1)])
  return <div role="group" aria-label="Pastas" className="max-h-56 overflow-y-auto rounded-md border p-1">{branch("", 0)}{counts.has(LOOSE) && row(LOOSE, 0)}</div>
}

function Summary() {
  const { plan, error, root, folders } = useExport()
  if (error) return <p role="alert" className="text-xs text-destructive">{error}</p>
  if (!root || !folders.length) return null
  if (!plan) return <p className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2Icon className="size-3 animate-spin" />Calculando…</p>
  const { skipped, recent } = plan
  return (
    <div className="grid gap-1.5 text-xs text-muted-foreground">
      <p className="tabular-nums">
        {[plural(plan.total, "música", "músicas"), plan.bytes ? `${bytes(plan.bytes)} a copiar` : "nada a copiar", plan.removed && `${number(plan.removed)} a remover do pendrive`].filter(Boolean).join(" · ")}
      </p>
      {!plan.fits && <p role="alert" className="text-destructive">Não cabe no pendrive.</p>}
      {recent.length > 0 && <p title={recent.join("\n")}>{plural(recent.length, "música", "músicas")} em FLAC, ALAC ou acima de 48 kHz: só no CDJ-2000NXS2 ou mais novo.</p>}
      {skipped.length > 0 && (
        <details>
          <summary>{plural(skipped.length, "música fica de fora", "músicas ficam de fora")}</summary>
          <ul className="mt-1 max-h-24 overflow-y-auto">{skipped.map((s) => <li key={s.file} className="truncate">{s.file}: {s.reason}</li>)}</ul>
        </details>
      )}
    </div>
  )
}

export function ExportDialog() {
  const { open, plan, extras, root, folders } = useExport()
  useEffect(() => {
    if (!open) return
    const timer = setInterval(() => void refreshDrives(), 4000)
    return () => clearInterval(timer)
  }, [open])
  // Desmarcar tudo não apaga o pendrive: sem pasta escolhida não há o que exportar.
  const ready = root && folders.length > 0 && plan?.fits && plan.total > 0
  return (
    <Dialog open={open} onOpenChange={(open) => useExport.setState({ open })}>
      <DialogContent showCloseButton={false} className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Exportar para pendrive</DialogTitle>
          <DialogDescription>O pendrive fica igual às pastas marcadas, pronto para o CDJ.</DialogDescription>
        </DialogHeader>
        <Drives />
        <Folders />
        <label className="flex items-center gap-2 text-[13px]">
          <input type="checkbox" className="accent-primary" checked={extras} onChange={(e) => setExtras(e.target.checked)} />
          Criar também playlists por energia e por tag
        </label>
        <Summary />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => useExport.setState({ open: false })}>Fechar</Button>
          <Button type="button" disabled={!ready} onClick={() => void startExport()}>Exportar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
