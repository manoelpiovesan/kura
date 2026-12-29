import { useEffect, useState } from "react"

import { Button } from "@/components/ui/button"
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Popover, PopoverContent } from "@/components/ui/popover"
import { compare, fold } from "@/lib/format"
import { t as tr } from "@/lib/i18n"
import { moveToNewFolder, moveTracks, selectTags, set, toggleTag, useStore, type Picker, type Sheet } from "@/lib/store"

const matches = (value: string, search: string) => (fold(value).includes(fold(search.trim())) ? 1 : 0)

function TagPicker({ ids }: Picker) {
  const tags = useStore(selectTags)
  const tracks = useStore((s) => s.tracks)
  const [text, setText] = useState("")
  const name = text.trim()
  const choose = (tag: string) => {
    setText("")
    void toggleTag(ids, tag)
  }
  return (
    <Command filter={matches} loop>
      <CommandInput autoFocus value={text} onValueChange={setText} placeholder={ids.length > 1 ? tr("picker.tagsMany", { n: ids.length }) : tr("picker.addTag")} />
      <CommandList label={tr("picker.suggestions")}>
        {!tags.length && !name && <p className="px-3 py-2.5 text-muted-foreground">{tr("picker.firstTag")}</p>}
        <CommandGroup>
          {tags.map((tag) => (
            <CommandItem key={tag} value={tag} data-checked={ids.every((id) => tracks.get(id)?.tags.includes(tag))} onSelect={() => choose(tag)}>
              <span className="truncate">{tag}</span>
            </CommandItem>
          ))}
          {name && !tags.some((t) => fold(t) === fold(name)) && <CommandItem value={`criar ${name}`} onSelect={() => choose(name)}>{tr("picker.createTag", { name })}</CommandItem>}
        </CommandGroup>
      </CommandList>
    </Command>
  )
}

function FolderPicker({ ids }: Picker) {
  const folders = useStore((s) => s.folders)
  const [text, setText] = useState("")
  const name = text.trim()
  const close = () => set({ picker: null })
  return (
    <Command filter={matches} loop>
      <CommandInput autoFocus value={text} onValueChange={setText} placeholder={ids.length > 1 ? tr("picker.moveMany", { n: ids.length }) : tr("picker.move")} />
      <CommandList label={tr("picker.suggestions")}>
        <CommandGroup>
          <CommandItem value={tr("picker.root")} onSelect={() => { close(); void moveTracks(ids, "") }}>{tr("picker.root")}</CommandItem>
          {folders.filter(Boolean).sort(compare).map((f) => (
            <CommandItem key={f} value={f} onSelect={() => { close(); void moveTracks(ids, f) }}><span className="truncate">{f.replaceAll("/", " › ")}</span></CommandItem>
          ))}
          {name && !folders.some((f) => fold(f) === fold(name)) && (
            <CommandItem value={`criar pasta ${name}`} onSelect={() => { close(); void moveToNewFolder(ids, name) }}>{tr("picker.createFolder", { name })}</CommandItem>
          )}
        </CommandGroup>
      </CommandList>
    </Command>
  )
}

export function PickerPopover() {
  const picker = useStore((s) => s.picker)
  return (
    <Popover open={picker !== null} onOpenChange={(open) => { if (!open) set({ picker: null }) }}>
      {picker && (
        <PopoverContent anchor={picker.anchor} align="start" className="w-64 p-0" finalFocus={() => document.getElementById("list")}>
          {picker.kind === "tags" ? <TagPicker {...picker} /> : <FolderPicker {...picker} />}
        </PopoverContent>
      )}
    </Popover>
  )
}

function SheetForm({ sheet }: { sheet: Sheet }) {
  const [value, setValue] = useState(sheet.value ?? "")
  const [error, setError] = useState("")
  const close = () => set({ sheet: null })
  return (
    <form
      className="grid gap-3"
      onSubmit={async (e) => {
        e.preventDefault()
        try {
          await sheet.submit(value)
          close()
        } catch (err) {
          setError((err as Error).message)
        }
      }}
    >
      <DialogHeader>
        <DialogTitle>{sheet.title}</DialogTitle>
        {sheet.text && <DialogDescription>{sheet.text}</DialogDescription>}
      </DialogHeader>
      {sheet.value !== undefined && (
        <Input
          autoFocus onFocus={(e) => e.target.select()} value={value} placeholder={sheet.placeholder} aria-label={sheet.title}
          aria-invalid={Boolean(error)} spellCheck={false} autoComplete="off" onChange={(e) => { setValue(e.target.value); setError("") }}
        />
      )}
      {error && <p role="alert" className="text-destructive">{error}</p>}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={close}>{tr("common.cancel")}</Button>
        <Button type="submit">{sheet.action}</Button>
      </DialogFooter>
    </form>
  )
}

export function SheetDialog() {
  const sheet = useStore((s) => s.sheet)
  // Mantém o conteúdo durante a animação de saída.
  const [shown, setShown] = useState(sheet)
  useEffect(() => { if (sheet) setShown(sheet) }, [sheet])
  const content = sheet ?? shown
  return (
    <Dialog open={sheet !== null} onOpenChange={(open) => { if (!open) set({ sheet: null }) }}>
      {content && (
        <DialogContent showCloseButton={false}>
          <SheetForm sheet={content} />
        </DialogContent>
      )}
    </Dialog>
  )
}
