import { useMemo, useRef, useState } from 'react'
import { FILM_FPS, type Take } from '../../../shared/timeline'
import { makeMix, mixRate } from '../../props'
import { initialPair } from '../../performance/model/takes'
import { AudioBus } from '../../performance/lib/audioBus'
import { buildFixture } from './fixture'
import { buildCandidates, calibrateDevice, type Candidate, type RepairReport } from './calibrate'
import { buildWindow, repairMaster, type RepairWindow } from './repair'

export type PreviewMode = 'before' | 'after'

export interface RepairModel {
  report: RepairReport
  window: RepairWindow
  /** 录音域受损母带（含削顶），仅用于试听修复前与波形展示 */
  recordedMaster: Float32Array
  /** 输入域修复后母带，用于试听修复后与提交 */
  repairedMaster: Float32Array
  selectedId: string
  selected: Candidate
  previewing: PreviewMode | null
  select: (id: string) => void
  preview: (mode: PreviewMode) => void
  stop: () => void
  commit: () => Take
}

export function useRepair(): RepairModel {
  const bus = useMemo(() => new AudioBus(), [])
  const [selectedId, setSelectedId] = useState('')
  const [previewing, setPreviewing] = useState<PreviewMode | null>(null)
  const stopToken = useRef(0)

  const model = useMemo(() => {
    const demoTake = initialPair.current
    const drop = demoTake.sounds.find((sound) => sound.tool === 'drop')
    if (!drop) throw new Error('演示录次中缺少纸包掉落撞击。')
    const undamaged = makeMix(demoTake.sounds)
    const fixture = buildFixture(undamaged.master, drop.time)
    const calibration = calibrateDevice(fixture)
    const report = buildCandidates(fixture, calibration)
    const window = buildWindow(drop.time, report, mixRate)
    return { report, window, cleanMaster: fixture.cleanMaster, recordedMaster: fixture.recordedMaster }
  }, [])

  const selectedIdResolved = selectedId || model.report.defaultCandidateId
  const selected = model.report.candidates.find((candidate) => candidate.id === selectedIdResolved)
    ?? model.report.candidates[0]

  // 在干净输入母带上拼接恢复波形；窗口外与输入母带逐点一致
  const repairedMaster = useMemo(
    () => repairMaster(model.cleanMaster, selected, model.window),
    [model.cleanMaster, model.window, selected],
  )

  async function preview(mode: PreviewMode) {
    const token = ++stopToken.current
    const context = await bus.ready()
    if (token !== stopToken.current) return
    // 从撞击前 0.2 秒开始、到修复窗口结束，保证在原时码位置试听
    const lead = Math.round(0.2 * mixRate)
    const fromSample = Math.max(0, model.window.startSample - lead)
    const toSample = model.window.endSample
    const from = fromSample / mixRate
    const duration = (toSample - fromSample) / mixRate
    // 修复前听录音域的削顶信号；修复后听输入域的恢复信号，二者处于同一时间轴
    const source = mode === 'before' ? model.recordedMaster : repairedMaster
    bus.playSegment(context, source, from, duration)
    setPreviewing(mode)
    window.setTimeout(() => {
      if (stopToken.current === token) setPreviewing(null)
    }, duration * 1000 + 60)
  }

  function stop() {
    stopToken.current += 1
    bus.stop()
    setPreviewing(null)
  }

  function commit(): Take {
    stop()
    const base = initialPair.current
    return {
      number: base.number + 1,
      sounds: base.sounds,
      masterPatch: {
        startSample: model.window.startSample,
        endSample: model.window.endSample,
        samples: repairedMaster.slice(model.window.startSample, model.window.endSample),
      },
    }
  }

  return {
    report: model.report,
    window: model.window,
    recordedMaster: model.recordedMaster,
    repairedMaster,
    selectedId: selectedIdResolved,
    selected,
    previewing,
    select: setSelectedId,
    preview,
    stop,
    commit,
  }
}

export function frameLabel(frame: number) {
  const whole = Math.floor(frame / FILM_FPS)
  return [0, whole, frame % FILM_FPS].map((value) => String(value).padStart(2, '0')).join(':')
}
