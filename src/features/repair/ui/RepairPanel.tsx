import { useEffect, useRef } from 'react'
import { AlertTriangle, CheckCircle2, Play, RotateCcw, Save, Wrench } from 'lucide-react'
import { frameTime } from '../../../shared/timeline'
import { mixRate } from '../../props'
import { paintWave } from '../../review/lib/paintWave'
import { frameLabel, type RepairModel } from '../model/useRepair'

function Wave({ samples, color, height = 36 }: { samples: Float32Array; color: string; height?: number }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    if (canvas.current) paintWave(canvas.current, samples, color)
  }, [samples, color, height])
  return <canvas ref={canvas} width="460" height={height} aria-hidden="true" />
}

function Metric({ label, value, tone }: { label: string; value: string; tone?: 'good' | 'warn' | 'muted' }) {
  return (
    <div className="repair-metric" data-tone={tone ?? 'muted'}>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  )
}

export function RepairPanel({ repair, locked, onCommit }: {
  repair: RepairModel
  locked: boolean
  onCommit: (take: ReturnType<RepairModel['commit']>) => void
}) {
  const { report, window: repairWindow, selected, selectedId, previewing } = repair
  const { calibration } = report
  const previewFrom = Math.max(0, repairWindow.startSample / mixRate - 0.2)

  return (
    <section className="repair-panel" aria-labelledby="repair-heading">
      <div className="section-heading">
        <div>
          <span className="section-kicker"><Wrench size={14} /> 高电平削顶修复</span>
          <h2 id="repair-heading">纸包撞击恢复台</h2>
        </div>
        <span className="tiny-type">校准自 2 份未削顶片头样片</span>
      </div>

      <div className="repair-grid">
        <div className="repair-card">
          <h3>设备压缩曲线标定</h3>
          <div className="repair-metrics">
            <Metric label="低电平增益 g" value={calibration.curve.gain.toFixed(3)} tone="good" />
            <Metric label="削顶电平 L" value={calibration.curve.limit.toFixed(4)} tone="good" />
            <Metric label="线性区拟合残差" value={calibration.gainRmse.toFixed(4)} />
            <Metric label="已验证响应上沿" value={calibration.validatedOutput.toFixed(3)} />
            <Metric label="底噪 RMS" value={calibration.noiseFloor.toFixed(4)} />
            <Metric label="留一撞击预测残差" value={calibration.holdoutRmse.toFixed(4)} tone="muted" />
          </div>
          <ul className="locator-list">
            {calibration.locators.map((entry) => (
              <li key={entry.id}>
                <strong>{entry.label}</strong>
                <span>
                  原帧 {frameLabel(entry.windows[0].startFrame)}–{frameLabel(entry.windows[0].endFrame)} 与{' '}
                  {frameLabel(entry.windows[1].startFrame)}–{frameLabel(entry.windows[1].endFrame)}
                  ，间距 {entry.gapFrames} 帧
                </span>
              </li>
            ))}
          </ul>
          <p className="repair-note">
            增益由两份样片的相邻低电平片段最小二乘拟合；削顶电平由受损录音的贴顶平段反推。
            超过已验证响应上沿的推断只用于候选评估，不参与标定。
          </p>
        </div>

        <div className="repair-card">
          <h3>受损窗口 · 原时码</h3>
          <div className="repair-metrics">
            <Metric label="撞击时码" value={frameTime(repairWindow.impactTime)} tone="good" />
            <Metric label="修复帧范围" value={frameLabel(repairWindow.startFrame) + ' → ' + frameLabel(repairWindow.endFrame)} />
            <Metric label="实测削顶" value={report.observedPlateauFrames.toFixed(1) + ' 帧'} tone="warn" />
            <Metric label="贴顶峰值" value={report.damagedPeak.toFixed(4)} />
          </div>
          <div className="wave-stack">
            <span>修复前（录音域，已削顶）</span>
            <Wave samples={repair.recordedMaster.slice(repairWindow.startSample, repairWindow.endSample)} color="#e0685c" />
            <span>当前候选恢复（输入域）</span>
            <Wave samples={selected.inputWave} color="#7ccf9a" height={52} />
            <span>该候选经压缩曲线的预测录音（用于核对削顶平段）</span>
            <Wave samples={selected.predictedWave} color="#85b5df" />
          </div>
          <div className="repair-actions">
            <button className="preview-before" disabled={locked} aria-pressed={previewing === 'before'}
              onClick={() => void repair.preview('before')}>
              <Play size={15} />试听修复前
            </button>
            <button className="preview-after" disabled={locked} aria-pressed={previewing === 'after'}
              onClick={() => void repair.preview('after')}>
              <Play size={15} />试听修复后
            </button>
            <button disabled={previewing === null} onClick={repair.stop}><RotateCcw size={14} />停止</button>
            <small>分段从 {frameTime(previewFrom)} 起播，保持原始时码</small>
          </div>
        </div>
      </div>

      <div className="repair-card">
        <h3>恢复候选 <small>形状同族，峰值持续帧数不同；留一法正常撞击仅作形状比对，未参与拟合</small></h3>
        <div className="candidate-table" role="table" aria-label="削顶恢复候选">
          <div className="candidate-row candidate-head" role="row">
            <span>候选</span><span>包络残差</span><span>形状相关度</span>
            <span>峰值持续</span><span>预测削顶</span><span>过载量</span><span>时序</span><span>结论</span>
          </div>
          {report.candidates.map((candidate) => {
            const active = candidate.id === selectedId
            return (
              <button key={candidate.id} role="row" className={'candidate-row' + (active ? ' active' : '')}
                aria-pressed={active} onClick={() => repair.select(candidate.id)}>
                <span data-col="候选">{candidate.label}</span>
                <span data-col="包络残差">{candidate.envelopeRmse.toFixed(4)}</span>
                <span data-col="形状相关度">{candidate.holdoutSimilarity.toFixed(3)}</span>
                <span data-col="峰值持续">{candidate.sustainFrames.toFixed(2)} 帧</span>
                <span data-col="预测削顶">{candidate.plateauFrames.toFixed(1)} 帧</span>
                <span data-col="过载量">{candidate.overloadDb.toFixed(1)} dB</span>
                <span data-col="时序">{candidate.reboundOrdered ? '接触→回弹' : '时序冲突'}</span>
                <span data-col="结论" className={candidate.confirmed ? 'ok' : 'unknown'}>
                  {candidate.confirmed
                    ? <><CheckCircle2 size={14} /> 已确认</>
                    : <><AlertTriangle size={14} /> 未确认</>}
                </span>
              </button>
            )
          })}
        </div>
        {!selected.confirmed && (
          <ul className="reason-list">
            {selected.reasons.map((reason) => <li key={reason}><AlertTriangle size={13} />{reason}</li>)}
          </ul>
        )}
        <div className="commit-row">
          <p>
            {selected.confirmed
              ? '当前候选落在已知响应范围内且与削顶平段吻合，可提交为修复录次。'
              : '当前候选超出已知响应范围或与削顶平段不符，已标为未确认；提交前请人工复核。'}
          </p>
          <button className="commit-repair" disabled={locked || !selected.confirmed}
            onClick={() => onCommit(repair.commit())}>
            <Save size={15} />提交修复小段（{frameLabel(repairWindow.startFrame)}–{frameLabel(repairWindow.endFrame)}）
          </button>
        </div>
      </div>
    </section>
  )
}
