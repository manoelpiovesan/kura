import { analyze } from "./analysis"

self.onmessage = (e: MessageEvent<Float32Array>) => self.postMessage(analyze(e.data))
