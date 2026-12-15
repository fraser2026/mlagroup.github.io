import { coverageBarSegments } from '../lib/controlCoverage'
import styles from './ControlsCoverage.module.css'

type Layer = {
  key: string
  label: string
  done: number
  total: number
  pct: number
}

type Props = {
  coverage: number
  complete: number
  total: number
  maturity: string
  layers: Layer[]
}

export function ControlsCoverage({ coverage, complete, total, maturity, layers }: Props) {
  return (
    <div className={styles.coverage}>
      <div className={styles.layout}>
        <div className={styles.summary}>
          <h2 className={styles.title}>Control coverage</h2>
          <div className={styles.summaryBody}>
            <div className={styles.score}>
              {coverage}<span className={styles.percent}>%</span>
            </div>
            <div className={styles.summaryCopy}>
              <p className={styles.count}>{complete} of {total} complete</p>
              <p className={styles.maturity}>{maturity}</p>
            </div>
          </div>
        </div>

        <div className={styles.chart}>
          <div className={styles.layers} role="list" aria-label="Coverage by layer">
            {layers.map((layer) => {
              const segments = coverageBarSegments(layer.done, layer.total)
              return (
                <div key={layer.key} className={styles.layer} role="listitem">
                  <div className={styles.layerHead}>
                    <span className={styles.layerLabel}>{layer.label}</span>
                    <span className={styles.layerCount}>{layer.done} of {layer.total} complete</span>
                    <span className={styles.layerPercent}>{layer.pct}%</span>
                  </div>
                  <div
                    className={styles.track}
                    role="progressbar"
                    aria-label={`${layer.label} control coverage`}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={layer.pct}
                    aria-valuetext={`${layer.done} of ${layer.total} complete, ${layer.total - layer.done} open`}
                    style={{ gridTemplateColumns: `repeat(${segments.length}, minmax(0, 1fr))` }}
                  >
                    {segments.map((fill, index) => (
                      <span key={index} className={styles.segment} aria-hidden="true">
                        <span className={styles.fill} style={{ width: `${fill}%` }} />
                      </span>
                    ))}
                  </div>
                </div>
              )
            })}
          </div>
          <div className={styles.legend} aria-hidden="true">
            <span><i className={styles.completeKey} />Complete</span>
            <span><i className={styles.openKey} />Open</span>
          </div>
        </div>
      </div>
    </div>
  )
}
