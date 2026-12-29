import { PlusIcon } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { t } from "@/lib/i18n"
import { set, type Item } from "@/lib/store"

export function Tags({ track, focusable = false }: { track: Item; focusable?: boolean }) {
  return (
    <div className="flex min-w-0 items-center gap-1 overflow-hidden" title={track.tags.join(", ")}>
      {track.tags.map((tag) => <Badge key={tag} variant="secondary" className="font-normal">{tag}</Badge>)}
      <Button
        variant="ghost" size="icon-xs" tabIndex={focusable ? 0 : -1} title={t("tags.editKey")} aria-label={t("tags.edit")}
        className={focusable ? "text-muted-foreground" : "text-muted-foreground opacity-0 group-hover/row:opacity-100 group-aria-selected/row:opacity-100"}
        onClick={(e) => {
          e.stopPropagation()
          // Guarda a posição: a linha pode ser redesenhada enquanto o seletor está aberto.
          const rect = e.currentTarget.getBoundingClientRect()
          set({ picker: { kind: "tags", ids: [track.id], anchor: { getBoundingClientRect: () => rect } } })
        }}
      >
        <PlusIcon />
      </Button>
    </div>
  )
}
