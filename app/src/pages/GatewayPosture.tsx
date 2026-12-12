import type { GatewaySettings } from '../lib/gateway'
import { PromptCaptureRequest } from './GatewayPostureRequest'
import styles from './GatewayPage.module.css'

type Props = {
  orgId: string
  routed: boolean
  settings: GatewaySettings | null
  canRequest: boolean
  onChanged?: () => void
}

/** Route, failure mode, prompt capture and record retention for the Monitoring page. */
export function GatewayPosture({ orgId, routed, settings, canRequest, onChanged }: Props) {
  return (
    <dl className={styles.posture}>
      <div>
        <dt>Route</dt>
        <dd>{routed ? 'Cloudflare AI Gateway' : 'Direct to provider'}</dd>
      </div>
      <div>
        <dt>If the gateway is unavailable</dt>
        <dd>{settings?.fail_mode === 'closed' ? 'Block requests' : 'Send direct, recorded'}</dd>
      </div>
      <div>
        <dt>Prompt capture</dt>
        <dd>{settings?.capture_content ? `On, kept ${settings.content_retention_days} days` : 'Off, metadata only'}</dd>
        <PromptCaptureRequest
          orgId={orgId}
          canRequest={canRequest}
          captureOn={!!settings?.capture_content}
          onChanged={onChanged}
        />
      </div>
      <div>
        <dt>Request records</dt>
        <dd>Kept {settings?.event_retention_days ?? 400} days</dd>
      </div>
    </dl>
  )
}
