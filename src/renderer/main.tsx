import { createRoot } from "react-dom/client"
import { toast } from "sonner"

import { App } from "./App"
import { Settings, Welcome } from "./components/Settings"
import { call } from "./lib/api"
import { useDownload } from "./lib/downloader"
import { setVolume } from "./lib/player"
import { applyLanguage, loadMeta, loadSnapshot, set, useStore } from "./lib/store"
import "./style.css"

window.api.on("library", loadSnapshot)
window.api.on("meta", loadMeta)
window.api.on("error", (text) => toast.error(text))

/** Trocar de idioma redesenha o app inteiro; as configurações ficam fora, para o modal não piscar. */
function Root() {
  const language = useStore((s) => s.language)
  return (
    <>
      <App key={language} />
      <Settings />
      <Welcome />
    </>
  )
}

const { volume, sort, keyNotation, hiddenColumns, downloaded, language, askLanguage, version, theme, ...snapshot } = await call("init")
applyLanguage(language)
setVolume(volume)
useDownload.setState({ done: new Set(downloaded) })
set({ sort, keyNotation, hidden: hiddenColumns, theme, askLanguage, version })
loadSnapshot(snapshot)
createRoot(document.getElementById("root")!).render(<Root />)
