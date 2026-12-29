import { useEffect, useRef, useState } from "react"
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { analyzeTracks, keepGrid, useAnalyzer } from "@/lib/analyzer"
import { ANALYSIS_RATE } from "@/lib/analysis"
import { call } from "@/lib/api"
import { decodeMono } from "@/lib/audio-data"
import { t as tr } from "@/lib/i18n"
import { audio } from "@/lib/player"
import { patch, type Item } from "@/lib/store"

const SPAN = 8 // segundos visíveis
const RESOLUTION = 200 // picos por segundo

async function zoomPeaks(id: number) {
  const samples = await decodeMono(id)
  const step = Math.round(ANALYSIS_RATE / RESOLUTION)
  const peaks = new Float32Array(Math.ceil(samples.length / step))
  for (let i = 0; i < samples.length; i++) {
    const v = Math.abs(samples[i])
    const b = (i / step) | 0
    if (v > peaks[b]) peaks[b] = v
  }
  return { peaks, rate: ANALYSIS_RATE / step }
}

/** Trecho ampliado em volta da posição atual, com as batidas, para conferir e corrigir a grade. */
export function BeatGrid({ track }: { track: Item }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const grid = useRef(track)
  grid.current = track
  const [zoom, setZoom] = useState<Awaited<ReturnType<typeof zoomPeaks>> | null>(null)
  const busy = useAnalyzer((s) => s.queue.includes(track.id))

  useEffect(() => {
    let live = true
    zoomPeaks(track.id).then((z) => { if (live) setZoom(z) }).catch(() => {})
    return () => { live = false }
  }, [track.id])

  useEffect(() => {
    const el = canvas.current!
    const ctx = el.getContext("2d")!
    let frame = 0
    const draw = () => {
      frame = requestAnimationFrame(draw)
      const dpr = devicePixelRatio
      const w = el.clientWidth
      const h = el.clientHeight
      if (el.width !== Math.round(w * dpr)) {
        el.width = Math.round(w * dpr)
        el.height = Math.round(h * dpr)
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, w, h)
      const style = getComputedStyle(el)
      const color = (name: string) => style.getPropertyValue(name)
      const start = audio.currentTime - SPAN / 2
      const x = (t: number) => ((t - start) / SPAN) * w
      if (zoom) {
        ctx.fillStyle = color("--wave")
        for (let px = 0; px < w; px += 2) {
          const a = Math.floor((start + (px / w) * SPAN) * zoom.rate)
          const b = Math.floor((start + ((px + 2) / w) * SPAN) * zoom.rate)
          let v = 0
          for (let i = Math.max(0, a); i <= b && i < zoom.peaks.length; i++) v = Math.max(v, zoom.peaks[i])
          const bar = Math.min(1, v) * (h - 14)
          ctx.fillRect(px, (h - bar) / 2, 1.5, bar)
        }
      }
      const { bpm, first } = grid.current
      if (bpm) {
        const beat = 60 / bpm
        ctx.font = '600 10px "Inter Variable", sans-serif'
        for (let n = Math.ceil((start - first) / beat); first + n * beat <= start + SPAN; n++) {
          const t = first + n * beat
          if (t < 0) continue
          const down = ((n % 4) + 4) % 4 === 0
          ctx.fillStyle = color(down ? "--primary" : "--muted-foreground")
          ctx.fillRect(x(t), 0, down ? 2 : 1, h)
          if (down) ctx.fillText(String(Math.floor(n / 4) + 1), x(t) + 4, 10)
        }
      }
      ctx.fillStyle = color("--foreground")
      ctx.fillRect(w / 2, 0, 1, h)
    }
    draw()
    return () => cancelAnimationFrame(frame)
  }, [zoom])

  const save = async (bpm: number, first: number) => {
    keepGrid(track.id)
    // O primeiro compasso é sempre o primeiro que cabe dentro da música.
    const bar = bpm ? 240 / bpm : 1
    patch(await call("setAnalysis", track.id, { bpm: Math.round(bpm * 100) / 100, first: ((first % bar) + bar) % bar, key: track.key, manual: true }))
  }
  const apply = (bpm: number, first = track.first) => save(bpm, first).catch(() => {})
  const beat = track.bpm ? 60 / track.bpm : 0

  return (
    <div className="grid gap-1.5">
      <canvas ref={canvas} aria-label={tr("grid.label")} className="block h-16 w-full rounded-md bg-background" />
      <div className="flex items-center justify-center gap-1.5 text-muted-foreground">
        BPM
        <Input
          key={track.bpm} aria-label="BPM" defaultValue={track.bpm || ""} className="h-7 w-20 text-center tabular-nums"
          onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur() }}
          onBlur={(e) => {
            const value = Number(e.target.value.replace(",", "."))
            if (value >= 30 && value <= 300) void apply(value)
            else e.target.value = String(track.bpm || "")
          }}
        />
        <Button variant="outline" size="xs" disabled={!track.bpm} onClick={() => apply(track.bpm / 2)}>÷2</Button>
        <Button variant="outline" size="xs" disabled={!track.bpm} onClick={() => apply(track.bpm * 2)}>×2</Button>
        <span className="ml-3">{tr("grid.name")}</span>
        <Button variant="outline" size="icon-xs" title={tr("grid.backHint")} aria-label={tr("grid.back")} disabled={!track.bpm} onClick={() => apply(track.bpm, track.first - 0.01)}><ChevronLeftIcon /></Button>
        <Button variant="outline" size="icon-xs" title={tr("grid.forwardHint")} aria-label={tr("grid.forward")} disabled={!track.bpm} onClick={() => apply(track.bpm, track.first + 0.01)}><ChevronRightIcon /></Button>
        <Button variant="outline" size="xs" title={tr("grid.downbeatHint")} disabled={!beat} onClick={() => apply(track.bpm, audio.currentTime)}>{tr("grid.downbeat")}</Button>
        <Button variant="ghost" size="xs" className="ml-3" title={tr("grid.againHint")} disabled={busy} onClick={() => analyzeTracks([track.id], true)}>{tr(busy ? "grid.analyzing" : "grid.again")}</Button>
      </div>
    </div>
  )
}
