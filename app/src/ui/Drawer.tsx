import type { ReactNode } from 'react'
import { useEffect, useRef, useState } from 'react'
import { clsx } from 'clsx'
import { useOverlayScrollLock } from './useOverlayScrollLock'
import styles from './Drawer.module.css'

type Variant = 'modal' | 'preview'
/** side = right sheet; center = compact centred card (actionable announce / conflict). */
type Placement = 'side' | 'center'

type Props = {
  open: boolean
  title: string
  description?: string
  onClose: () => void
  children: ReactNode
  /** Primary actions - rendered in the footer (portal modal pattern). */
  footer?: ReactNode
  /** @deprecated Prefer footer. Still supported; if set without footer, stays in header. */
  actions?: ReactNode
  /** modal = form overlay with blur; preview = dim inventory card, no blur */
  variant?: Variant
  /**
   * side (default) = right Drawer. center = centred card with the same blur +
   * `--ra-radius-control` language — use for short actionable announce/conflict prompts.
   */
  placement?: Placement
  /** Optional meta row under the title (badges, etc.) */
  headerMeta?: ReactNode
  /** Sit above other full-screen overlays (e.g. dossier preview at z-index 1100). */
  elevated?: boolean
  /** Extra class on the overlay root (e.g. `ra-light` to keep a surface in light theme). */
  className?: string
}

export function Drawer({
  open,
  title,
  description,
  onClose,
  children,
  footer,
  actions,
  variant = 'modal',
  placement = 'side',
  headerMeta,
  elevated = false,
  className,
}: Props) {
  const isPreview = variant === 'preview'
  const isCenter = placement === 'center'
  const [mounted, setMounted] = useState(open)
  const [exiting, setExiting] = useState(false)
  const pointerDownOnOverlay = useRef(false)

  useEffect(() => {
    if (open) {
      setMounted(true)
      setExiting(false)
      return
    }
    if (!mounted) return
    if (isPreview || isCenter) {
      setExiting(true)
      const t = window.setTimeout(() => {
        setMounted(false)
        setExiting(false)
      }, 180)
      return () => window.clearTimeout(t)
    }
    setMounted(false)
  }, [open, isPreview, isCenter, mounted])

  useEffect(() => {
    if (!mounted || exiting) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [mounted, exiting, onClose])

  useOverlayScrollLock(mounted && !exiting)

  if (!mounted) return null

  const footerContent = footer ?? null
  const headerActions = footer ? null : actions

  return (
    <div
      className={clsx(
        styles.overlay,
        isPreview && styles.overlayPreview,
        isCenter && styles.overlayCenter,
        elevated && styles.overlayElevated,
        exiting && styles.overlayExit,
        className,
      )}
      role="presentation"
      data-ra-overlay-root=""
      onPointerDown={(e) => {
        pointerDownOnOverlay.current = e.target === e.currentTarget
      }}
      onClick={(e) => {
        const startedOnOverlay = pointerDownOnOverlay.current
        pointerDownOnOverlay.current = false
        if (startedOnOverlay && e.target === e.currentTarget && !exiting) onClose()
      }}
    >
      <aside
        className={clsx(
          styles.panel,
          isPreview && styles.panelPreview,
          isCenter && styles.panelCenter,
          exiting && (isCenter ? styles.panelCenterExit : styles.panelExit),
        )}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
      >
        <header className={clsx(styles.header, isPreview && styles.headerPreview)}>
          <div className={styles.headerCopy}>
            <h2 className={styles.title}>{title}</h2>
            {headerMeta ? <div className={styles.headerMeta}>{headerMeta}</div> : null}
            {description ? <p className={styles.description}>{description}</p> : null}
          </div>
          <div className={styles.headerActions}>
            {headerActions}
            <button
              type="button"
              className={styles.close}
              onClick={() => {
                if (!exiting) onClose()
              }}
              aria-label="Close"
            >
              ✕
            </button>
          </div>
        </header>
        <div
          className={clsx(
            styles.body,
            isPreview && styles.bodyPreview,
            isCenter && styles.bodyCenter,
          )}
          data-ra-scroll="overlay"
        >
          {children}
        </div>
        {footerContent ? (
          <footer className={clsx(styles.footer, isPreview && styles.footerPreview)}>{footerContent}</footer>
        ) : null}
      </aside>
    </div>
  )
}
