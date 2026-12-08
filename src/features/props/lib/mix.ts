import { FILM_DURATION, type MasterPatch, type Sound, type Tool } from '../../../shared/timeline'
import { soundLengths } from '../model/catalog'
import { mixRate, synthesize } from './synthesize'

export const toolOrder = ['step', 'cloth', 'drop'] as const

export function soundBounds(sound: Sound) {
  return {
    start: Math.max(sound.time, sound.from ?? 0),
    end: Math.min(sound.time + soundLengths[sound.tool], sound.end ?? FILM_DURATION),
  }
}

export function makeMix(sounds: readonly Sound[], patch?: MasterPatch) {
  const length = Math.round(FILM_DURATION * mixRate)
  const tracks: Record<Tool, Float32Array> = {
    step: new Float32Array(length),
    cloth: new Float32Array(length),
    drop: new Float32Array(length),
  }
  for (const sound of sounds) {
    const offset = Math.round(sound.time * mixRate)
    const { start, end } = soundBounds(sound)
    const first = Math.round(start * mixRate)
    const last = Math.round(end * mixRate)
    const audio = synthesize(sound)
    const track = tracks[sound.tool]
    const fromTrimmedEdge = sound.from === undefined ? -Infinity : first
    const toTrimmedEdge = sound.end === undefined ? Infinity : last
    for (let index = first; index < last && index < length; index++) {
      const edges = Math.min(1, (index - fromTrimmedEdge) / 90, (toTrimmedEdge - index) / 90)
      track[index] += (audio[index - offset] ?? 0) * edges
    }
  }
  const master = new Float32Array(length)
  for (let index = 0; index < length; index++) {
    master[index] = Math.tanh(tracks.step[index] + tracks.cloth[index] + tracks.drop[index])
  }
  // 修复补丁：只覆盖受损窗口，主输出与落物轨同时替换，保证回放、导出与波形一致
  if (patch) {
    for (let index = patch.startSample; index < patch.endSample && index < length; index++) {
      const value = patch.samples[index - patch.startSample] ?? 0
      master[index] = value
      tracks.drop[index] = value
    }
  }
  return { master, tracks }
}

export function toAudioBuffer(context: BaseAudioContext, samples: Float32Array) {
  const buffer = context.createBuffer(1, samples.length, mixRate)
  buffer.getChannelData(0).set(samples)
  return buffer
}
