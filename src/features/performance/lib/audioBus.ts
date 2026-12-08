import { synthesize, toAudioBuffer } from '../../props'
import type { Sound } from '../../../shared/timeline'

export class AudioBus {
  private audio: AudioContext | null = null
  private playback: AudioBufferSourceNode | null = null

  async ready() {
    const context = this.audio ??= new AudioContext()
    if (context.state === 'suspended') await context.resume()
    return context
  }

  private source(context: AudioContext, samples: Float32Array) {
    const node = context.createBufferSource()
    node.buffer = toAudioBuffer(context, samples)
    node.connect(context.destination)
    return node
  }

  play(context: AudioContext, samples: Float32Array, from: number, duration: number) {
    this.stop()
    const node = this.source(context, samples)
    this.playback = node
    const now = context.currentTime
    node.start(now, from, duration)
    return now
  }

  /** 在同一时间轴上播放指定母带的一个分段（用于原时码试听）。 */
  playSegment(context: AudioContext, samples: Float32Array, from: number, duration: number) {
    this.stop()
    const node = this.source(context, samples)
    this.playback = node
    node.start(context.currentTime, Math.max(0, from), duration)
  }

  async hit(sound: Sound) {
    const context = await this.ready()
    if (context.state !== 'running') return
    this.source(context, synthesize(sound)).start()
  }

  stop() {
    this.playback?.stop()
    this.playback = null
  }

  dispose() {
    this.stop()
    if (this.audio && this.audio.state !== 'closed') void this.audio.close()
    this.audio = null
  }
}
