// 修复拼接（设备前输入域）：以干净输入母带为基底，只替换受损撞击窗口内的采样，
// 窗口外逐点保持不变；窗口边缘按帧对齐并做等功率交叉淡化，避免拼接爆点。
// 修复结果不再经过削顶设备——它本身就是要恢复的设备前信号。

import { FILM_DURATION, FILM_FPS } from '../../../shared/timeline'
import type { Candidate, RepairReport } from './calibrate'

export interface RepairWindow {
  /** 撞击在短片中的原始时码（秒） */
  impactTime: number
  onsetSample: number
  windowSamples: number
  startSample: number
  endSample: number
  startFrame: number
  endFrame: number
  crossfadeSamples: number
}

export function buildWindow(impactTime: number, report: RepairReport, rate: number): RepairWindow {
  const onset = Math.round(impactTime * rate) + report.onsetSample
  const frameSamples = Math.round(rate / FILM_FPS)
  // 起点吸附到帧网格且不晚于撞击起点；窗口长度固定为候选波形长度，避免越界读到空洞
  const startSample = Math.max(0, Math.floor(onset / frameSamples) * frameSamples)
  const endSample = Math.min(rate * FILM_DURATION, startSample + report.windowSamples)
  const crossfadeSamples = Math.round(rate * 0.004)
  return {
    impactTime,
    onsetSample: onset,
    windowSamples: report.windowSamples,
    startSample,
    endSample,
    startFrame: Math.round((startSample / rate) * FILM_FPS),
    endFrame: Math.round((endSample / rate) * FILM_FPS),
    crossfadeSamples,
  }
}

function crossfadeInto(target: Float32Array, replacement: Float32Array, window: RepairWindow) {
  const { startSample, endSample, crossfadeSamples } = window
  for (let index = startSample; index < endSample; index++) {
    const local = index - startSample
    const replacementValue = replacement[local] ?? 0
    let weight = 1
    if (local < crossfadeSamples) weight = 0.5 - 0.5 * Math.cos((Math.PI * local) / crossfadeSamples)
    else if (index > endSample - crossfadeSamples) {
      const tail = endSample - index
      weight = 0.5 - 0.5 * Math.cos((Math.PI * tail) / crossfadeSamples)
    }
    target[index] = target[index] * (1 - weight) + replacementValue * weight
  }
}

/**
 * 修复后的整片母带（设备前输入域）。
 * 基底是干净输入母带，仅把受损窗口替换为候选的输入波形；窗口外与基底逐点一致。
 */
export function repairMaster(cleanMaster: Float32Array, candidate: Candidate, window: RepairWindow) {
  const repaired = cleanMaster.slice()
  const replacement = candidate.inputWave
  crossfadeInto(repaired, replacement, window)
  return repaired
}
