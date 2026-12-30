import { useEffect, useMemo } from "react"
import { CheckIcon, EjectIcon, Loader2Icon, Trash2Icon, Undo2Icon, UsbIcon } from "lucide-react"
import { cn } from "cn"

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { cancelExport, chooseDrive, ejectDrive, isExcluded, isRemoved, isSelected, openExport, refreshDrives, removeFolder, setExtras, startExport, toggleFolder, useExport } from "@/lib/exporter"
import { bytes, compare, longTime, number, parentOf } from "@/lib/format"
import { t as tr } from "@/lib/i18n"
import { folderName, LOOSE, selectCounts, useStore } from "@/lib/store"
import { ProgressStrip } from "./AnalysisProgress"

export function ExportButton() {
  const running = useExport((s) => s.running !== null)
  return (
    <Button variant="ghost" size="sm" className="window-no-drag" disabled={running} title={tr("export.hint")} onClick={() => openExport()}>
      <UsbIcon />{tr("export.button")}
    </Button>
  )
}

export function ExportProgress() {
  const running = useExport((s) => s.running)
  if (!running) return null
  const { done, total, stopping, copied, bytes: size, left } = running
  const detail = [
    tr("export.progress", { done: done + 1, total }),
    size > 0 && tr("export.bytes", { done: bytes(copied), total: bytes(size) }),
    left !== null && copied < size && (left < 60 ? tr("export.lessMinute") : tr("export.left", { time: longTime(left) })),
  ].filter(Boolean).join(" · ")
  const text = stopping ? tr("export.cancelling") : !total ? tr("export.preparing") : done < total ? detail : tr("export.finishing")
  return <ProgressStrip text={text} done={size ? copied : done} total={(size || total) || 1} cancelLabel={tr("export.cancel")} onCancel={cancelExport} />
}

function Drives() {
  const { drives, root, ejecting } = useExport()
  if (!drives) return <p className="text-xs text-muted-foreground">{tr("export.searching")}</p>
  if (!drives.length) return <p className="text-xs text-muted-foreground">{tr("export.noDrives")}</p>
  return (
    <div role="radiogroup" aria-label={tr("export.drive")} className="grid gap-1">
      {drives.map((d) => (
        <div key={d.root} className="flex items-center gap-1">
          <button
            type="button" role="radio" aria-checked={root === d.root} disabled={!d.readable} onClick={() => void chooseDrive(d.root)}
            className={cn("flex min-w-0 flex-1 items-center gap-2 rounded-md border px-3 py-2 text-left text-[13px] disabled:opacity-60", root === d.root && "border-primary bg-primary/8")}
          >
            <UsbIcon className="size-4 shrink-0 text-primary" />
            <span className="flex-1 truncate">{d.name}</span>
            <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{d.readable ? tr("export.free", { size: bytes(d.free) }) : tr("export.needsFat", { format: d.type || tr("export.unknownFormat") })}</span>
          </button>
          <Button type="button" variant="ghost" size="icon-sm" title={tr("export.eject")} aria-label={tr("export.ejectName", { name: d.name })} disabled={ejecting !== null} onClick={() => void ejectDrive(d.root)}>
            {ejecting === d.root ? <Loader2Icon className="animate-spin" /> : <EjectIcon />}
          </Button>
        </div>
      ))}
    </div>
  )
}

/** Lista, por pasta, do que já está no pendrive. */
function Content() {
  const content = useExport((s) => s.content)
  const tracks = useStore((s) => s.tracks)
  const groups = useMemo(() => {
    const map = new Map<string, { name: string; gone: boolean }[]>()
    for (const { id, folder, file } of content ?? []) {
      const track = id === null ? undefined : tracks.get(id)
      const name = track ? [track.artist, track.title].filter(Boolean).join(" - ") : file
      const key = folder || LOOSE
      map.set(key, [...(map.get(key) ?? []), { name, gone: !track }])
    }
    return [...map].sort(([a], [b]) => compare(a, b)).map(([folder, items]) => [folder, items.sort((a, b) => compare(a.name, b.name))] as const)
  }, [content, tracks])
  if (!content) return null
  if (!content.length) return <p className="text-xs text-muted-foreground">{tr("export.nothingThere")}</p>
  return (
    <details className="min-w-0 text-xs text-muted-foreground">
      <summary className="tabular-nums">{tr("export.onDrive", { n: content.length, size: bytes(content.reduce((sum, t) => sum + t.size, 0)) })}</summary>
      <div className="mt-1 max-h-48 overflow-y-auto rounded-md border p-2">
        {groups.map(([folder, items]) => (
          <section key={folder} className="not-first:mt-2">
            <h3 className="font-medium text-foreground">{folder === LOOSE ? folderName(LOOSE) : folder} ({number(items.length)})</h3>
            <ul>{items.map((t, i) => <li key={i} className="truncate" title={t.name}>{t.name}{t.gone && ` ${tr("export.gone")}`}</li>)}</ul>
          </section>
        ))}
      </div>
    </details>
  )
}

function Folders() {
  const folders = useStore((s) => s.folders)
  const counts = useStore(selectCounts)
  const chosen = useExport((s) => s.folders)
  const excluded = useExport((s) => s.excluded)
  const removals = useExport((s) => s.removals)
  const content = useExport((s) => s.content)
  const tracks = useStore((s) => s.tracks)
  // Quantas músicas de cada pasta, contando as subpastas, já estão no pendrive.
  const exported = useMemo(() => {
    const map = new Map<string, number>()
    for (const { id } of content ?? []) {
      const track = id === null ? undefined : tracks.get(id)
      if (!track) continue
      for (let f = track.folder || LOOSE; f; f = f === LOOSE ? "" : parentOf(f)) map.set(f, (map.get(f) ?? 0) + 1)
    }
    return map
  }, [content, tracks])
  const row = (folder: string, depth: number) => {
    const selected = isSelected(chosen, excluded, folder)
    // Dentro de uma pasta excluída: só volta quando a pasta de cima voltar.
    const gone = isRemoved(removals, folder)
    const blocked = (isExcluded(excluded, folder) && !excluded.includes(folder)) || (gone && !removals.includes(folder))
    const total = counts.get(folder) ?? 0
    const there = exported.get(folder) ?? 0
    const leaving = there > 0 && gone
    return (
      <label key={folder} className="flex h-7 items-center gap-2 rounded-md pr-2 text-[13px] hover:bg-foreground/5" style={{ paddingLeft: 8 + depth * 16 }}>
        <input type="checkbox" className="accent-primary" checked={selected} disabled={blocked} onChange={() => toggleFolder(folder)} />
        <span className={cn("flex-1 truncate", leaving && "text-muted-foreground line-through")}>{folderName(folder)}</span>
        <span className={cn("flex items-center gap-1 text-[11.5px] text-muted-foreground tabular-nums", leaving && "text-destructive")}>
          {leaving ? tr("export.leaving") : <>
            {there > 0 && there >= total && <CheckIcon className="size-3 text-primary" />}
            {there > 0 ? tr("export.partial", { there, total }) : number(total)}
          </>}
        </span>
        {there > 0 && (!gone || removals.includes(folder)) && (
          <Button
            type="button" variant="ghost" size="icon-xs" className="-mr-1 text-muted-foreground hover:text-destructive"
            title={tr(leaving ? "export.undoRemove" : "export.removeFolder", { name: folderName(folder) })} aria-label={tr(leaving ? "export.undoRemove" : "export.removeFolder", { name: folderName(folder) })}
            onClick={(e) => { e.preventDefault(); removeFolder(folder) }}
          >
            {leaving ? <Undo2Icon /> : <Trash2Icon />}
          </Button>
        )}
      </label>
    )
  }
  const branch = (parent: string, depth: number): React.ReactNode[] =>
    folders.filter((f) => f && parentOf(f) === parent).sort(compare).flatMap((f) => [row(f, depth), ...branch(f, depth + 1)])
  return <div role="group" aria-label={tr("export.folders")} className="max-h-56 overflow-y-auto rounded-md border p-1">{branch("", 0)}{counts.has(LOOSE) && row(LOOSE, 0)}</div>
}

function Summary() {
  const { plan, error, root, folders, content } = useExport()
  if (error) return <p role="alert" className="text-xs text-destructive">{error}</p>
  if (!root) return null
  if (!plan) return folders.length || content?.length ? <p className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2Icon className="size-3 animate-spin" />{tr("export.calculating")}</p> : null
  const { skipped, recent } = plan
  return (
    <div className="grid gap-1.5 text-xs text-muted-foreground">
      <p className="tabular-nums">
        {[tr("count.tracks", { n: plan.selected }), plan.bytes ? tr("export.toCopy", { size: bytes(plan.bytes) }) : tr("export.nothingToCopy"), plan.removed && tr("export.toRemove", { n: plan.removed })].filter(Boolean).join(" · ")}
      </p>
      {plan.converted > 0 && <p>{tr("export.converting", { n: plan.converted })}</p>}
      {plan.total > plan.selected && <p>{tr("export.keeping", { n: plan.total - plan.selected })}</p>}
      {plan.total === 0 && plan.removed > 0 && <p role="alert" className="text-destructive">{tr("export.removeAll")}</p>}
      {!plan.fits && <p role="alert" className="text-destructive">{tr("export.noSpace")}</p>}
      {recent.length > 0 && <p title={recent.join("\n")}>{tr("export.recent", { n: recent.length })}</p>}
      {skipped.length > 0 && (
        <details>
          <summary>{tr("export.skipped", { n: skipped.length })}</summary>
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
  // Sem pasta marcada, o que o Kura gravou no pendrive é removido; o aviso aparece no resumo.
  const ready = root && plan?.fits && (plan.total > 0 || plan.removed > 0)
  const onlyRemoving = plan && !plan.work.length && !plan.bytes && plan.removed > 0
  return (
    <Dialog open={open} onOpenChange={(open) => useExport.setState({ open })}>
      <DialogContent showCloseButton={false} className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{tr("export.title")}</DialogTitle>
          <DialogDescription>{tr("export.text")}</DialogDescription>
        </DialogHeader>
        <Drives />
        <Content />
        <Folders />
        <label className="flex items-center gap-2 text-[13px]">
          <input type="checkbox" className="accent-primary" checked={extras} onChange={(e) => setExtras(e.target.checked)} />
          {tr("export.extras")}
        </label>
        <Summary />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => useExport.setState({ open: false })}>{tr("common.close")}</Button>
          <Button type="button" variant={plan?.total === 0 && onlyRemoving ? "destructive" : "default"} disabled={!ready} onClick={() => void startExport()}>{tr(onlyRemoving ? "export.apply" : "export.button")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
