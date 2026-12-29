import { useEffect, useRef, useState } from "react"
import { MusicIcon, PauseIcon, PlayIcon, SkipBackIcon, SkipForwardIcon, Volume2Icon, VolumeXIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Slider } from "@/components/ui/slider"
import { decimal, time } from "@/lib/format"
import { t } from "@/lib/i18n"
import { audio, setVolume, showCurrent, skip, togglePlay, usePlayer } from "@/lib/player"
import { folderName, setEnergy, useStore } from "@/lib/store"
import { keyLabel } from "@/lib/camelot"
import { BeatGrid } from "./BeatGrid"
import { Waveform } from "@/lib/waveform"
import { EnergyControl } from "./Energy"
import { Tags } from "./Tags"

function Cover({ id }: { id: number }) {
  const [ok, setOk] = useState(false)
  return (
    <>
      {!ok && <MusicIcon className="size-4" />}
      <img src={`/cover/${id}`} alt="" hidden={!ok} className="size-full object-cover" onLoad={() => setOk(true)} />
    </>
  )
}

/** A posição muda dezenas de vezes por segundo, então é desenhada direto no canvas, fora do React. */
function Seekbar({ duration }: { duration: number }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const elapsed = useRef<HTMLSpanElement>(null)
  const total = useRef<HTMLSpanElement>(null)
  const wave = useRef<Waveform>(null)
  const id = usePlayer((s) => s.id)
  const peaks = usePlayer((s) => s.peaks)

  useEffect(() => {
    const el = canvas.current!
    const w = new Waveform(el, (p: number) => { if (audio.duration) audio.currentTime = p * audio.duration })
    w.format = time
    wave.current = w

    let frame = 0
    const tick = () => {
      frame = 0
      if (!w.dragging) w.setProgress(audio.duration ? audio.currentTime / audio.duration : 0)
      if (!audio.paused && !document.hidden) wake()
    }
    const wake = () => { frame ||= requestAnimationFrame(tick) }
    const clock = () => {
      if (Number.isFinite(audio.duration)) w.duration = audio.duration
      elapsed.current!.textContent = time(audio.currentTime)
      total.current!.textContent = time(w.duration)
      el.setAttribute("aria-valuemax", String(Math.floor(w.duration || 0)))
      el.setAttribute("aria-valuenow", String(Math.floor(audio.currentTime)))
      el.setAttribute("aria-valuetext", time(audio.currentTime))
      wake()
    }
    const events = ["play", "seeked", "timeupdate", "durationchange", "emptied"]
    for (const e of events) audio.addEventListener(e, clock)
    document.addEventListener("visibilitychange", wake)
    return () => {
      for (const e of events) audio.removeEventListener(e, clock)
      document.removeEventListener("visibilitychange", wake)
      cancelAnimationFrame(frame)
    }
  }, [])

  useEffect(() => {
    wave.current!.duration = duration
    total.current!.textContent = time(duration)
  }, [id, duration])
  useEffect(() => wave.current!.setPeaks(peaks, id !== null), [id, peaks])

  return (
    <div className="grid grid-cols-[46px_minmax(0,1fr)_46px] items-center gap-2 text-[11.5px] text-muted-foreground tabular-nums">
      <span ref={elapsed}>0:00</span>
      <canvas ref={canvas} id="waveform" tabIndex={0} role="slider" aria-label={t("player.position")} aria-valuemin={0} className="block h-[72px] w-full rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring" />
      <span ref={total} className="text-right">0:00</span>
    </div>
  )
}

export function Player() {
  const { id, playing, volume } = usePlayer()
  const notation = useStore((s) => s.keyNotation)
  const [showGrid, setShowGrid] = useState(false)
  const track = useStore((s) => (id === null ? undefined : s.tracks.get(id)))
  const VolumeIcon = volume ? Volume2Icon : VolumeXIcon
  const where = track && [track.artist, folderName(track.folder)].filter(Boolean).join(" · ")

  return (
    <section aria-label={t("player.label")} className="col-span-2 grid gap-2 border-t bg-sidebar px-[18px] pt-[11px] pb-3">
      <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-5">
        <div className="flex min-w-0 items-center gap-3">
          <div className="grid size-[42px] shrink-0 place-items-center overflow-hidden rounded-lg bg-muted text-muted-foreground">
            {track ? <Cover key={track.id} id={track.id} /> : <MusicIcon className="size-4" />}
          </div>
          <div className="min-w-0">
            <div className="truncate font-semibold" data-testid="now">{track?.title ?? t("player.nothing")}</div>
            {track
              ? <button type="button" title={t("player.show")} onClick={showCurrent} className="block max-w-full truncate text-xs text-muted-foreground hover:underline">{where}</button>
              : <div className="truncate text-xs text-muted-foreground">{t("player.hint")}</div>}
          </div>
        </div>
        <div className="flex items-center gap-2.5">
          <Button variant="ghost" size="icon" aria-label={t("player.previous")} title={t("player.previous")} onClick={() => skip(-1)}><SkipBackIcon className="fill-current" /></Button>
          <Button size="icon" className="size-10 rounded-full" aria-label={t(playing ? "common.pause" : "common.play")} title={t("player.toggle")} onClick={togglePlay}>
            {playing ? <PauseIcon className="size-[18px] fill-current" /> : <PlayIcon className="size-[18px] translate-x-px fill-current" />}
          </Button>
          <Button variant="ghost" size="icon" aria-label={t("player.next")} title={t("player.next")} onClick={() => skip(1)}><SkipForwardIcon className="fill-current" /></Button>
        </div>
        <div className="flex min-w-0 items-center justify-end gap-4">
          {track && (
            <Button variant={showGrid ? "secondary" : "ghost"} size="sm" aria-pressed={showGrid} title={t("player.checkGrid")} className="shrink-0 tabular-nums" onClick={() => setShowGrid(!showGrid)}>
              {track.bpm ? `${decimal(track.bpm)} BPM` : t("grid.name")}{track.key && ` · ${keyLabel(track.key, notation)}`}
            </Button>
          )}
          {track && <Tags track={track} focusable />}
          {track && <EnergyControl level={track.energy} onChange={(v) => void setEnergy([track.id], v)} focusable />}
          <div className="flex shrink-0 items-center gap-2 text-muted-foreground">
            <VolumeIcon className="size-4" />
            <div className="w-20">
              <Slider
                aria-label={t("player.volume")} min={0} max={1} step={0.01} value={[volume]}
                onValueChange={(v) => setVolume(Array.isArray(v) ? v[0] : v)} onValueCommitted={(v) => setVolume(Array.isArray(v) ? v[0] : v, true)}
              />
            </div>
          </div>
        </div>
      </div>
      {showGrid && track && <BeatGrid key={track.id} track={track} />}
      <Seekbar duration={track?.duration ?? 0} />
    </section>
  )
}
