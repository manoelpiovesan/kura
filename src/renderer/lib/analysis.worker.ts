import Essentia from "essentia.js/dist/essentia.js-core.es.js"
import { EssentiaWASM } from "essentia.js/dist/essentia-wasm.es.js"

import { ANALYSIS_RATE, analyze } from "./analysis"
import { detectKey } from "./key"
import { rekordboxWaves } from "./rekordbox-wave"

const essentia = new Essentia(EssentiaWASM)

export type Job = { samples: Float32Array; grid: boolean; /** Pede também as waveforms dos CDJs. */ lead?: number }

self.onmessage = ({ data: { samples, grid, lead } }: MessageEvent<Job>) => {
  self.postMessage({
    grid: grid ? { ...analyze(samples), key: detectKey(essentia, samples, ANALYSIS_RATE) } : null,
    waves: lead === undefined ? null : rekordboxWaves(samples, lead),
  })
}
