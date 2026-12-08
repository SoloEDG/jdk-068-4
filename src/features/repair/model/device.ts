// 高电平失真录音设备模型：线性低电平段 + 对称硬削顶（压缩曲线末段）。
// 真实设备的传递曲线只有低电平线性区是可标定的，超过削顶电平后信息不可逆丢失。

export interface DeviceCurve {
  /** 低电平段增益 g：y ≈ g·x */
  gain: number
  /** 削顶电平 L：|y| 超过该值后被压平 */
  limit: number
}

export interface Plateau {
  startSample: number
  endSample: number
  side: 1 | -1
}

export function transferAt(input: number, curve: DeviceCurve) {
  const output = curve.gain * input
  if (output > curve.limit) return curve.limit
  if (output < -curve.limit) return -curve.limit
  return output
}

export function applyDevice(samples: Float32Array, curve: DeviceCurve): Float32Array {
  const recorded = new Float32Array(samples.length)
  for (let index = 0; index < samples.length; index++) recorded[index] = transferAt(samples[index], curve)
  return recorded
}

/** 找出贴在削顶电平上的平段（连续采样），用于统计削顶持续帧数。 */
export function detectPlateaus(samples: Float32Array, curve: DeviceCurve, tolerance = 1e-3): Plateau[] {
  const plateaus: Plateau[] = []
  let runStart = -1
  let runSide: 1 | -1 = 1
  for (let index = 0; index <= samples.length; index++) {
    const value = index < samples.length ? samples[index] : 0
    const positive = Math.abs(value - curve.limit) <= tolerance
    const negative = Math.abs(value + curve.limit) <= tolerance
    const side: 1 | -1 | 0 = positive ? 1 : negative ? -1 : 0
    if (side !== 0 && (runStart < 0 || side === runSide)) {
      if (runStart < 0) {
        runStart = index
        runSide = side
      }
    } else if (runStart >= 0) {
      if (index - runStart >= 3) plateaus.push({ startSample: runStart, endSample: index, side: runSide })
      runStart = side === 0 ? index : -1
      if (side !== 0) runSide = side
    }
  }
  return plateaus
}

/** 用未削顶（低电平）采样对做过原点最小二乘，估计低电平增益。 */
export function fitLowLevelGain(input: Float32Array, output: Float32Array, curve: DeviceCurve) {
  let numerator = 0
  let denominator = 0
  let count = 0
  for (let index = 0; index < input.length; index++) {
    if (Math.abs(output[index]) >= curve.limit * 0.85 || Math.abs(input[index]) < 1e-6) continue
    numerator += input[index] * output[index]
    denominator += input[index] * input[index]
    count++
  }
  const gain = denominator > 0 ? numerator / denominator : curve.gain
  let squareError = 0
  for (let index = 0; index < input.length; index++) {
    if (Math.abs(output[index]) >= curve.limit * 0.85) continue
    squareError += (output[index] - gain * input[index]) ** 2
    count++
  }
  return { gain, rmse: Math.sqrt(squareError / Math.max(1, count)), pairs: count }
}

export function median(values: number[]) {
  const sorted = [...values].sort((left, right) => left - right)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

/**
 * 不预设削顶电平的稳健估计：硬削顶后贴顶采样构成全局最大值簇，
 * 取该簇的中位数作为 L，避免被单个尖峰或底噪带偏。
 */
export function estimateClipLevel(samples: Float32Array) {
  let maxAbs = 0
  for (const value of samples) maxAbs = Math.max(maxAbs, Math.abs(value))
  const cluster: number[] = []
  for (const value of samples) {
    if (Math.abs(value) >= maxAbs * 0.985) cluster.push(Math.abs(value))
  }
  return cluster.length ? median(cluster) : maxAbs
}
