import Essentia from "essentia.js/dist/essentia.js-core.es.js"
import { EssentiaWASM } from "essentia.js/dist/essentia-wasm.es.js"

import { ANALYSIS_RATE, analyze } from "./analysis"
import { detectKey } from "./key"

const essentia = new Essentia(EssentiaWASM)

self.onmessage = (e: MessageEvent<Float32Array>) => {
  self.postMessage({ ...analyze(e.data), key: detectKey(essentia, e.data, ANALYSIS_RATE) })
}
