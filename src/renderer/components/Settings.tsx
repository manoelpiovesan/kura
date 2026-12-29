import { useState } from "react"
import { cn } from "cn"

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { cancelAnalysis } from "@/lib/analyzer"
import { call } from "@/lib/api"
import { useDownload } from "@/lib/downloader"
import { useExport } from "@/lib/exporter"
import { LANGUAGES, t, type Language } from "@/lib/i18n"
import { applyLanguage, chooseLanguage, chooseTheme, set, useStore } from "@/lib/store"

function Choices<T extends string>({ label, value, options, onChange }: {
  label: string; value: T; options: [T, string][]; onChange: (value: T) => void
}) {
  return (
    <div role="radiogroup" aria-label={label} className="grid auto-cols-fr grid-flow-col rounded-lg bg-muted p-0.5 text-xs">
      {options.map(([option, name]) => (
        <button
          key={option} type="button" role="radio" aria-checked={value === option} onClick={() => onChange(option)}
          className={cn("h-7 rounded-md text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring", value === option && "bg-background text-foreground shadow-sm dark:bg-accent")}
        >
          {name}
        </button>
      ))}
    </div>
  )
}

const languages = () => Object.entries(LANGUAGES).map(([id, { name }]) => [id, name] as [Language, string])

function Preferences({ confirm }: { confirm: () => void }) {
  const language = useStore((s) => s.language)
  const theme = useStore((s) => s.theme)
  const version = useStore((s) => s.version)
  return (
    <>
      <DialogHeader>
        <DialogTitle>{t("settings.title")}</DialogTitle>
      </DialogHeader>
      <div className="grid gap-1.5">
        <span className="text-xs text-muted-foreground">{t("settings.language")}</span>
        <Choices
          label={t("settings.language")} value={language} options={languages()}
          onChange={(next) => {
            // Mensagens guardadas continuariam no idioma anterior.
            useDownload.setState({ failed: new Map() })
            chooseLanguage(next)
          }}
        />
      </div>
      <div className="grid gap-1.5">
        <span className="text-xs text-muted-foreground">{t("settings.theme")}</span>
        <Choices label={t("settings.theme")} value={theme} options={[["light", t("settings.light")], ["dark", t("settings.dark")]]} onChange={chooseTheme} />
      </div>
      <div className="grid justify-items-start gap-1.5">
        <span className="text-xs text-muted-foreground">{t("settings.data")}</span>
        <p className="text-xs text-muted-foreground">{t("settings.dataHint")}</p>
        <Button type="button" variant="destructive" size="sm" onClick={confirm}>{t("settings.delete")}</Button>
      </div>
      <DialogFooter className="items-center sm:justify-between">
        {version && <span className="text-[11px] tabular-nums text-muted-foreground/60 select-text">Kura {version}</span>}
        <Button type="button" variant="outline" onClick={() => set({ settings: false })}>{t("common.close")}</Button>
      </DialogFooter>
    </>
  )
}

function Confirm({ back }: { back: () => void }) {
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)

  const remove = async () => {
    setError("")
    // O processo principal também recusa; aqui evita parar a análise à toa.
    if (useExport.getState().running) return setError(t("error.resetExport"))
    if (useDownload.getState().queue.length) return setError(t("error.resetDownload"))
    setBusy(true)
    cancelAnalysis()
    try {
      await call("resetData")
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t("settings.confirmTitle")}</DialogTitle>
        <DialogDescription>{t("settings.confirmWhat")}</DialogDescription>
      </DialogHeader>
      <p className="text-sm">{t("settings.confirmKeep")}</p>
      <p className="text-sm font-medium text-destructive">{t("settings.confirmFinal")}</p>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      <DialogFooter>
        <Button type="button" variant="outline" autoFocus onClick={back}>{t("common.cancel")}</Button>
        <Button type="button" variant="destructive" disabled={busy} onClick={() => void remove()}>{t("settings.confirmAction")}</Button>
      </DialogFooter>
    </>
  )
}

function Panel() {
  const [confirming, setConfirming] = useState(false)
  return confirming ? <Confirm back={() => setConfirming(false)} /> : <Preferences confirm={() => setConfirming(true)} />
}

export function Settings() {
  const open = useStore((s) => s.settings)
  useStore((s) => s.language) // redesenha ao trocar de idioma
  return (
    <Dialog open={open} onOpenChange={(open) => set({ settings: open })}>
      <DialogContent showCloseButton={false} className="sm:max-w-md">
        <Panel />
      </DialogContent>
    </Dialog>
  )
}

/** Primeira abertura: pergunta o idioma. Não fecha sem uma escolha. */
export function Welcome() {
  const open = useStore((s) => s.askLanguage)
  const language = useStore((s) => s.language)
  return (
    <Dialog open={open}>
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{t("welcome.title")}</DialogTitle>
          <DialogDescription>{t("welcome.text")}</DialogDescription>
        </DialogHeader>
        <Choices label={t("settings.language")} value={language} options={languages()} onChange={applyLanguage} />
        <DialogFooter>
          <Button type="button" onClick={() => { chooseLanguage(language); set({ askLanguage: false }) }}>{t("welcome.continue")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
