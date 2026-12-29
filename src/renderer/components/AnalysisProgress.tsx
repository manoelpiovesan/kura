import { XIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { cancelAnalysis, useAnalyzer } from "@/lib/analyzer"
import { number } from "@/lib/format"

/** Faixa fina no rodapé enquanto há músicas na fila de análise. */
export function AnalysisProgress() {
  const { queue, done } = useAnalyzer()
  if (!queue.length) return null
  const total = done + queue.length
  return <ProgressStrip text={`Analisando ${number(done + 1)} de ${number(total)}`} done={done} total={total} cancelLabel="Cancelar a análise" onCancel={cancelAnalysis} />
}

type StripProps = { text: string; done: number; total: number; cancelLabel: string; onCancel: () => void }

export function ProgressStrip({ text, done, total, cancelLabel, onCancel }: StripProps) {
  return (
    <div role="status" className="col-span-full flex h-7 shrink-0 items-center gap-3 border-t bg-sidebar px-3 text-[11.5px] text-muted-foreground tabular-nums">
      <span>{text}</span>
      <div role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} className="h-1 flex-1 overflow-hidden rounded-full bg-foreground/10">
        <div className="h-full rounded-full bg-primary transition-[width] duration-500" style={{ width: `${(done / total) * 100}%` }} />
      </div>
      <Button variant="ghost" size="icon-xs" title={cancelLabel} aria-label={cancelLabel} onClick={onCancel}><XIcon /></Button>
    </div>
  )
}
