import { useEffect, useRef, useState, type ReactNode } from "react"
import { CheckIcon, DownloadIcon, ExternalLinkIcon, FileAudioIcon, GiftIcon, Loader2Icon, MusicIcon, RotateCwIcon, SearchIcon, ShoppingCartIcon } from "lucide-react"
import { toast } from "sonner"
import { cn } from "cn"
import { create } from "zustand"

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { call, type Buy, type Remote, type Source, type YoutubeResult } from "@/lib/api"
import { cancelDownloads, enqueue, enqueueFile, fileKey, useDownload } from "@/lib/downloader"
import { time } from "@/lib/format"
import { t, type Key } from "@/lib/i18n"
import { set, useStore } from "@/lib/store"

/** Chave que alterna entre a biblioteca e a tela de explorar e baixar. */
export function ModeSwitch() {
  const mode = useStore((s) => s.mode)
  return (
    <div role="radiogroup" aria-label={t("mode.label")} className="window-no-drag grid auto-cols-fr grid-flow-col rounded-lg bg-muted p-0.5 text-xs">
      {(["library", "explore"] as const).map((value) => (
        <button
          key={value} type="button" role="radio" aria-checked={mode === value} onClick={() => set({ mode: value })}
          className={cn("h-7 rounded-md px-3 text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring", mode === value && "bg-background font-medium text-foreground shadow-sm dark:bg-accent")}
        >
          {t(`mode.${value}`)}
        </button>
      ))}
    </div>
  )
}

/** Na biblioteca: aparece só enquanto há download, e leva à tela de explorar. */
export function DownloadStatus() {
  const { queue, percent, gate } = useDownload()
  if (!queue.length && !gate) return null
  // O download da fila tem prioridade; o da janela de download grátis aparece quando a fila está vazia.
  const shown = queue.length ? percent : gate!.percent
  return (
    <Button
      variant="ghost" size="sm" className="window-no-drag tabular-nums text-primary" role="status" title={gate && !queue.length ? gate.name : undefined}
      onClick={() => set({ mode: "explore" })}
    >
      <Loader2Icon className="animate-spin" />{t("download.running")} {Math.round(shown)}%{queue.length > 1 && ` · +${queue.length - 1}`}
    </Button>
  )
}

type Page = { tracks: Remote[]; next: string | null; loading: boolean; error: string; loaded: boolean }
const blank = (): Page => ({ tracks: [], next: null, loading: false, error: "", loaded: false })

// Fora do componente para as listas continuarem lá quando o usuário volta à biblioteca.
/** `search`: a música cujo nome está sendo procurado no YouTube. `bandcamp`: a música cujo áudio será baixado do Bandcamp. */
const useExplore = create<{ tab: Source | "link"; user: string; likes: Page; uploads: Page; search: Remote | null; bandcamp: Remote | null }>(() => ({ tab: "likes", user: "", likes: blank(), uploads: blank(), search: null, bandcamp: null }))

const queryOf = (track: Remote) => [track.artist, track.title].filter(Boolean).join(" - ")
const requests: Record<Source, number> = { likes: 0, uploads: 0 }

async function load(source: Source, more = false) {
  const s = useExplore.getState()
  const page = s[source]
  if (more && (page.loading || !page.next)) return
  const current = ++requests[source]
  useExplore.setState({ [source]: more ? { ...page, loading: true, error: "" } : { ...blank(), loading: true } })
  try {
    const result = await call("soundcloudList", s.user, source, more ? page.next! : undefined)
    // Uma busca nova começou enquanto esta estava no caminho.
    if (current !== requests[source]) return
    const seen = new Set(useExplore.getState()[source].tracks.map((x) => x.id))
    useExplore.setState((now) => ({ [source]: { ...now[source], tracks: [...now[source].tracks, ...result.tracks.filter((x) => !seen.has(x.id))], next: result.next, loading: false, loaded: true } }))
  } catch (err) {
    if (current === requests[source]) useExplore.setState((now) => ({ [source]: { ...now[source], loading: false, error: (err as Error).message } }))
  }
}

/** Botão de uma ação que entra na fila de downloads. */
function Job({ jobKey, run, icon, label, hint, disabled }: { jobKey: string; run: () => void; icon: ReactNode; label?: string; hint: string; disabled?: boolean }) {
  const active = useDownload((s) => s.queue[0] === jobKey)
  const queued = useDownload((s) => s.queue.includes(jobKey))
  const done = useDownload((s) => s.done.has(jobKey))
  const failed = useDownload((s) => s.failed.get(jobKey))
  const percent = useDownload((s) => (s.queue[0] === jobKey ? Math.round(s.percent) : 0))
  if (active) return <span className="flex h-8 min-w-16 items-center justify-center gap-1 text-xs text-muted-foreground tabular-nums"><Loader2Icon className="size-3.5 animate-spin" />{percent}%</span>
  if (queued) return <span className="flex h-8 min-w-16 items-center justify-center text-xs text-muted-foreground">{t("likes.queued")}</span>
  if (done) return <span className="flex h-8 min-w-16 items-center justify-center gap-1 text-xs text-primary"><CheckIcon className="size-4" />{t("likes.done")}</span>
  return (
    <Button variant="outline" size="sm" disabled={disabled} onClick={run} title={failed ?? hint} aria-label={`${hint}`}>
      {failed ? <RotateCwIcon className="text-destructive" /> : icon}{label}
    </Button>
  )
}

const BUY_ICON = { gate: GiftIcon, store: ShoppingCartIcon, other: ExternalLinkIcon }
const BUY_HINT: Record<Buy["kind"], Key> = { gate: "explore.buyGate", store: "explore.buyStore", other: "explore.buyOther" }

/** Link de compra ou de download grátis; o site (Hypeddit, Beatport...) aparece no botão. */
function BuyLink({ buy, mark }: { buy: Buy; mark: string }) {
  const Icon = BUY_ICON[buy.kind]
  const hint = t(BUY_HINT[buy.kind], { store: buy.name })
  return (
    <Button
      variant="outline" size="sm" title={buy.title ? `${hint} — ${buy.title}` : hint} aria-label={hint}
      className={cn(buy.kind === "gate" && "border-primary/50 text-primary hover:text-primary")}
      // Sites de download grátis abrem numa janela do Kura, que recolhe o arquivo; lojas abrem no navegador.
      onClick={() => void (buy.kind === "gate" ? call("openGate", buy.url, mark) : call("openLink", buy.url)).catch((err: Error) => toast.error(err.message))}
    >
      <Icon />{buy.kind === "gate" && <span className="text-[11px] opacity-80">{t("explore.free")}</span>}{buy.name}
    </Button>
  )
}

const isBandcamp = (buy: Buy) => buy.name === "Bandcamp"

function Thumb({ track }: { track: Remote }) {
  const [broken, setBroken] = useState(false)
  return (
    <div className="grid size-12 shrink-0 place-items-center overflow-hidden rounded-md bg-muted text-muted-foreground">
      {track.thumb && !broken
        ? <img src={track.thumb} alt="" loading="lazy" className="size-full object-cover" onError={() => setBroken(true)} />
        : <MusicIcon className="size-4" />}
    </div>
  )
}

function Row({ track }: { track: Remote }) {
  // Baixada de qualquer jeito: MP3 do SoundCloud, arquivo original ou resultado do YouTube.
  const downloaded = useDownload((s) => s.done.has(track.url) || s.done.has(fileKey(track.id)))
  return (
    <li className="flex items-center gap-3 rounded-lg px-2 py-2 hover:bg-row">
      <Thumb track={track} />
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-1.5 text-sm font-medium">
          <span className="truncate" title={track.title}>{track.title}</span>
          {downloaded && <CheckIcon className="size-4 shrink-0 text-primary" aria-label={t("likes.done")} />}
        </p>
        <p className="truncate text-xs text-muted-foreground">{[track.artist, track.preview && t("likes.preview")].filter(Boolean).join(" · ")}</p>
      </div>
      <span className="w-12 text-right text-xs text-muted-foreground tabular-nums">{time(track.duration)}</span>
      <div className="flex shrink-0 items-center justify-end gap-1.5">
        {track.buy && (isBandcamp(track.buy)
          // Bandcamp não abre no navegador: um modal baixa o áudio direto.
          ? <Button variant="outline" size="sm" title={t("explore.bandcampHint")} aria-label={t("explore.bandcampHint")} onClick={() => useExplore.setState({ bandcamp: track })}><DownloadIcon />{track.buy.name}</Button>
          : <BuyLink buy={track.buy} mark={track.url} />)}
        {track.file && (
          <Job jobKey={fileKey(track.id)} run={() => enqueueFile(track.id, track.title, track.url)} icon={<FileAudioIcon />} label={t("explore.file")} hint={`${t("explore.fileHint")}: ${track.title}`} />
        )}
        {/* Sem o arquivo original (ou com loja que só vende), procura a música no YouTube. */}
        {(!track.file || track.buy?.name === "Beatport") && (
          <Button variant="outline" size="sm" title={t("explore.youtubeHint", { query: queryOf(track) })} aria-label={t("explore.youtubeHint", { query: queryOf(track) })} onClick={() => useExplore.setState({ search: track })}>
            <SearchIcon />{t("explore.youtube")}
          </Button>
        )}
        <Job
          jobKey={track.url} run={() => enqueue(track.url)} icon={<DownloadIcon />} label={t("download.button")} disabled={track.preview}
          hint={track.preview ? t("likes.previewOnly") : `${t("explore.mp3")}: ${track.title}`}
        />
      </div>
    </li>
  )
}

function YoutubeResults({ track }: { track: Remote }) {
  const [query, setQuery] = useState(queryOf(track))
  const [state, setState] = useState<{ loading: boolean; error: string; results: YoutubeResult[] | null }>({ loading: true, error: "", results: null })
  const request = useRef(0)

  const search = (text: string) => {
    const current = ++request.current
    setState({ loading: true, error: "", results: null })
    call("searchYoutube", text).then(
      (results) => { if (current === request.current) setState({ loading: false, error: "", results }) },
      (err: Error) => { if (current === request.current) setState({ loading: false, error: err.message, results: null }) },
    )
  }
  useEffect(() => { search(query) }, []) // eslint-disable-line

  return (
    <>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (query.trim()) search(query) }}>
        <Input aria-label={t("explore.youtube")} spellCheck={false} value={query} onChange={(e) => setQuery(e.target.value)} />
        <Button type="submit" variant="outline" disabled={!query.trim() || state.loading}>{t("header.search")}</Button>
      </form>
      <ul aria-label={t("explore.youtubeTitle")} className="-mx-1 max-h-[50vh] min-h-24 overflow-y-auto">
        {state.results?.map((video) => (
          <li key={video.id} className="flex items-center gap-3 rounded-lg px-1 py-1.5 hover:bg-row">
            <div className="grid h-10 w-[72px] shrink-0 place-items-center overflow-hidden rounded-md bg-muted text-muted-foreground">
              {video.thumb ? <img src={video.thumb} alt="" loading="lazy" className="size-full object-cover" /> : <MusicIcon className="size-4" />}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] font-medium" title={video.title}>{video.title}</p>
              <p className="truncate text-xs text-muted-foreground">{[video.channel, video.duration ? time(video.duration) : ""].filter(Boolean).join(" · ")}</p>
            </div>
            <Job jobKey={video.url} run={() => enqueue(video.url, track.url)} icon={<DownloadIcon />} label={t("download.button")} hint={`${t("explore.mp3")}: ${video.title}`} />
          </li>
        ))}
        <li className="grid min-h-10 place-items-center text-center text-xs text-muted-foreground">
          {state.loading ? <Loader2Icon className="size-4 animate-spin" />
            : state.error ? <span role="alert" className="text-destructive">{state.error}</span>
            : state.results && !state.results.length ? t("explore.youtubeNone") : null}
        </li>
      </ul>
    </>
  )
}

function YoutubeDialog() {
  const track = useExplore((s) => s.search)
  return (
    <Dialog open={track !== null} onOpenChange={(open) => { if (!open) useExplore.setState({ search: null }) }}>
      <DialogContent showCloseButton={false} className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("explore.youtubeTitle")}</DialogTitle>
          <DialogDescription className="truncate">{track?.title}</DialogDescription>
        </DialogHeader>
        {track && <YoutubeResults key={track.id} track={track} />}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => useExplore.setState({ search: null })}>{t("common.close")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Modal que baixa o áudio de uma música do Bandcamp, no lugar de abrir o site. */
function BandcampDialog() {
  const track = useExplore((s) => s.bandcamp)
  const buy = track?.buy && isBandcamp(track.buy) ? track.buy : null
  const album = buy ? /\/album\//.test(new URL(buy.url).pathname) : false
  const close = () => useExplore.setState({ bandcamp: null })
  return (
    <Dialog open={buy !== null} onOpenChange={(open) => { if (!open) close() }}>
      <DialogContent showCloseButton={false} className="sm:max-w-md [&>*]:min-w-0">
        <DialogHeader>
          <DialogTitle>{t("explore.bandcampTitle")}</DialogTitle>
        </DialogHeader>
        {track && buy && (
          <div className="grid min-w-0 gap-3">
            <div className="flex min-w-0 items-center gap-3 rounded-lg bg-muted/50 p-2">
              <Thumb track={track} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium" title={track.title}>{track.title}</p>
                <p className="truncate text-xs text-muted-foreground">{track.artist}</p>
                <p className="truncate text-xs text-muted-foreground" title={buy.url}>{buy.name} · {buy.url.replace(/^https?:\/\//, "")}</p>
              </div>
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{time(track.duration)}</span>
            </div>
            <p className="text-xs break-words text-muted-foreground">{t("explore.bandcampNote")}</p>
            {album && <p className="text-xs break-words text-foreground">{t("explore.bandcampAlbum")}</p>}
            <div className="flex flex-wrap items-center gap-2">
              <Job jobKey={buy.url} run={() => enqueue(buy.url, track.url)} icon={<DownloadIcon />} label={t("download.button")} hint={`${t("explore.mp3")}: ${track.title}`} />
              <Button variant="outline" size="sm" onClick={() => void call("openLink", buy.url).catch((err: Error) => toast.error(err.message))}>
                <ExternalLinkIcon />{t("explore.bandcampOpen")}
              </Button>
            </div>
          </div>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={close}>{t("common.close")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function Tracks({ source }: { source: Source }) {
  const page = useExplore((s) => s[source])
  const more = useRef<HTMLLIElement>(null)

  // Puxa a página seguinte quando o fim da lista aparece.
  useEffect(() => {
    if (!more.current || !page.next || page.loading || page.error) return
    const observer = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) void load(source, true) })
    observer.observe(more.current)
    return () => observer.disconnect()
  }, [source, page.next, page.loading, page.error])

  return (
    <ul aria-label={t("explore.list")} className="min-h-0 flex-1 overflow-y-auto px-3">
      {page.tracks.map((track) => <Row key={track.id} track={track} />)}
      <li ref={more} className="grid min-h-10 place-items-center text-center text-xs text-muted-foreground">
        {page.loading ? <Loader2Icon className="size-4 animate-spin" />
          : page.error ? <span role="alert" className="text-destructive">{page.error}</span>
          : page.loaded && !page.tracks.length && !page.next ? t(source === "likes" ? "likes.empty" : "explore.noUploads")
          : !page.loaded ? t(source === "likes" ? "likes.publicOnly" : "explore.publicUploads") : null}
      </li>
    </ul>
  )
}

function LinkForm() {
  const [url, setUrl] = useState("")
  const [sent, setSent] = useState("")
  const busy = useDownload((s) => s.queue.length > 0)
  const error = useDownload((s) => s.failed.get(sent))
  return (
    <form
      className="grid max-w-xl gap-3 px-[22px]"
      onSubmit={(e) => {
        e.preventDefault()
        const link = url.trim()
        if (!link) return
        setSent(link)
        enqueue(link)
        const stop = useDownload.subscribe((s) => {
          if (s.queue.includes(link)) return
          stop()
          if (!s.failed.has(link)) setUrl("")
        })
      }}
    >
      <p className="text-sm text-muted-foreground">{t("explore.linkText")}</p>
      <div className="flex gap-2">
        <Input autoFocus aria-label={t("download.link")} placeholder="https://" spellCheck={false} disabled={busy} value={url} onChange={(e) => setUrl(e.target.value)} />
        <Button type="submit" disabled={busy || !url.trim()}>{t("download.button")}</Button>
      </div>
      {error && <p role="alert" className="max-h-24 overflow-y-auto text-xs break-words text-destructive">{error}</p>}
    </form>
  )
}

function Progress() {
  const percent = useDownload((s) => s.percent)
  const waiting = useDownload((s) => s.queue.length - 1)
  return (
    <div className="mx-[22px] mb-3 flex items-center gap-3 text-xs text-muted-foreground tabular-nums">
      <div role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(percent)} className="h-1 flex-1 overflow-hidden rounded-full bg-foreground/10">
        <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${percent}%` }} />
      </div>
      {percent >= 100 ? t("download.converting") : `${Math.round(percent)}%`}
      {waiting > 0 && ` · ${t("download.waiting", { n: waiting })}`}
      <Button type="button" variant="ghost" size="xs" onClick={cancelDownloads}>{t("download.cancel")}</Button>
    </div>
  )
}

/** Tela inteira para achar músicas no SoundCloud (likes e envios de um perfil) ou baixar por link. */
export function Explore() {
  const { tab, user } = useExplore()
  const busy = useDownload((s) => s.queue.length > 0)

  useEffect(() => {
    if (!useExplore.getState().user) void call("soundcloudUser").then((saved) => {
      if (saved && !useExplore.getState().user) {
        useExplore.setState({ user: saved })
        if (useExplore.getState().tab !== "link") void load(useExplore.getState().tab as Source)
      }
    })
  }, [])

  const choose = (next: Source | "link") => {
    useExplore.setState({ tab: next })
    const page = next === "link" ? null : useExplore.getState()[next]
    if (next !== "link" && page && !page.loaded && !page.loading && user.trim()) void load(next)
  }
  const search = () => {
    if (!user.trim() || tab === "link") return
    // Outro perfil: as duas listas deixam de valer.
    const other: Source = tab === "likes" ? "uploads" : "likes"
    requests[other]++
    useExplore.setState({ [other]: blank() })
    void load(tab)
  }

  return (
    <>
      <header className="window-drag window-controls-gap flex h-[60px] shrink-0 items-center gap-4 pt-2 pl-[22px]">
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-[19px] leading-6 font-bold tracking-tight">{t("explore.title")}</h1>
          <p className="text-xs text-muted-foreground">{t("explore.subtitle")}</p>
        </div>
        <DownloadStatus />
        <ModeSwitch />
      </header>
      <div className="flex shrink-0 items-center gap-3 px-[22px] py-2.5">
        <div role="tablist" aria-label={t("explore.source")} className="grid shrink-0 auto-cols-fr grid-flow-col rounded-lg bg-muted p-0.5 text-xs">
          {([["likes", t("explore.likes")], ["uploads", t("explore.uploads")], ["link", t("explore.link")]] as const).map(([value, label]) => (
            <button
              key={value} type="button" role="tab" aria-selected={tab === value} onClick={() => choose(value)}
              className={cn("h-7 rounded-md px-3 text-muted-foreground", tab === value && "bg-background font-medium text-foreground shadow-sm dark:bg-accent")}
            >
              {label}
            </button>
          ))}
        </div>
        {tab !== "link" && (
          <form className="flex w-full max-w-md gap-2" onSubmit={(e) => { e.preventDefault(); search() }}>
            <Input aria-label={t("likes.userLabel")} placeholder={t("likes.userPlaceholder")} spellCheck={false} value={user} onChange={(e) => useExplore.setState({ user: e.target.value })} />
            <Button type="submit" variant="outline" disabled={!user.trim()}>{t("header.search")}</Button>
          </form>
        )}
      </div>
      {tab === "link" ? <div className="min-h-0 flex-1 pt-2"><LinkForm /></div> : <Tracks source={tab} />}
      {busy && <Progress />}
      <YoutubeDialog />
      <BandcampDialog />
    </>
  )
}
