import { useState } from "react"
import { SparklesIcon } from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { call } from "@/lib/api"
import { cleanName } from "@/lib/clean"
import { set, useStore, type Item } from "@/lib/store"

const close = () => set({ editing: null })

function Form({ track }: { track: Item }) {
  const original = useStore((s) => s.meta.get(track.id))
  const [title, setTitle] = useState(track.title)
  const [artist, setArtist] = useState(track.artist)
  const [name, setName] = useState(track.file.slice(0, -(track.ext.length + 1)))
  const [error, setError] = useState("")
  const dirty = [title, artist, name].some((v) => cleanName(v) !== v)

  const save = async () => {
    // Igual ao que já vem do arquivo: não guarda nada, para continuar acompanhando o original.
    const same = (value: string, source: string) => (value.trim() === source ? "" : value)
    try {
      await call("editTrack", track.id, {
        title: same(title, original?.title || name.trim()),
        artist: same(artist, original?.artist ?? ""),
        name,
      })
      close()
      toast.success("Música atualizada")
    } catch (err) {
      setError((err as Error).message)
    }
  }

  return (
    <form className="grid min-w-0 gap-3" onSubmit={(e) => { e.preventDefault(); void save() }}>
      <DialogHeader>
        <DialogTitle>Editar música</DialogTitle>
        <DialogDescription>Título e artista ficam só no Kura. O nome do arquivo muda também no computador. O áudio não é alterado.</DialogDescription>
      </DialogHeader>
      <label className="grid gap-1 text-xs text-muted-foreground">Título<Input autoFocus className="text-foreground" value={title} onChange={(e) => setTitle(e.target.value)} /></label>
      <label className="grid gap-1 text-xs text-muted-foreground">Artista<Input className="text-foreground" value={artist} onChange={(e) => setArtist(e.target.value)} /></label>
      <label className="grid gap-1 text-xs text-muted-foreground">
        Nome do arquivo (.{track.ext})
        <Input className="text-foreground" spellCheck={false} value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      <DialogFooter>
        {dirty && (
          <Button type="button" variant="ghost" className="sm:mr-auto" onClick={() => { setTitle(cleanName(title)); setArtist(cleanName(artist)); setName(cleanName(name)) }}>
            <SparklesIcon />Tirar “free download”
          </Button>
        )}
        <Button type="button" variant="outline" onClick={close}>Cancelar</Button>
        <Button type="submit" disabled={!name.trim()}>Salvar</Button>
      </DialogFooter>
    </form>
  )
}

export function EditTrack() {
  const id = useStore((s) => s.editing)
  const track = useStore((s) => (s.editing === null ? undefined : s.tracks.get(s.editing)))
  return (
    <Dialog open={id !== null} onOpenChange={(open) => { if (!open) close() }}>
      {track && (
        <DialogContent showCloseButton={false} className="sm:max-w-lg">
          <Form key={track.id} track={track} />
        </DialogContent>
      )}
    </Dialog>
  )
}
