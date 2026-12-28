import { useState } from "react"
import { ActivityIcon, Loader2Icon, SearchIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from "@/components/ui/context-menu"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { Toggle } from "@/components/ui/toggle"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { analyzeTracks, canAnalyze, cancelAnalysis, useAnalyzer } from "@/lib/analyzer"
import { longTime, number, plural } from "@/lib/format"
import { clearFilters, folderName, isFiltered, removeTag, renameTag, selectList, selectPicked, selectTags, set, toggled, useStore } from "@/lib/store"
import { EnergyBars } from "./Energy"

/** Analisa o que ainda falta na lista visível, ou mostra o andamento. */
function Analyze() {
  const list = useStore(selectList)
  const { queue, done } = useAnalyzer()
  const missing = list.filter((t) => !t.analyzed && canAnalyze(t.id))
  if (queue.length) {
    return (
      <Button variant="ghost" size="sm" className="window-no-drag tabular-nums" onClick={cancelAnalysis} title="Cancelar a análise">
        <Loader2Icon className="animate-spin" />Analisando {done + 1} de {done + queue.length}
      </Button>
    )
  }
  if (!missing.length) return null
  return (
    <Button variant="ghost" size="sm" className="window-no-drag" onClick={() => analyzeTracks(missing.map((t) => t.id))} title="Calcular BPM, grade e tom do que falta nesta lista">
      <ActivityIcon />Analisar {number(missing.length)}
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
            ? `${plural(picked, "selecionada", "selecionadas")} de ${number(list.length)}`
            : [plural(list.length, "música", "músicas"), total ? longTime(total) : ""].filter(Boolean).join(" · ")}
        </p>
      </div>
      <Analyze />
      <InputGroup className="window-no-drag w-56 border-transparent bg-muted">
        <InputGroupAddon><SearchIcon /></InputGroupAddon>
        <InputGroupInput
          id="search" type="search" placeholder="Buscar" aria-label="Buscar músicas" spellCheck={false}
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
        multiple spacing={0} aria-label="Filtrar por energia" className="shrink-0 gap-0.5 rounded-lg bg-muted p-0.5"
        value={[...s.energies].map(String)} onValueChange={(v: string[]) => set({ energies: new Set(v.map(Number)) })}
      >
        {[1, 2, 3, 4, 5, 0].map((n) => (
          <ToggleGroupItem
            key={n} value={String(n)} title={n ? `Energia ${n}` : "Músicas sem energia definida"} aria-label={n ? `Energia ${n}` : "Sem nota"}
            className="h-6! min-w-0 rounded-md! px-2! text-xs font-normal text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-sm dark:aria-pressed:bg-accent"
          >
            {n ? <EnergyBars level={n} /> : "Sem nota"}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>

      {tags.length > 0 && (
        <ContextMenu>
          <ContextMenuTrigger
            role="group" aria-label="Filtrar por tag" className="no-scrollbar flex min-w-0 gap-1.5 overflow-x-auto p-0.5"
            onContextMenu={(e) => setMenu((e.target as HTMLElement).closest<HTMLElement>("[data-tag]")?.dataset.tag ?? null)}
            onWheel={(e) => { e.currentTarget.scrollLeft += e.deltaY }}
          >
            {tags.map((tag) => (
              <Toggle key={tag} data-tag={tag} className={`${chip} bg-muted`} pressed={s.tags.has(tag)} onPressedChange={() => set({ tags: toggled(s.tags, tag), untagged: false })}>
                {tag}
              </Toggle>
            ))}
            <Toggle variant="outline" className={`${chip} text-muted-foreground`} pressed={s.untagged} onPressedChange={(untagged) => set({ untagged, tags: new Set() })}>Sem tag</Toggle>
          </ContextMenuTrigger>
          {menu && (
            <ContextMenuContent className="w-56">
              <ContextMenuItem onClick={() => renameTag(menu)}>Renomear tag…</ContextMenuItem>
              <ContextMenuItem variant="destructive" onClick={() => removeTag(menu)}>Remover de todas as músicas…</ContextMenuItem>
            </ContextMenuContent>
          )}
        </ContextMenu>
      )}
      {s.tags.size > 1 && (
        <Button variant="link" size="xs" title="Alternar entre exigir todas as tags ou qualquer uma" onClick={() => set({ anyTag: !s.anyTag })}>
          {s.anyTag ? "Com qualquer uma" : "Com todas"}
        </Button>
      )}
      {isFiltered(s) && <Button variant="link" size="xs" onClick={clearFilters}>Limpar</Button>}
    </div>
  )
}
