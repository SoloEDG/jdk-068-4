// 标定夹具：确定性地构造本次修复任务的全部素材。
// - 两份未削顶片头样片：定位点帧间距不同，用于低电平线性区标定；
// - 受损短片：纸包撞击经过高电平设备后对称硬削顶；
// - 一处留一法正常撞击：不参与任何拟合，仅用于形状比对。

import { FILM_FPS } from '../../../shared/timeline'
import { mixRate } from '../../props'
import { applyDevice, type DeviceCurve } from './device'
import { baseParcel, peakAmplitude, synthesizeParcel } from './parcel'

export const dropDuration = 0.67

/** 受损短片中纸包撞击的原始表演力度。 */
export const fixtureImpactPower = 0.9

/** 设备真实曲线，仅用于生成素材，标定算法不读取此值。 */
export const trueDevice: DeviceCurve = { gain: 2.0, limit: 0.7 }

export interface ReferenceTake {
  id: string
  label: string
  /** 两个片头定位点之间的帧数（两份样片间距不同） */
  locatorGapFrames: number
  rate: number
  /** 定位点在采样数组中的位置 */
  locatorSamples: [number, number]
  parcelOffset: number
  input: Float32Array
  recorded: Float32Array
}

export interface DamagedClip {
  /** 撞击在短片中的原始时码（秒） */
  impactTime: number
  rate: number
  onsetSample: number
  /** 干净的输入域真值（无设备前级噪声），仅用于恢复精度核查，不参与标定 */
  cleanInput: Float32Array
  /** 含前级噪声的设备输入，即真实到达压缩曲线的信号 */
  input: Float32Array
  recorded: Float32Array
}

export interface HoldoutImpact {
  label: string
  amplitude: number
  input: Float32Array
  recorded: Float32Array
}

export interface RepairFixture {
  fps: number
  rate: number
  references: [ReferenceTake, ReferenceTake]
  damaged: DamagedClip
  holdout: HoldoutImpact
  /** 干净的设备前输入母带（输入域），修复拼接的基底 */
  cleanMaster: Float32Array
  /** 同一母带经过高电平设备后的录音（录音域，含削顶），用于试听修复前与标定 */
  recordedMaster: Float32Array
}

function makeNoise(length: number, seed: number, level: number) {
  const out = new Float32Array(length)
  let state = seed | 0
  for (let index = 0; index < length; index++) {
    state = (Math.imul(state, 1664525) + 1013904223) | 0
    out[index] = (state / 2147483648) * level
  }
  return out
}

function addLocator(track: Float32Array, at: number, rate: number) {
  const start = Math.round(at * rate)
  const burst = Math.round(0.0022 * rate)
  for (let index = 0; index < burst; index++) {
    const env = Math.sin(Math.PI * index / burst)
    track[start + index] = 0.18 * Math.sin(2 * Math.PI * 1000 * (index / rate)) * env
  }
}

function buildReference(id: string, label: string, gapFrames: number, amplitude: number, seed: number): ReferenceTake {
  const rate = mixRate
  const lead = 0.34
  const length = Math.round((lead + dropDuration + 0.12) * rate)
  const input = new Float32Array(length)
  const parcel = synthesizeParcel(dropDuration, rate, { ...baseParcel, amplitude, seed })
  const parcelOffset = Math.round(lead * rate)
  input.set(parcel, parcelOffset)
  addLocator(input, 0.04, rate)
  addLocator(input, 0.04 + gapFrames / FILM_FPS, rate)
  const noise = makeNoise(length, seed * 31 + 7, 0.0035)
  for (let index = 0; index < length; index++) input[index] += noise[index]
  // 噪声发生在设备前级，压缩曲线之后的平段保持干净贴顶
  const recorded = applyDevice(input, trueDevice)
  return {
    id,
    label,
    locatorGapFrames: gapFrames,
    rate,
    locatorSamples: [Math.round(0.04 * rate), Math.round((0.04 + gapFrames / FILM_FPS) * rate)],
    parcelOffset,
    input,
    recorded,
  }
}

export function buildFixture(undamagedMaster: Float32Array, impactTime: number): RepairFixture {
  const rate = mixRate
  const references: [ReferenceTake, ReferenceTake] = [
    buildReference('ref-a', '样片甲 · 定位点间距 11 帧', 11, 0.24, 101),
    buildReference('ref-b', '样片乙 · 定位点间距 17 帧', 17, 0.3, 211),
  ]

  const onsetSample = Math.round(impactTime * rate)
  const windowLength = Math.round(dropDuration * rate)
  const cleanInput = undamagedMaster.slice(onsetSample, onsetSample + windowLength)
  const input = cleanInput.slice()
  const noise = makeNoise(windowLength, 909, 0.0035)
  for (let index = 0; index < windowLength; index++) input[index] += noise[index]
  const recorded = applyDevice(input, trueDevice)

  // 能量阈值法确认撞击起点（与给定 impactTime 相互印证）
  let detected = 0
  for (let index = 0; index < windowLength; index++) {
    if (Math.abs(recorded[index]) > 0.03) {
      detected = index
      break
    }
  }

  const holdoutAmplitude = 0.28
  const holdoutInput = synthesizeParcel(dropDuration, rate, { ...baseParcel, amplitude: holdoutAmplitude, seed: 401 })
  const holdoutNoise = makeNoise(holdoutInput.length, 505, 0.0035)
  for (let index = 0; index < holdoutInput.length; index++) holdoutInput[index] += holdoutNoise[index]
  const holdoutRecorded = applyDevice(holdoutInput, trueDevice)
  // 留一核查：低电平正常撞击不得触顶
  if (peakAmplitude(holdoutRecorded) >= trueDevice.limit) {
    throw new Error('留一撞击发生削顶，不能作为正常撞击参照。')
  }

  return {
    fps: FILM_FPS,
    rate,
    references,
    damaged: { impactTime, rate, onsetSample: detected, cleanInput, input, recorded },
    holdout: { label: '留一法正常撞击（未参与拟合）', amplitude: holdoutAmplitude, input: holdoutInput, recorded: holdoutRecorded },
    cleanMaster: undamagedMaster,
    recordedMaster: damageMaster(undamagedMaster),
  }
}

/** 整片经过同一台高电平设备后的受损母带（前级噪声 + 压缩曲线）。 */
export function damageMaster(master: Float32Array) {
  const noisy = master.slice()
  const noise = makeNoise(master.length, 777, 0.0025)
  for (let index = 0; index < noisy.length; index++) noisy[index] += noise[index]
  return applyDevice(noisy, trueDevice)
}
