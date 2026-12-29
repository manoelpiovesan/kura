import { cn } from "cn"

import { t } from "@/lib/i18n"

const LEVELS = [1, 2, 3, 4, 5]

/** Barras só para leitura, usadas no filtro. */
export function EnergyBars({ level }: { level: number }) {
  return (
    <span className="energy h-3 gap-px" data-level={level} aria-hidden>
      {LEVELS.map((n) => (
        <span key={n} className="flex h-full w-[3px] items-end" data-on={n <= level || undefined}>
          <i style={{ height: 3 + n * 1.8 }} />
        </span>
      ))}
    </span>
  )
}

/** Clicar no nível atual remove a nota. */
export function EnergyControl({ level, onChange, focusable = false, className }: {
  level: number; onChange: (level: number) => void; focusable?: boolean; className?: string
}) {
  return (
    <div className={cn("energy interactive h-6", className)} data-level={level} role="group" aria-label={level ? t("energy.value", { level }) : t("energy.unset")}>
      {LEVELS.map((n) => (
        <button
          key={n} type="button" tabIndex={focusable ? 0 : -1} title={t("common.energyLevel", { level: n })} aria-label={t("common.energyLevel", { level: n })} aria-pressed={n === level}
          className="flex h-full w-[11px] items-end rounded-sm px-[1.5px] pb-[3px] outline-none focus-visible:ring-2 focus-visible:ring-ring"
          data-on={n <= level || undefined}
          onClick={(e) => {
            e.stopPropagation()
            onChange(n === level ? 0 : n)
          }}
        >
          <i style={{ height: 5 + n * 2.6 }} />
        </button>
      ))}
    </div>
  )
}
