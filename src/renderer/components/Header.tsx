import { useState } from "react"
import { ActivityIcon, SearchIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from "@/components/ui/context-menu"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { Toggle } from "@/components/ui/toggle"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { analyzeTracks, canAnalyze, useAnalyzer } from "@/lib/analyzer"
import { longTime, number } from "@/lib/format"
import { t } from "@/lib/i18n"
import { clearFilters, folderName, isFiltered, removeTag, renameTag, selectList, selectPicked, selectTags, set, toggled, useStore } from "@/lib/store"
import { EnergyBars } from "./Energy"
import { DownloadStatus, ModeSwitch } from "./Explore"
import { ExportButton } from "./Export"

/** Analisa o que ainda falta na lista visível. O andamento aparece no rodapé. */
function Analyze() {
  const list = useStore(selectList)
  const busy = useAnalyzer((a) => a.queue.length > 0)
  const missing = list.filter((t) => !t.analyzed && canAnalyze(t.id))
  if (busy || !missing.length) return null
  return (
    <Button variant="ghost" size="sm" className="window-no-drag" onClick={() => analyzeTracks(missing.map((t) => t.id))} title={t("header.analyzeHint")}>
      <ActivityIcon />{t("header.analyze", { n: missing.length })}
    </Button>
  )
}

export function Header() {
  const view = useStore((s) => s.view)
  const query = useStore((s) => s.query)
  const list = useStore(selectList)
  const picked = useStore((s) => selectPicked(s).length)
  const total = list.reduce((sum, t) => sum + t.duration, 0)

  return (
    <header className="window-drag window-controls-gap flex h-[60px] shrink-0 items-center gap-4 pt-2 pl-[22px]">
      <div className="min-w-0 flex-1">
        <h1 className="truncate text-[19px] leading-6 font-bold tracking-tight">{folderName(view)}</h1>
        <p className="text-xs text-muted-foreground">
          {picked > 1
            ? t("header.picked", { n: picked, total: number(list.length) })
            : [t("count.tracks", { n: list.length }), total ? longTime(total) : ""].filter(Boolean).join(" · ")}
        </p>
      </div>
      <Analyze />
      <DownloadStatus />
      <ExportButton />
      <ModeSwitch />
      <InputGroup className="window-no-drag w-56 border-transparent bg-muted">
        <InputGroupAddon><SearchIcon /></InputGroupAddon>
        <InputGroupInput
          id="search" type="search" placeholder={t("header.search")} aria-label={t("header.searchLabel")} spellCheck={false}
          className="text-[13px]!" value={query} onChange={(e) => set({ query: e.target.value })}
        />
      </InputGroup>
    </header>
  )
}

export function Filters() {
  const s = useStore()
  const tags = selectTags(s)
  const [menu, setMenu] = useState<string | null>(null)
  const chip = "h-[26px] shrink-0 rounded-full px-2.5 text-xs font-normal aria-pressed:bg-primary aria-pressed:text-primary-foreground"

  return (
    <div className="flex shrink-0 items-center gap-2.5 px-[22px] py-2.5">
      <ToggleGroup
        multiple spacing={0} aria-label={t("filters.byEnergy")} className="shrink-0 gap-0.5 rounded-lg bg-muted p-0.5"
        value={[...s.energies].map(String)} onValueChange={(v: string[]) => set({ energies: new Set(v.map(Number)) })}
      >
        {[1, 2, 3, 4, 5, 0].map((n) => (
          <ToggleGroupItem
            key={n} value={String(n)} title={n ? t("common.energyLevel", { level: n }) : t("filters.noEnergyHint")} aria-label={n ? t("common.energyLevel", { level: n }) : t("filters.noEnergy")}
            className="h-6! min-w-0 rounded-md! px-2! text-xs font-normal text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-sm dark:aria-pressed:bg-accent"
          >
            {n ? <EnergyBars level={n} /> : t("filters.noEnergy")}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>

      {tags.length > 0 && (
        <ContextMenu>
          <ContextMenuTrigger
            role="group" aria-label={t("filters.byTag")} className="no-scrollbar flex min-w-0 gap-1.5 overflow-x-auto p-0.5"
            onContextMenu={(e) => setMenu((e.target as HTMLElement).closest<HTMLElement>("[data-tag]")?.dataset.tag ?? null)}
            onWheel={(e) => { e.currentTarget.scrollLeft += e.deltaY }}
          >
            {tags.map((tag) => (
              <Toggle key={tag} data-tag={tag} className={`${chip} bg-muted`} pressed={s.tags.has(tag)} onPressedChange={() => set({ tags: toggled(s.tags, tag), untagged: false })}>
                {tag}
              </Toggle>
            ))}
            <Toggle variant="outline" className={`${chip} text-muted-foreground`} pressed={s.untagged} onPressedChange={(untagged) => set({ untagged, tags: new Set() })}>{t("filters.untagged")}</Toggle>
          </ContextMenuTrigger>
          {menu && (
            <ContextMenuContent className="w-56">
              <ContextMenuItem onClick={() => renameTag(menu)}>{t("filters.renameTag")}</ContextMenuItem>
              <ContextMenuItem variant="destructive" onClick={() => removeTag(menu)}>{t("filters.removeTag")}</ContextMenuItem>
            </ContextMenuContent>
          )}
        </ContextMenu>
      )}
      {s.tags.size > 1 && (
        <Button variant="link" size="xs" title={t("filters.anyHint")} onClick={() => set({ anyTag: !s.anyTag })}>
          {t(s.anyTag ? "filters.any" : "filters.all")}
        </Button>
      )}
      {isFiltered(s) && <Button variant="link" size="xs" onClick={clearFilters}>{t("filters.clear")}</Button>}
    </div>
  )
}
