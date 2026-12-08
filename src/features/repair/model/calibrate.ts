// 标定与候选生成：
// 1) 用两份未削顶片头样片的低电平段拟合设备线性增益；
// 2) 用受损短片的贴顶平段反推削顶电平，得到压缩曲线；
// 3) 用接触衰减尾段（相邻低电平、完全在线性区）的 RMS 能量比反演纸包撞击输入峰值；
// 4) 生成形状同族、峰值持续帧数不同的候选，按证据规则确认或标为未确认。

import { FILM_FPS } from '../../../shared/timeline'
import {
  detectPlateaus,
  estimateClipLevel,
  fitLowLevelGain,
  transferAt,
  type DeviceCurve,
  type Plateau,
} from './device'
import { dropDuration, type ReferenceTake, type RepairFixture } from './fixture'
import { amplitudeEnvelope, baseParcel, peakSustainFrames, synthesizeParcel, type ParcelParams } from './parcel'

export interface LocatorWindow {
  startSample: number
  endSample: number
  startFrame: number
  endFrame: number
}

export interface Calibration {
  curve: DeviceCurve
  /** 两份样片各自的增益拟合残差（低电平线性区可信度） */
  gainRmse: number
  gainByTake: { id: string; gain: number; rmse: number; pairs: number }[]
  locators: { id: string; label: string; gapFrames: number; windows: [LocatorWindow, LocatorWindow] }[]
  /** 留一法正常撞击上的预测残差，仅作可信度旁证，不参与拟合 */
  holdoutRmse: number
  /** 样片实际验证过的最大线性输出，即“已知响应范围”上沿 */
  validatedOutput: number
  noiseFloor: number
}

export interface Candidate {
  id: string
  label: string
  params: ParcelParams
  /** 输入域波形（设备前） */
  inputWave: Float32Array
  /** 经压缩曲线预测的录音域波形 */
  predictedWave: Float32Array
  amplitude: number
  envelopeRmse: number
  /** 相对受损峰值归一化的包络残差，用于确认判定 */
  normalizedRmse: number
  /** 与留一法正常撞击的归一化包络相关度（形状相近度） */
  holdoutSimilarity: number
  sustainFrames: number
  plateauFrames: number
  /** 过载量 dB：真实峰值相对削顶电平高出多少 */
  overloadDb: number
  inputPeak: number
  confirmed: boolean
  reasons: string[]
  reboundOrdered: boolean
}

export interface RepairReport {
  calibration: Calibration
  onsetSample: number
  windowSamples: number
  windowFrames: number
  damagedPeak: number
  observedPlateauFrames: number
  plateaus: Plateau[]
  candidates: Candidate[]
  defaultCandidateId: string
}

const MAX_OVERLOAD_DB = 6.5
const PLATEAU_FRAME_TOLERANCE = 0.25
/** 归一化包络残差确认阈值（相对受损峰值），由留一撞击与线性区残差共同定标。 */
const NRMSE_CONFIRM = 0.1

export function samplesToFrames(samples: number, rate: number) {
  return samples / (rate / FILM_FPS)
}

function envelope(samples: Float32Array, rate: number) {
  return amplitudeEnvelope(samples, rate)
}

function rmse(left: Float32Array, right: Float32Array) {
  let sum = 0
  for (let index = 0; index < left.length; index++) sum += (left[index] - right[index]) ** 2
  return Math.sqrt(sum / left.length)
}

function rms(samples: Float32Array, from = 0, to = samples.length) {
  let sum = 0
  for (let index = from; index < to; index++) sum += samples[index] ** 2
  return Math.sqrt(sum / Math.max(1, to - from))
}

function locatorWindows(take: ReferenceTake): [LocatorWindow, LocatorWindow] {
  const pad = Math.round(take.rate * 0.012)
  return take.locatorSamples.map((at) => {
    const startSample = Math.max(0, at - pad)
    const endSample = Math.min(take.input.length, at + pad)
    return {
      startSample,
      endSample,
      startFrame: Math.floor(samplesToFrames(startSample, take.rate)),
      endFrame: Math.ceil(samplesToFrames(endSample, take.rate)),
    }
  }) as [LocatorWindow, LocatorWindow]
}

export function calibrateDevice(fixture: RepairFixture): Calibration {
  // 先从受损录音的最大值簇反推削顶电平，再据此识别贴顶平段
  const limit = estimateClipLevel(fixture.damaged.recorded)
  const curve: DeviceCurve = { gain: 1, limit }

  const gainByTake = fixture.references.map((take) => {
    const fitted = fitLowLevelGain(take.input, take.recorded, curve)
    return { id: take.id, gain: fitted.gain, rmse: fitted.rmse, pairs: fitted.pairs }
  })
  const totalPairs = gainByTake.reduce((sum, entry) => sum + entry.pairs, 0)
  curve.gain = gainByTake.reduce((sum, entry) => sum + entry.gain * entry.pairs, 0) / Math.max(1, totalPairs)
  const gainRmse = Math.sqrt(
    gainByTake.reduce((sum, entry) => sum + entry.rmse ** 2 * entry.pairs, 0) / Math.max(1, totalPairs),
  )

  const validatedOutput = Math.max(
    ...fixture.references.map((take) => Math.max(...take.recorded.map((value) => Math.abs(value)))),
  )
  const floor = rms(fixture.damaged.recorded, 0, Math.max(1, fixture.damaged.onsetSample - 4))

  const holdoutPredicted = fixture.holdout.input.map((value) => transferAt(value, curve))
  const holdoutRmse = rmse(holdoutPredicted, fixture.holdout.recorded)

  return {
    curve,
    gainRmse,
    gainByTake,
    locators: fixture.references.map((take, index) => ({
      id: take.id,
      label: take.label,
      gapFrames: take.locatorGapFrames,
      windows: locatorWindows(fixture.references[index]),
    })),
    holdoutRmse,
    validatedOutput,
    noiseFloor: floor,
  }
}

/**
 * 反演输入峰值幅度 A。
 * 接触衰减尾段完全落在压缩曲线的线性区内（已离开贴顶平段、又高于噪声底）。
 * 在尾段用 RMS 能量比反演：对载波相位与包络时间常数都不敏感，是电平标定的稳健估计。
 * 平段给出硬下界 A ≥ L/g，两者取较大值。
 */
function fitAmplitude(shape: Float32Array, recorded: Float32Array, curve: DeviceCurve, rate: number) {
  let lastClip = 0
  for (let index = 0; index < recorded.length; index++) {
    if (Math.abs(recorded[index]) >= curve.limit * 0.985) lastClip = index
  }
  const floor = curve.limit * 0.06
  const ceiling = curve.limit * 0.85
  let shapeEnergy = 0
  let recordedEnergy = 0
  let used = 0
  for (let index = lastClip + 1; index < shape.length; index++) {
    if (Math.abs(recorded[index]) < floor || Math.abs(recorded[index]) > ceiling) continue
    shapeEnergy += shape[index] ** 2
    recordedEnergy += recorded[index] ** 2
    used++
  }
  // 线性区内 录音域 = g·A·形状，RMS 比直接给出输入域幅度 A
  const estimated = shapeEnergy > 0 ? Math.sqrt(recordedEnergy / shapeEnergy) / curve.gain : 0
  const lowerBound = curve.limit / curve.gain
  return { amplitude: Math.max(lowerBound, estimated), used }
}

function findReboundPeakFrame(wave: Float32Array, params: ParcelParams, rate: number) {
  const reboundStart = Math.round(params.reboundDelay * rate)
  let peakAt = reboundStart
  let peak = 0
  for (let index = reboundStart; index < wave.length; index++) {
    if (Math.abs(wave[index]) > peak) {
      peak = Math.abs(wave[index])
      peakAt = index
    }
  }
  return samplesToFrames(peakAt, rate)
}

export function buildCandidates(fixture: RepairFixture, calibration: Calibration): RepairReport {
  const { rate, fps } = fixture
  const { recorded } = fixture.damaged
  const { curve } = calibration
  const windowSamples = Math.round(dropDuration * rate)
  const plateaus = detectPlateaus(recorded, curve)
  const observedPlateauFrames = plateaus.reduce(
    (sum, plateau) => sum + samplesToFrames(plateau.endSample - plateau.startSample, rate),
    0,
  )
  const damagedEnvelope = envelope(recorded, rate)
  const holdoutEnvelope = envelope(fixture.holdout.input, rate)
  const damagedPeak = Math.max(...recorded.map((value) => Math.abs(value)))
  // 有效能量区：只在接触与回弹实际发声的区段评估形状，静音尾段不参与惩罚
  const activeMask = damagedEnvelope.map((value) => (value >= damagedPeak * 0.03 ? 1 : 0))
  const activeCount = activeMask.reduce((sum, flag) => sum + flag, 0)

  // 同族形状：围绕纸包撞击真实接触衰减率 17 展开，峰值持续帧数随之变化，接触/回弹结构保持一致
  const decayVariants = [9, 13, 17, 22, 28]
  const candidates: Candidate[] = decayVariants.map((decay, index) => {
    const params: ParcelParams = { ...baseParcel, contactDecay: decay, amplitude: 1 }
    const rawShape = synthesizeParcel(dropDuration, rate, params)
    // 归一化到单位峰值：拟合得到的幅度即输入域真实峰值，跨候选量纲一致
    const shapePeak = Math.max(...rawShape.map((value) => Math.abs(value)))
    const shape = rawShape.map((value) => value / shapePeak)
    const { amplitude } = fitAmplitude(shape, recorded, curve, rate)
    const inputWave = shape.map((value) => value * amplitude)
    const predictedWave = inputWave.map((value) => transferAt(value, curve))
    const predictedEnvelope = envelope(predictedWave, rate)
    let activeSquaredError = 0
    for (let index = 0; index < predictedEnvelope.length; index++) {
      if (activeMask[index]) activeSquaredError += (predictedEnvelope[index] - damagedEnvelope[index]) ** 2
    }
    const envelopeRmseValue = Math.sqrt(activeSquaredError / Math.max(1, activeCount))
    const normalizedRmse = envelopeRmseValue / Math.max(1e-9, damagedPeak)
    const candidatePlateaus = detectPlateaus(predictedWave, curve)
    const plateauFrames = candidatePlateaus.reduce(
      (sum, plateau) => sum + samplesToFrames(plateau.endSample - plateau.startSample, rate),
      0,
    )
    const inputPeak = Math.max(...inputWave.map((value) => Math.abs(value)))
    const outputPeak = curve.gain * inputPeak
    const overloadDb = 20 * Math.log10(outputPeak / curve.limit)
    const sustainFrames = peakSustainFrames(inputWave, rate, fps)

    const normalizedHoldout = holdoutEnvelope.map((value) => value / Math.max(...holdoutEnvelope))
    const candidateEnvelope = envelope(inputWave, rate)
    const normalizedShape = candidateEnvelope.map((value) => value / Math.max(...candidateEnvelope))
    let cov = 0
    let normA = 0
    let normB = 0
    for (let index = 0; index < windowSamples; index++) {
      cov += normalizedHoldout[index] * normalizedShape[index]
      normA += normalizedHoldout[index] ** 2
      normB += normalizedShape[index] ** 2
    }
    const holdoutSimilarity = cov / Math.sqrt(normA * normB)

    const contactPeakFrame = 0
    const reboundPeakFrame = findReboundPeakFrame(inputWave, params, rate)
    const reboundOrdered = reboundPeakFrame > contactPeakFrame && params.reboundDelay >= 0.06

    const reasons: string[] = []
    if (Math.abs(plateauFrames - observedPlateauFrames) > PLATEAU_FRAME_TOLERANCE) {
      reasons.push(`预测削顶 ${plateauFrames.toFixed(1)} 帧与实测 ${observedPlateauFrames.toFixed(1)} 帧相差超过 ${PLATEAU_FRAME_TOLERANCE} 帧`)
    }
    if (normalizedRmse > NRMSE_CONFIRM) {
      reasons.push(`归一化包络残差 ${normalizedRmse.toFixed(3)} 高于确认阈值 ${NRMSE_CONFIRM}`)
    }
    if (overloadDb > MAX_OVERLOAD_DB) {
      reasons.push(`过载 ${overloadDb.toFixed(1)} dB 超出已知响应范围（上限 ${MAX_OVERLOAD_DB} dB）`)
    }
    if (!reboundOrdered) reasons.push('回弹早于首次接触，违反撞击时序')
    const confirmed = reasons.length === 0

    return {
      id: 'candidate-' + index,
      label: `候选 ${index + 1}（接触衰减 ${decay}）`,
      params: { ...params, amplitude },
      inputWave,
      predictedWave,
      amplitude,
      envelopeRmse: envelopeRmseValue,
      normalizedRmse,
      holdoutSimilarity,
      sustainFrames,
      plateauFrames,
      overloadDb,
      inputPeak,
      confirmed,
      reasons,
      reboundOrdered,
    }
  })

  const confirmed = candidates.filter((candidate) => candidate.confirmed)
  const pool = confirmed.length ? confirmed : candidates
  const defaultCandidate = [...pool].sort((left, right) => left.envelopeRmse - right.envelopeRmse)[0]

  return {
    calibration,
    onsetSample: fixture.damaged.onsetSample,
    windowSamples,
    windowFrames: samplesToFrames(windowSamples, rate),
    damagedPeak: Math.max(...recorded.map((value) => Math.abs(value))),
    observedPlateauFrames,
    plateaus,
    candidates,
    defaultCandidateId: defaultCandidate.id,
  }
}
