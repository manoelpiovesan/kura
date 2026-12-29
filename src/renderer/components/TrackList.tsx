import { memo, useEffect, useLayoutEffect, useRef, useState } from "react"
import { ArrowDownIcon, ArrowUpDownIcon, ArrowUpIcon, MusicIcon, PauseIcon, PlayIcon } from "lucide-react"
import { cn } from "cn"

import { ContextMenu, ContextMenuCheckboxItem, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuShortcut, ContextMenuTrigger } from "@/components/ui/context-menu"
import { analyzeTracks } from "@/lib/analyzer"
import type { SortKey } from "@/lib/api"
import { keyLabel } from "@/lib/camelot"
import { decimal, time } from "@/lib/format"
import { t as tr, type Key } from "@/lib/i18n"
import { play, togglePlay, usePlayer } from "@/lib/player"
import { ALL, endDrag, folderName, isFiltered, LOOSE, pick, reveal, selectList, selectPicked, set, setEnergy, sortBy, toggleColumn, toggleKeyNotation, startDrag, useStore, type Item } from "@/lib/store"
import { EnergyControl } from "./Energy"
import { Tags } from "./Tags"

const ROW = 50
const OVERSCAN = 4

// "BPM" não se traduz. `width` é a faixa da coluna na grade; título e tempo não podem ser ocultados.
const COLUMNS: { key: SortKey; name: Key | null; width: string; fixed?: boolean }[] = [
  { key: "title", name: "list.title", width: "minmax(140px, 3fr)", fixed: true },
  { key: "energy", name: "common.energy", width: "66px" },
  { key: "tags", name: "common.tags", width: "minmax(80px, 2fr)" },
  { key: "bpm", name: null, width: "42px" },
  { key: "key", name: "list.key", width: "58px" },
  { key: "folder", name: "list.folder", width: "minmax(0, 1fr)" },
  { key: "ext", name: "list.type", width: "40px" },
  { key: "bitrate", name: "list.bitrate", width: "64px" },
  { key: "duration", name: "list.time", width: "48px", fixed: true },
]

const visible = (hidden: string[]) => COLUMNS.filter((c) => !hidden.includes(c.key))
const gridOf = (hidden: string[]) => ["34px", ...visible(hidden).map((c) => c.width)].join(" ")

/** O título alterna entre Camelot e nome da escala; a seta ao lado ordena. */
function KeyColumn() {
  const sort = useStore((s) => s.sort)
  const notation = useStore((s) => s.keyNotation)
  const sorted = sort.key === "key"
  const Arrow = !sorted ? ArrowUpDownIcon : sort.dir > 0 ? ArrowUpIcon : ArrowDownIcon
  return (
    <div className={cn("flex h-full items-center gap-1 whitespace-nowrap", sorted && "font-medium text-foreground")}>
      <button type="button" className="h-full hover:text-foreground" title={tr(notation === "camelot" ? "list.showName" : "list.showCamelot")} onClick={toggleKeyNotation}>{tr("list.key")}</button>
      <button type="button" className={cn("grid h-full place-items-center hover:text-foreground", !sorted && "opacity-50")} title={tr("list.sortKey")} aria-label={tr("list.sortKey")} onClick={() => sortBy("key")}><Arrow className="size-3" /></button>
    </div>
  )
}

const labelOf = (name: Key | null) => (name ? tr(name) : "BPM")

/** Botão direito no cabeçalho: escolhe quais colunas aparecem. */
function Columns() {
  const sort = useStore((s) => s.sort)
  const hidden = useStore((s) => s.hidden)
  const Arrow = sort.dir > 0 ? ArrowUpIcon : ArrowDownIcon
  return (
    <ContextMenu>
      <ContextMenuTrigger render={<div />} className="track-grid mx-3 h-7 shrink-0 border-b pr-3.5 pl-2.5 text-[11.5px] text-muted-foreground">
      <span />
      {visible(hidden).map(({ key, name }) => [key, labelOf(name)] as const).map(([key, label]) => key === "key" ? <KeyColumn key={key} /> : (
        <button
          key={key} type="button" title={tr("list.sortBy", { column: key === "bpm" ? label : label.toLowerCase() })} onClick={() => sortBy(key)}
          className={cn("flex h-full items-center gap-0.5 whitespace-nowrap hover:text-foreground", key === "duration" && "justify-end", sort.key === key && "font-medium text-foreground")}
        >
          {label}{sort.key === key && <Arrow className="size-3" />}
        </button>
      ))}
      </ContextMenuTrigger>
      <ContextMenuContent className="w-48">
        <div className="px-1.5 py-1 text-xs text-muted-foreground">{tr("list.columns")}</div>
        {COLUMNS.filter((c) => !c.fixed).map((c) => (
          <ContextMenuCheckboxItem key={c.key} checked={!hidden.includes(c.key)} onCheckedChange={() => toggleColumn(c.key)}>{labelOf(c.name)}</ContextMenuCheckboxItem>
        ))}
      </ContextMenuContent>
    </ContextMenu>
  )
}

// Músicas sem capa (e a versão do arquivo), para não pedir de novo a cada rolagem.
const coverless = new Set<string>()

/** Capa embutida no arquivo; o ícone fica no lugar quando não há. */
function Thumb({ track }: { track: Item }) {
  const version = `${track.id}:${track.mtime}`
  const [failed, setFailed] = useState("")
  return (
    <div className="relative grid size-[34px] shrink-0 place-items-center overflow-hidden rounded-[5px] bg-muted text-muted-foreground">
      <MusicIcon className="size-3.5" />
      {failed !== version && !coverless.has(version) && (
        <img
          src={`/cover/${track.id}?v=${track.mtime}`} alt="" loading="lazy" draggable={false} className="absolute inset-0 size-full object-cover"
          onError={() => { coverless.add(version); setFailed(version) }}
        />
      )}
    </div>
  )
}

const Row = memo(function Row({ track, top, selected, state }: { track: Item; top: number; selected: boolean; state: "playing" | "paused" | null }) {
  const notation = useStore((s) => s.keyNotation)
  const hidden = useStore((s) => s.hidden)
  const show = (key: SortKey) => !hidden.includes(key)
  const Cue = state === "playing" ? PauseIcon : PlayIcon
  return (
    <div
      role="option" aria-selected={selected} id={`t${track.id}`} data-id={track.id} draggable
      className="group/row track-grid absolute inset-x-0 rounded-lg pr-3.5 pl-2.5 hover:bg-row aria-selected:bg-row-selected"
      style={{ top, height: ROW }}
    >
      <button
        type="button" tabIndex={-1} aria-label={tr(state === "playing" ? "common.pause" : "common.play")} onClick={() => (state ? togglePlay() : play(track.id))}
        className={cn("grid size-[30px] place-items-center rounded-full text-muted-foreground hover:bg-primary hover:text-primary-foreground", state && "text-primary")}
      >
        <Cue className="size-3.5 fill-current" />
      </button>
      <div className="flex min-w-0 items-center gap-2.5">
        <Thumb track={track} />
        <div className="min-w-0">
          <div className={cn("truncate font-medium", state && "text-primary")} title={track.file}>{track.title}</div>
          {track.artist && <div className="truncate text-xs text-muted-foreground">{track.artist}</div>}
        </div>
      </div>
      {show("energy") && <EnergyControl level={track.energy} onChange={(v) => void setEnergy([track.id], v)} />}
      {show("tags") && <Tags track={track} />}
      {show("bpm") && <div className="text-xs tabular-nums">{track.bpm ? decimal(track.bpm) : ""}</div>}
      {show("key") && <div className="truncate text-xs text-muted-foreground">{keyLabel(track.key, notation)}</div>}
      {show("folder") && <div className="truncate text-xs text-muted-foreground" title={track.folder}>{track.folder ? folderName(track.folder) : "—"}</div>}
      {show("ext") && <div className="text-[11px] text-muted-foreground">{track.ext.toUpperCase()}</div>}
      {show("bitrate") && <div className="truncate text-xs tabular-nums text-muted-foreground">{track.bitrate ? `${track.bitrate} kbps` : ""}</div>}
      <div className="text-right text-xs text-muted-foreground tabular-nums">{track.duration ? time(track.duration) : ""}</div>
    </div>
  )
})

function Empty() {
  const s = useStore()
  if (!s.ready) return null
  const [head, text] = s.missing ? [tr("list.missing"), s.root]
    : isFiltered(s) ? [tr("list.noMatch"), tr("list.noMatchHint")]
      : s.view === ALL ? [tr("list.none"), tr("list.noneHint", { root: s.root })]
        : s.view === LOOSE ? [tr("list.tidy"), tr("list.tidyHint")]
          : [tr("list.emptyFolder"), tr("list.emptyFolderHint")]
  return (
    <div className="absolute inset-0 grid place-content-center justify-items-center gap-1 text-center text-muted-foreground">
      <strong className="text-[15px] font-semibold text-foreground">{head}</strong>
      <span>{text}</span>
    </div>
  )
}

const idAt = (target: EventTarget) => {
  const el = (target as HTMLElement).closest<HTMLElement>("[data-id]")
  return el ? Number(el.dataset.id) : null
}
const onButton = (target: EventTarget) => Boolean((target as HTMLElement).closest("button"))

export function TrackList() {
  const list = useStore(selectList)
  const picked = useStore((s) => s.picked)
  const focus = useStore((s) => s.focus)
  const view = useStore((s) => s.view)
  const query = useStore((s) => s.query)
  const current = usePlayer((s) => s.id)
  const playing = usePlayer((s) => s.playing)
  const box = useRef<HTMLDivElement>(null)
  const [range, setRange] = useState({ first: 0, last: 30 })
  const [menuOpen, setMenuOpen] = useState(false)
  const hidden = useStore((s) => s.hidden)
  const point = useRef({ x: 0, y: 0 })

  // Só as linhas visíveis existem na página, então coleções enormes continuam leves.
  const measure = () => {
    const el = box.current!
    const first = Math.max(0, Math.floor(el.scrollTop / ROW) - OVERSCAN)
    const last = Math.ceil((el.scrollTop + el.clientHeight) / ROW) + OVERSCAN
    setRange((r) => (r.first === first && r.last === last ? r : { first, last }))
  }
  useLayoutEffect(() => {
    const observer = new ResizeObserver(measure)
    observer.observe(box.current!)
    return () => observer.disconnect()
  }, [])
  useLayoutEffect(() => { box.current!.scrollTop = 0 }, [view, query])
  useLayoutEffect(measure, [list.length])

  useEffect(() => {
    const el = box.current!
    const y = list.findIndex((t) => t.id === focus) * ROW
    if (y < 0) return
    if (y < el.scrollTop) el.scrollTop = y
    else if (y + ROW + 8 > el.scrollTop + el.clientHeight) el.scrollTop = y + ROW + 8 - el.clientHeight
    // Só quando o foco muda: reordenar não deve puxar a rolagem.
  }, [focus]) // eslint-disable-line

  const openPicker = (kind: "tags" | "folder") => {
    const rect = new DOMRect(point.current.x, point.current.y, 0, 0)
    // Espera o menu devolver o foco antes de abrir o seletor.
    setTimeout(() => set({ picker: { kind, ids: selectPicked(useStore.getState()), anchor: { getBoundingClientRect: () => rect } } }), 60)
  }
  const chosen = menuOpen ? list.filter((t) => picked.has(t.id)) : []
  const level = chosen.length && chosen.every((t) => t.energy === chosen[0].energy) ? chosen[0].energy : 0

  return (
    <div className="contents" style={{ "--track-cols": gridOf(hidden) } as React.CSSProperties}>
      <Columns />
      <ContextMenu open={menuOpen} onOpenChange={setMenuOpen}>
        <ContextMenuTrigger
          render={<div ref={box} id="list" />}
          role="listbox" aria-multiselectable tabIndex={0} aria-label={tr("list.label")} aria-activedescendant={focus === null ? undefined : `t${focus}`}
          className="relative min-h-0 flex-1 overflow-y-auto px-3 outline-none"
          onScroll={measure}
          onMouseDown={(e) => {
            if (e.button || onButton(e.target)) return
            const id = idAt(e.target)
            if (id === null) set({ picked: new Set() })
            else if (e.shiftKey || e.ctrlKey || e.metaKey) pick(id, { range: e.shiftKey, add: !e.shiftKey })
            else if (!picked.has(id)) pick(id)
          }}
          onClick={(e) => {
            const id = idAt(e.target)
            if (id !== null && !onButton(e.target) && !e.shiftKey && !e.ctrlKey && !e.metaKey) pick(id)
          }}
          onDoubleClick={(e) => {
            const id = idAt(e.target)
            if (id !== null && !onButton(e.target)) play(id)
          }}
          onContextMenu={(e) => {
            const id = idAt(e.target)
            // Fora de uma linha não há menu.
            if (id === null) return e.preventBaseUIHandler()
            point.current = { x: e.clientX, y: e.clientY }
            if (!picked.has(id)) pick(id)
          }}
          onDragStart={(e) => {
            const track = list.find((t) => t.id === idAt(e.target))
            if (!track) return
            const ids = picked.has(track.id) ? selectPicked(useStore.getState()) : [track.id]
            startDrag(e, { ids }, ids.length > 1 ? tr("count.tracks", { n: ids.length }) : track.title)
          }}
          onDragEnd={endDrag}
        >
          <div className="relative" style={{ height: list.length * ROW + 8 }}>
            {list.slice(range.first, range.last).map((t, i) => (
              <Row key={t.id} track={t} top={(range.first + i) * ROW + 4} selected={picked.has(t.id)} state={t.id !== current ? null : playing ? "playing" : "paused"} />
            ))}
          </div>
          {!list.length && <Empty />}
        </ContextMenuTrigger>
        <ContextMenuContent className="w-64">
          <div className="flex items-center justify-between px-1.5 py-1 text-sm">
            {tr("common.energy")}
            <EnergyControl level={level} onChange={(v) => { setMenuOpen(false); void setEnergy(chosen.map((t) => t.id), v) }} />
          </div>
          <ContextMenuSeparator />
          <ContextMenuItem onClick={() => focus !== null && play(focus)}>{tr("common.play")}<ContextMenuShortcut>Enter</ContextMenuShortcut></ContextMenuItem>
          <ContextMenuItem disabled={chosen.length !== 1} onClick={() => set({ editing: chosen[0].id })}>{tr("list.edit")}</ContextMenuItem>
          <ContextMenuItem onClick={() => openPicker("tags")}>{tr("list.tagsMenu")}<ContextMenuShortcut>T</ContextMenuShortcut></ContextMenuItem>
          <ContextMenuItem onClick={() => openPicker("folder")}>{tr("list.moveMenu")}<ContextMenuShortcut>M</ContextMenuShortcut></ContextMenuItem>
          <ContextMenuItem onClick={() => analyzeTracks(chosen.map((t) => t.id))}>{tr("list.analyze")}</ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem onClick={() => focus !== null && void reveal({ track: focus })}>{tr("list.reveal")}</ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
    </div>
  )
}
