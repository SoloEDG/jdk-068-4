import { useEffect, useMemo, useRef, useState } from 'react'
import { FILM_DURATION, type Sound, type Span, type Take, type Tool } from '../../../shared/timeline'
import { surfaceAt } from '../../footage'
import { makeMix } from '../../props'
import { AudioBus } from '../lib/audioBus'
import { commitPunch, initialPair } from './takes'

type Mode = 'idle' | 'play' | 'record' | 'punch'
type Run = {
  mode: Exclude<Mode, 'idle'>
  span: Span
  context: AudioContext
  anchor: number
  sounds: Sound[]
}

export function useStudio() {
  const [time, setTime] = useState(2.32)
  const [mode, setMode] = useState<Mode>('idle')
  const [pair, setPair] = useState(initialPair)
  const [compare, setCompare] = useState<'A' | 'B'>('B')
  const [power, setPower] = useState(0)
  const [active, setActive] = useState<Tool | null>(null)
  const [liveSounds, setLiveSounds] = useState<Sound[]>([])
  const [message, setMessage] = useState('')
  const bus = useMemo(() => new AudioBus(), [])
  const activeRun = useRef<Run | null>(null)
  const request = useRef(0)
  const nextId = useRef(100)
  const animation = useRef(0)
  const idleLight = useRef(0)
  const take = compare === 'A' && pair.previous ? pair.previous : pair.current
  const mix = useMemo(() => makeMix(take.sounds, take.masterPatch), [take])
  const visibleMix = useMemo(() => {
    if (mode === 'record') return makeMix(liveSounds)
    if (mode === 'punch' && activeRun.current) return makeMix(commitPunch(pair.current.sounds, liveSounds, activeRun.current.span))
    return mix
  }, [mode, mix, liveSounds, pair.current])

  function clock(run: Run) {
    return Math.min(run.span.end, run.span.start + run.context.currentTime - run.anchor)
  }

  function stop() {
    request.current += 1
    cancelAnimationFrame(animation.current)
    const run = activeRun.current
    activeRun.current = null
    bus.stop()
    setMode('idle')
    setLiveSounds([])
    if (!run) return
    setTime(clock(run))
    if (run.mode === 'play') return
    if (!run.sounds.length) {
      setMessage('录制未发生。按道具键或拖动粗布开始表演。')
      return
    }
    const sounds = run.mode === 'punch'
      ? commitPunch(pair.current.sounds, run.sounds, { start: run.span.start, end: clock(run) })
      : run.sounds
    setPair({ previous: pair.current, current: { number: pair.current.number + 1, sounds } })
    setMessage(run.mode === 'punch' ? '补录已保存，可以切换 A / B 回听。' : '录次已保存，可以切换 A / B 回听。')
  }

  async function start(next: Exclude<Mode, 'idle'>, span: Span) {
    if (activeRun.current || span.end - span.start < 0.04) return
    const token = ++request.current
    setMessage('')
    if (next !== 'play') setCompare('B')
    try {
      const context = await bus.ready()
      if (request.current !== token) return
      const anchor = next === 'play'
        ? bus.play(context, mix.master, span.start, span.end - span.start)
        : context.currentTime
      const run: Run = { mode: next, span, context, anchor, sounds: [] }
      activeRun.current = run
      setLiveSounds([])
      setMode(next)
      setTime(span.start)
      function tick() {
        if (activeRun.current !== run) return
        const now = clock(run)
        if (now >= span.end) {
          stop()
          return
        }
        setTime(now)
        animation.current = requestAnimationFrame(tick)
      }
      animation.current = requestAnimationFrame(tick)
    } catch {
      if (request.current === token) setMessage('无法打开音频设备，请重试。')
    }
  }

  function hit(tool: Tool, intensity: number) {
    const run = activeRun.current
    const at = run ? clock(run) : time
    if (run && at >= run.span.end) return
    const sound = { id: nextId.current++, tool, time: at, power: intensity, surface: surfaceAt(at).name }
    setPower(intensity)
    setActive(tool)
    clearTimeout(idleLight.current)
    idleLight.current = window.setTimeout(() => setActive(null), 240)
    if (run && run.mode !== 'play') {
      run.sounds.push(sound)
      setLiveSounds([...run.sounds])
    }
    void bus.hit(sound).catch(() => setMessage('无法播放道具，请确认音频设备可用。'))
  }

  function seek(next: number) {
    if (activeRun.current?.mode === 'record' || activeRun.current?.mode === 'punch') return
    stop()
    setTime(Math.max(0, Math.min(next, FILM_DURATION)))
  }

  /** 接收削顶修复结果：A 保留受损录次，B 为修复录次，便于原时码 A/B 试听。 */
  function commitRepair(repaired: Take) {
    stop()
    setPair({ previous: { number: pair.current.number, sounds: pair.current.sounds }, current: repaired })
    setCompare('B')
    setMessage('削顶修复已提交为新录次，可切换 A 修正前 / B 当前 在原时码试听。')
  }

  useEffect(() => () => {
    request.current += 1
    cancelAnimationFrame(animation.current)
    clearTimeout(idleLight.current)
    activeRun.current = null
    bus.dispose()
  }, [bus])

  return { active, compare, commitRepair, hit, liveSounds, message, mix, mode, pair, power, seek, setCompare, start, stop, take, time, visibleMix }
}
