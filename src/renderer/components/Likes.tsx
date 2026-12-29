import { useEffect, useRef, useState } from "react"
import { CheckIcon, DownloadIcon, Loader2Icon, MusicIcon, RotateCwIcon } from "lucide-react"
import { create } from "zustand"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { call, type Like } from "@/lib/api"
import { enqueue, useDownload } from "@/lib/downloader"
import { time } from "@/lib/format"
import { t as tr } from "@/lib/i18n"

// Fica fora do componente para a lista continuar lá quando o modal é reaberto.
const useLikes = create<{ user: string; tracks: Like[]; next: string | null; loading: boolean; error: string; loaded: boolean }>(() => ({
  user: "", tracks: [], next: null, loading: false, error: "", loaded: false,
}))

let request = 0

async function load(more = false) {
  const s = useLikes.getState()
  if (more && (s.loading || !s.next)) return
  const current = ++request
  useLikes.setState(more ? { loading: true, error: "" } : { loading: true, error: "", tracks: [], next: null, loaded: false })
  try {
    const page = await call("soundcloudLikes", s.user, more ? s.next! : undefined)
    // Uma busca nova começou enquanto esta estava no caminho.
    if (current !== request) return
    const seen = new Set(useLikes.getState().tracks.map((t) => t.id))
    useLikes.setState((now) => ({ tracks: [...now.tracks, ...page.tracks.filter((t) => !seen.has(t.id))], next: page.next, loading: false, loaded: true }))
  } catch (err) {
    if (current === request) useLikes.setState({ loading: false, error: (err as Error).message })
  }
}

function Action({ like }: { like: Like }) {
  const active = useDownload((s) => s.queue[0] === like.url)
  const queued = useDownload((s) => s.queue.includes(like.url))
  const done = useDownload((s) => s.done.has(like.url))
  const failed = useDownload((s) => s.failed.get(like.url))
  const percent = useDownload((s) => (s.queue[0] === like.url ? Math.round(s.percent) : 0))
  if (active) return <span className="flex items-center gap-1 text-[11px] text-muted-foreground tabular-nums"><Loader2Icon className="size-3 animate-spin" />{percent}%</span>
  if (queued) return <span className="text-[11px] text-muted-foreground">{tr("likes.queued")}</span>
  if (done) return <CheckIcon className="size-4 text-primary" aria-label={tr("likes.done")} />
  return (
    <Button
      variant="ghost" size="icon-sm" disabled={like.preview} onClick={() => enqueue(like.url)}
      title={like.preview ? tr("likes.previewOnly") : (failed ?? tr("download.button"))} aria-label={tr(failed ? "likes.retry" : "likes.downloadTrack", { title: like.title })}
    >
      {failed ? <RotateCwIcon className="text-destructive" /> : <DownloadIcon />}
    </Button>
  )
}

export function Likes() {
  const { user, tracks, next, loading, error, loaded } = useLikes()
  const [broken, setBroken] = useState<Set<number>>(new Set())
  const more = useRef<HTMLLIElement>(null)

  useEffect(() => {
    if (!useLikes.getState().user) void call("soundcloudUser").then((saved) => { if (saved && !useLikes.getState().user) { useLikes.setState({ user: saved }); void load() } })
  }, [])

  // Puxa a página seguinte quando o fim da lista aparece.
  useEffect(() => {
    if (!more.current || !next || loading || error) return
    const observer = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) void load(true) })
    observer.observe(more.current)
    return () => observer.disconnect()
  }, [next, loading, error])

  return (
    <div className="grid min-w-0 gap-3">
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (user.trim()) void load() }}>
        <Input aria-label={tr("likes.userLabel")} placeholder={tr("likes.userPlaceholder")} spellCheck={false} value={user} onChange={(e) => useLikes.setState({ user: e.target.value })} />
        <Button type="submit" variant="outline" disabled={!user.trim()}>{tr("header.search")}</Button>
      </form>
      <ul aria-label={tr("likes.list")} className="h-[46vh] overflow-y-auto">
        {tracks.map((t) => (
          <li key={t.id} className="flex items-center gap-2.5 py-1.5 pr-1">
            <div className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-md bg-muted text-muted-foreground">
              {t.thumb && !broken.has(t.id)
                ? <img src={t.thumb} alt="" loading="lazy" className="size-full object-cover" onError={() => setBroken((b) => new Set(b).add(t.id))} />
                : <MusicIcon className="size-4" />}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] font-medium" title={t.title}>{t.title}</p>
              <p className="truncate text-xs text-muted-foreground">{[t.artist, t.preview && tr("likes.preview")].filter(Boolean).join(" · ")}</p>
            </div>
            <span className="text-xs text-muted-foreground tabular-nums">{time(t.duration)}</span>
            <div className="grid w-12 shrink-0 place-items-center"><Action like={t} /></div>
          </li>
        ))}
        <li ref={more} className="grid min-h-8 place-items-center text-center text-xs text-muted-foreground">
          {loading ? <Loader2Icon className="size-4 animate-spin" />
            : error ? <span role="alert" className="text-destructive">{error}</span>
            : loaded && !tracks.length && !next ? tr("likes.empty")
            : !loaded ? tr("likes.publicOnly") : null}
        </li>
      </ul>
    </div>
  )
}
