export const FILM_DURATION = 12
export const FILM_FPS = 24

export type Span = { start: number; end: number }
export type Tool = 'step' | 'cloth' | 'drop'
export type Surface = 'stone' | 'wood' | 'metal'
export type Sound = {
  id: number
  tool: Tool
  time: number
  power: number
  surface: Surface
  from?: number
  end?: number
}
export type Cue = { label: string; tool: Tool; time: number }
export type MasterPatch = {
  startSample: number
  endSample: number
  samples: Float32Array
}
export type Take = { number: number; sounds: Sound[]; masterPatch?: MasterPatch }

export const toolLabels: Record<Tool, string> = {
  step: '脚步',
  cloth: '衣料',
  drop: '落物',
}

export function frameTime(seconds: number) {
  const frames = Math.max(0, Math.round(seconds * FILM_FPS))
  const wholeSeconds = Math.floor(frames / FILM_FPS)
  return [0, wholeSeconds, frames % FILM_FPS].map((value) => String(value).padStart(2, '0')).join(':')
}
