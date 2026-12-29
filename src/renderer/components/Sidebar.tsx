import { useRef, useState } from "react"
import { ChevronRightIcon, FolderIcon, FolderInputIcon, FolderPlusIcon, InboxIcon, LibraryIcon, SettingsIcon } from "lucide-react"
import { cn } from "cn"

import { Button } from "@/components/ui/button"
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from "@/components/ui/context-menu"
import { analyzeFolder, folderAnalysis } from "@/lib/analyzer"
import { openExport } from "@/lib/exporter"
import { compare, number, parentOf } from "@/lib/format"
import { t } from "@/lib/i18n"
import {
  ALL, canDrop, chooseRoot, drop, endDrag, folderName, LOOSE, moveFolder, newFolder, newFolderHere, renameFolder, reveal,
  selectCounts, set, startDrag, toggled, useStore,
} from "@/lib/store"

type RowProps = {
  view: string; icon: typeof FolderIcon; depth?: number; expandable?: boolean
  hot: string | null; setHot: (view: string | null) => void
}

function Row({ view, icon: Icon, depth = 0, expandable = false, hot, setHot }: RowProps) {
  const active = useStore((s) => s.view === view)
  const open = useStore((s) => s.open.has(view))
  const count = useStore((s) => selectCounts(s).get(view) ?? 0)
  const spring = useRef<ReturnType<typeof setTimeout>>(undefined)
  const real = view !== ALL && view !== LOOSE
  const target = real ? view : ""
  const toggle = () => set((s) => ({ open: toggled(s.open, view) }))
  const leave = () => {
    clearTimeout(spring.current)
    setHot(null)
  }

  return (
    <div
      className={cn(
        "relative flex h-[30px] items-center rounded-md hover:bg-foreground/5",
        active && "bg-foreground/8 font-medium hover:bg-foreground/8",
        hot === view && "bg-primary! text-primary-foreground",
      )}
      data-view={view}
      draggable={real}
      onDragStart={(e) => startDrag(e, { folder: view }, folderName(view))}
      onDragEnd={endDrag}
      onDragOver={(e) => {
        if (!canDrop(target)) return
        e.preventDefault()
        e.dataTransfer.dropEffect = "move"
        if (hot === view) return
        setHot(view)
        // Parar sobre uma pasta fechada por um instante mostra as subpastas.
        if (expandable && !open) spring.current = setTimeout(toggle, 700)
      }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) leave() }}
      onDrop={(e) => {
        e.preventDefault()
        leave()
        drop(target)
      }}
    >
      {expandable && (
        <button
          type="button" onClick={toggle} aria-label={t(open ? "sidebar.collapse" : "sidebar.expand")} aria-expanded={open}
          className="absolute z-10 grid h-full w-5 place-items-center opacity-60 hover:opacity-100"
          style={{ left: depth * 14 }}
        >
          <ChevronRightIcon className={cn("size-3 transition-transform", open && "rotate-90")} strokeWidth={2.6} />
        </button>
      )}
      <button
        type="button" title={real ? view : undefined} aria-current={active || undefined}
        className="flex h-full min-w-0 flex-1 items-center gap-2 rounded-md pr-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
        style={{ paddingLeft: 20 + depth * 14 }}
        onClick={() => set({ view })}
        onDoubleClick={() => expandable && toggle()}
      >
        <Icon className={cn("size-4 shrink-0 text-primary", hot === view && "text-current")} />
        <span className="flex-1 truncate">{folderName(view)}</span>
        {count > 0 && <span className={cn("text-[11.5px] font-normal text-muted-foreground tabular-nums", hot === view && "text-current")}>{number(count)}</span>}
      </button>
    </div>
  )
}

export function Sidebar() {
  const folders = useStore((s) => s.folders)
  const open = useStore((s) => s.open)
  const [hot, setHot] = useState<string | null>(null)
  const [menu, setMenu] = useState(ALL)

  const children = new Map<string, string[]>()
  for (const f of folders) {
    if (!f) continue
    const siblings = children.get(parentOf(f))
    if (siblings) siblings.push(f)
    else children.set(parentOf(f), [f])
  }
  const branch = (parent: string, depth: number): React.ReactNode[] =>
    (children.get(parent) ?? []).sort(compare).flatMap((f) => [
      <Row key={f} view={f} icon={FolderIcon} depth={depth} expandable={children.has(f)} hot={hot} setHot={setHot} />,
      ...(open.has(f) ? branch(f, depth + 1) : []),
    ])

  const real = menu !== ALL && menu !== LOOSE
  useStore((s) => s.tracks) // o menu acompanha a análise
  const { missing, ready } = folderAnalysis(menu)
  return (
    <aside className="flex min-h-0 flex-col border-r bg-sidebar">
      <div className="window-drag h-5 shrink-0" />
      <ContextMenu>
        <ContextMenuTrigger
          render={<nav aria-label={t("sidebar.folders")} />}
          className="min-h-0 flex-1 overflow-y-auto px-2.5 pb-3"
          onContextMenu={(e) => setMenu((e.target as HTMLElement).closest<HTMLElement>("[data-view]")?.dataset.view ?? ALL)}
        >
          <Row view={ALL} icon={LibraryIcon} hot={hot} setHot={setHot} />
          <Row view={LOOSE} icon={InboxIcon} hot={hot} setHot={setHot} />
          <h2 className="px-2 pt-4 pb-1 text-[11px] font-semibold text-muted-foreground">{t("sidebar.folders")}</h2>
          {children.size ? branch("", 0) : <p className="px-2 text-muted-foreground">{t("sidebar.noFolders")}</p>}
        </ContextMenuTrigger>
        <ContextMenuContent className="w-60">
          <ContextMenuItem onClick={() => newFolder(real ? menu : "")}>{t(real ? "sidebar.newSubfolder" : "sidebar.newFolderMenu")}</ContextMenuItem>
          {real && <ContextMenuItem onClick={() => renameFolder(menu)}>{t("sidebar.renameMenu")}</ContextMenuItem>}
          {real && menu.includes("/") && <ContextMenuItem onClick={() => void moveFolder(menu, "")}>{t("sidebar.moveRoot")}</ContextMenuItem>}
          {real && (missing.length > 0 || !ready.length) && <ContextMenuItem onClick={() => analyzeFolder(menu)}>{ready.length ? t("sidebar.analyzeMissing", { n: missing.length }) : t("sidebar.analyzeFolder")}</ContextMenuItem>}
          {real && ready.length > 0 && <ContextMenuItem title={t("sidebar.reanalyzeHint")} onClick={() => analyzeFolder(menu, true)}>{t("sidebar.reanalyze")}</ContextMenuItem>}
          {real && <ContextMenuItem onClick={() => openExport(menu)}>{t("sidebar.exportMenu")}</ContextMenuItem>}
          <ContextMenuSeparator />
          <ContextMenuItem onClick={() => void reveal({ folder: real ? menu : "" })}>{t("sidebar.reveal")}</ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
      <footer className="flex items-center gap-1 border-t p-2">
        <Button variant="ghost" size="sm" onClick={newFolderHere}><FolderPlusIcon />{t("sidebar.newFolder")}</Button>
        <Button variant="ghost" size="icon-sm" className="ml-auto" title={t("sidebar.chooseRoot")} aria-label={t("sidebar.chooseRoot")} onClick={() => void chooseRoot()}><FolderInputIcon /></Button>
        <Button variant="ghost" size="icon-sm" title={t("settings.title")} aria-label={t("settings.title")} onClick={() => set({ settings: true })}><SettingsIcon /></Button>
      </footer>
    </aside>
  )
}
