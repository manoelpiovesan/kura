import { ANALYSIS_RATE } from "./analysis"

/** Decodifica qualquer formato que o app toca em um canal só, na taxa usada pela análise. */
export async function decodeMono(id: number): Promise<Float32Array> {
  const response = await fetch(`/audio/${id}`)
  if (!response.ok) throw new Error("Arquivo indisponível")
  const buffer = await new OfflineAudioContext(1, 1, ANALYSIS_RATE).decodeAudioData(await response.arrayBuffer())
  const mono = buffer.getChannelData(0).slice()
  for (let c = 1; c < buffer.numberOfChannels; c++) {
    const data = buffer.getChannelData(c)
    for (let i = 0; i < mono.length; i++) mono[i] += data[i]
  }
  if (buffer.numberOfChannels > 1) for (let i = 0; i < mono.length; i++) mono[i] /= buffer.numberOfChannels
  return mono
}
