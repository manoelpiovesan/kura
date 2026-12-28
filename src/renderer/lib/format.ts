export const time = (seconds: number) => {
  const s = Math.max(0, Math.floor(seconds || 0))
  const h = Math.floor(s / 3600)
  const m = Math.floor(s / 60) % 60
  const ss = String(s % 60).padStart(2, "0")
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`
}

export const longTime = (seconds: number) =>
  seconds >= 3600 ? `${Math.floor(seconds / 3600)} h ${Math.floor(seconds / 60) % 60} min` : `${Math.round(seconds / 60)} min`

export const number = (n: number) => n.toLocaleString("pt-BR")
export const plural = (n: number, one: string, many: string) => `${number(n)} ${n === 1 ? one : many}`

export const bytes = (n: number) =>
  n >= 1e9 ? `${(n / 1e9).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} GB` : `${number(Math.ceil(n / 1e6))} MB`

/** Para buscar sem diferenciar acentos nem maiúsculas. */
export const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()

export const { compare } = new Intl.Collator("pt-BR", { numeric: true, sensitivity: "base" })

export const parentOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")))
