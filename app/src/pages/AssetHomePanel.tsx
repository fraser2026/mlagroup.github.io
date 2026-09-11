import { Link } from 'react-router-dom'
import { Button, StatusLabel } from '../ui'
import styles from './RegistryDetailPage.module.css'

export type AssetHomeProps = {
  assetId: string
  lifecycle?: string | null
  riskLabel: string
  riskTone: 'neutral' | 'ok' | 'warn' | 'risk' | 'info'
  assessmentCount: number
  controlDone: number
  controlTotal: number
  connected: boolean
  connectionLabel: string
  gatewayTokenCount: number
  preferOperate: boolean
  buildTestsLabel: string
  operateTestsLabel: string
  onOpenGovern: () => void
  onOpenBuild: () => void
  onOpenOperate: () => void
}

export function AssetHomePanel({
  assetId,
  lifecycle,
  riskLabel,
  riskTone,
  assessmentCount,
  controlDone,
  controlTotal,
  connected,
  connectionLabel,
  gatewayTokenCount,
  preferOperate,
  buildTestsLabel,
  operateTestsLabel,
  onOpenGovern,
  onOpenBuild,
  onOpenOperate,
}: AssetHomeProps) {
  const governReady = assessmentCount > 0 || controlTotal > 0
  const buildReady = connected || gatewayTokenCount > 0
  const operateReady = connected

  return (
    <div className={styles.homeStack} id="home">
      <div className={styles.homeIntro}>
        <h2 className={styles.homeTitle}>Asset home</h2>
        <p className={styles.homeCopy}>
          Set the bar in Govern, prove it in Build before production, or watch live traffic in Operate.
          Connect stays available for MCP and integrations.
        </p>
      </div>

      <div className={styles.homeModules}>
        <article className={styles.homeCard}>
          <div className={styles.homeCardTop}>
            <h3 className={styles.homeCardTitle}>Govern</h3>
            <StatusLabel badge tone={governReady ? 'ok' : 'warn'}>
              {governReady ? 'In progress' : 'Not configured'}
            </StatusLabel>
          </div>
          <p className={styles.homeCardBody}>
            Catalog identity and risk, attach frameworks and rules, track controls and audit.
          </p>
          <dl className={styles.homeMeta}>
            <div>
              <dt>Risk</dt>
              <dd>
                <StatusLabel badge tone={riskTone}>
                  {riskLabel}
                </StatusLabel>
              </dd>
            </div>
            <div>
              <dt>Lifecycle</dt>
              <dd>{lifecycle || 'Planned'}</dd>
            </div>
            <div>
              <dt>Controls</dt>
              <dd>
                {controlTotal ? `${controlDone} of ${controlTotal}` : 'None yet'}
              </dd>
            </div>
          </dl>
          <div className={styles.homeCardActions}>
            <Button onClick={onOpenGovern}>{governReady ? 'Open Govern' : 'Set up Govern'}</Button>
          </div>
        </article>

        <article className={`${styles.homeCard} ${!preferOperate ? styles.homeCardEmphasis : ''}`}>
          <div className={styles.homeCardTop}>
            <h3 className={styles.homeCardTitle}>Build</h3>
            <StatusLabel badge tone={buildReady ? 'ok' : 'warn'}>
              {buildReady ? 'Integrated' : 'Not configured'}
            </StatusLabel>
          </div>
          <p className={styles.homeCardBody}>
            Integrate the harness, create pre-production tests against your rules, track versions.
          </p>
          <dl className={styles.homeMeta}>
            <div>
              <dt>Runtime</dt>
              <dd>{connected ? connectionLabel : 'Not connected'}</dd>
            </div>
            <div>
              <dt>Gateway</dt>
              <dd>{gatewayTokenCount} active tokens</dd>
            </div>
            <div>
              <dt>Tests</dt>
              <dd>{buildTestsLabel}</dd>
            </div>
          </dl>
          <div className={styles.homeCardActions}>
            <Button variant={preferOperate ? 'ghost' : undefined} onClick={onOpenBuild}>
              {buildReady ? 'Open Build' : 'Set up Build'}
            </Button>
          </div>
        </article>

        <article className={`${styles.homeCard} ${preferOperate ? styles.homeCardEmphasis : ''}`}>
          <div className={styles.homeCardTop}>
            <h3 className={styles.homeCardTitle}>Operate</h3>
            <StatusLabel badge tone={operateReady ? 'ok' : 'warn'}>
              {operateReady ? 'Connected' : 'Not configured'}
            </StatusLabel>
          </div>
          <p className={styles.homeCardBody}>
            Connect production traffic, run live tests, and set up alerts when behaviour drifts.
          </p>
          <dl className={styles.homeMeta}>
            <div>
              <dt>Connection</dt>
              <dd>{connectionLabel}</dd>
            </div>
            <div>
              <dt>Live tests</dt>
              <dd>{operateTestsLabel}</dd>
            </div>
            <div>
              <dt>Alerts</dt>
              <dd>Not configured</dd>
            </div>
          </dl>
          <div className={styles.homeCardActions}>
            <Button variant={preferOperate ? undefined : 'ghost'} onClick={onOpenOperate}>
              {operateReady ? 'Open Operate' : 'Set up monitoring'}
            </Button>
          </div>
        </article>
      </div>

      <div className={styles.homeConnect}>
        <article className={styles.homeConnectCard}>
          <h3 className={styles.homeCardTitle}>Connect via MCP</h3>
          <p className={styles.homeCardBody}>
            Interact with RegAnchor from Cursor, Claude, VS Code, and other assistants. Org-level sessions and
            docs live under Connect.
          </p>
          <Link to="/integrations">
            <Button variant="ghost">Open Connect</Button>
          </Link>
        </article>
        <article className={styles.homeConnectCard}>
          <h3 className={styles.homeCardTitle}>Configured integrations</h3>
          <p className={styles.homeCardBody}>
            Connect agent builders, providers, data backends, and source control for this organisation. Asset{' '}
            {assetId.slice(0, 8)}… inherits org credentials.
          </p>
          <Link to="/integrations">
            <Button variant="ghost">Add integrations</Button>
          </Link>
        </article>
      </div>
    </div>
  )
}
