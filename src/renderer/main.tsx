import { createRoot } from "react-dom/client"
import { toast } from "sonner"

import { App } from "./App"
import { call } from "./lib/api"
import { setVolume } from "./lib/player"
import { loadMeta, loadSnapshot, set } from "./lib/store"
import "./style.css"

window.api.on("library", loadSnapshot)
window.api.on("meta", loadMeta)
window.api.on("error", (text) => toast.error(text))

createRoot(document.getElementById("root")!).render(<App />)

const { volume, sort, keyNotation, ...snapshot } = await call("init")
setVolume(volume)
set({ sort, keyNotation })
loadSnapshot(snapshot)
