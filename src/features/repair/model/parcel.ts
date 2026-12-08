// 参数化纸包撞击模型：第一次接触（低频闷击 + 颗粒噪声）在前，回弹被延迟门控，
// 任何候选都不允许回弹越过首次接触，保证修复后时序先后不变。

const TAU = Math.PI * 2

export interface ParcelParams {
  /** 输入域整体幅度（修复前的原始电平，未经设备增益） */
  amplitude: number
  contactHz: number
  contactDecay: number
  /** 首次接触之后多少秒出现回弹 */
  reboundDelay: number
  reboundHz: number
  reboundDecay: number
  reboundLevel: number
  grit: number
  seed: number
}

export const baseParcel: ParcelParams = {
  amplitude: 1,
  contactHz: 115,
  contactDecay: 8,
  reboundDelay: 0.095,
  reboundHz: 174,
  reboundDecay: 19,
  reboundLevel: 0.22,
  grit: 0.83,
  seed: 73,
}

export function synthesizeParcel(duration: number, rate: number, params: ParcelParams): Float32Array {
  const result = new Float32Array(Math.round(duration * rate))
  let seed = params.seed | 0
  let smoothed = 0
  for (let index = 0; index < result.length; index++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0
    const noise = seed / 2147483648
    const time = index / rate
    smoothed += (noise - smoothed) * 0.13

    const contact = (0.79 * Math.sin(TAU * params.contactHz * time) + smoothed * params.grit)
      * Math.exp(-params.contactDecay * time)
    // max(0, t - delay) 门控：回弹恒在首次接触之后
    const reboundTime = Math.max(0, time - params.reboundDelay)
    const rebound = params.reboundLevel * Math.sin(TAU * params.reboundHz * reboundTime)
      * Math.exp(-params.reboundDecay * reboundTime)

    const edges = Math.min(1, time * 350, (duration - time) * 145)
    result[index] = (contact + rebound) * params.amplitude * Math.max(0, edges)
  }
  return result
}

export function peakAmplitude(samples: Float32Array) {
  let peak = 0
  for (const value of samples) peak = Math.max(peak, Math.abs(value))
  return peak
}

/** 简易峰值保持包络：快攻击、慢释放的一阶包络跟随器。 */
export function amplitudeEnvelope(samples: Float32Array, rate: number) {
  const out = new Float32Array(samples.length)
  let value = 0
  const attackCoef = 1 - Math.exp(-1 / (rate * 0.0008))
  const releaseCoef = 1 - Math.exp(-1 / (rate * 0.008))
  for (let index = 0; index < samples.length; index++) {
    const rectified = Math.abs(samples[index])
    value = rectified > value
      ? value + attackCoef * (rectified - value)
      : value - releaseCoef * (value - rectified)
    out[index] = value
  }
  return out
}

/** 包络峰值持续帧数：包络 ≥ 0.9 倍峰值所占的帧数（对载波振荡不敏感）。 */
export function peakSustainFrames(samples: Float32Array, rate: number, fps: number) {
  const envelopeValues = amplitudeEnvelope(samples, rate)
  const peak = peakAmplitude(envelopeValues)
  if (peak === 0) return 0
  const threshold = peak * 0.9
  let held = 0
  for (const value of envelopeValues) if (value >= threshold) held++
  return held / (rate / fps)
}
