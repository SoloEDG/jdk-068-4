import { useEffect, useState } from 'react'
import { AudioWaveform, Circle } from 'lucide-react'
import { FILM_DURATION, type Span } from '../shared/timeline'
import { clip, FilmMonitor } from '../features/footage'
import { PropRack, toolForKey } from '../features/props'
import { Transport, useStudio } from '../features/performance'
import { CueList, PunchControls, Timeline } from '../features/review'
import { RepairPanel, useRepair } from '../features/repair'
import { ExportAction, useDelivery } from '../features/delivery'

const fullFilm = { start: 0, end: FILM_DURATION }

export function Workspace() {
  const studio = useStudio()
  const delivery = useDelivery()
  const repair = useRepair()
  const [span, setSpan] = useState<Span | null>(null)
  const recording = studio.mode === 'record' || studio.mode === 'punch'
  const occupied = studio.mode !== 'idle' || delivery.running
  const shownSounds = recording ? studio.liveSounds : studio.take.sounds

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (delivery.running || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return
      if (event.target instanceof HTMLElement && event.target.closest('input, textarea, [contenteditable]')) return
      const tool = toolForKey(event.key)
      if (tool) {
        event.preventDefault()
        studio.hit(tool, 0.68)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [delivery.running, studio])

  return (
    <>
      <header className="top">
        <div className="top-inner">
          <div className="brand">
            <span className="brand-mark"><AudioWaveform size={26} strokeWidth={2.4} /></span>
            <div><h1>回声片场</h1><p>电影拟音表演台</p></div>
          </div>
          <div className="top-actions">
            <span className="studio-status" data-recording={recording} role="status">
              <i />{recording ? '录制中' : studio.mode === 'play' ? '回放中' : '录音室就绪'}
            </span>
            <ExportAction name={delivery.format?.label} running={delivery.running} locked={studio.mode !== 'idle'} progress={delivery.progress}
              onExport={() => void delivery.exportTake(studio.mix.master, clip.title, studio.take.number)} />
          </div>
        </div>
      </header>
      <main>
        <div className="studio-grid">
          <FilmMonitor time={studio.time} transport={<Transport
            time={studio.time} mode={studio.mode} locked={delivery.running}
            onPlay={() => void studio.start('play', { start: studio.time >= FILM_DURATION - 0.04 ? 0 : studio.time, end: FILM_DURATION })}
            onRecord={() => void studio.start('record', fullFilm)}
            onStop={studio.stop} onSeek={studio.seek} />} />
          <aside className="foley-panel" aria-labelledby="foley-heading">
            <div className="section-heading">
              <div>
                <span className="section-kicker"><Circle size={13} /> 实时表演</span>
                <h2 id="foley-heading">道具台</h2>
              </div>
              <span className="tiny-type">3 组道具</span>
            </div>
            <PropRack active={studio.active} power={studio.power} disabled={delivery.running} onSound={studio.hit} />
            <CueList cues={clip.cues} time={studio.time} sounds={shownSounds} locked={recording || delivery.running} onSeek={studio.seek} />
          </aside>
        </div>
        <div className="review-panel">
          <Timeline cues={clip.cues} time={studio.time} sounds={shownSounds} tracks={studio.visibleMix.tracks}
            span={span} locked={occupied} take={studio.take.number} compare={studio.compare} hasA={studio.pair.previous !== null}
            onCompare={studio.setCompare} onSeek={studio.seek} onSpan={setSpan} />
          <PunchControls selection={span} locked={occupied} previewDisabled={false} onChange={setSpan}
            onPlay={(selected) => void studio.start('play', selected)}
            onPunch={(selected) => void studio.start('punch', selected)} />
        </div>
        <RepairPanel repair={repair} locked={occupied} onCommit={studio.commitRepair} />
        <p className="status-line" role="status">{delivery.message || studio.message}</p>
      </main>
    </>
  )
}
