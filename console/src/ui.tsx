import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { avatarUrl, rpc } from './api'
import { errorText, hubId } from './format'

/* ---------------- Session ---------------- */

export type Me = {
  id: string; email: string; name: string; role: string; role_name: string
  permissions: string[]; super: boolean; session_expires_at: string; idle_minutes: number
}
export const MeContext = createContext<Me | null>(null)
export function useMe() {
  return useContext(MeContext)!
}
export function useCan() {
  const me = useMe()
  return useCallback((perm: string) => me.super || me.permissions.includes(perm), [me])
}

/* ---------------- Données ---------------- */

export function useRpc<T>(fn: string | null, args: Record<string, unknown> = {}, deps: unknown[] = [], refreshMs = 0) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [loading, setLoading] = useState(fn !== null)
  const [tick, setTick] = useState(0)
  const key = JSON.stringify(args)
  useEffect(() => {
    if (fn === null) {
      setData(null)
      setLoading(false)
      return
    }
    let alive = true
    setLoading(true)
    rpc<T>(fn, args)
      .then((d) => alive && (setData(d), setError(null)))
      .catch((e) => alive && setError(e))
      .finally(() => alive && setLoading(false))
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fn, key, tick, ...deps])
  useEffect(() => {
    if (!refreshMs || fn === null) return
    const t = setInterval(() => {
      rpc<T>(fn, { ...args, _passive: true }).then(setData).catch(() => {})
    }, refreshMs)
    return () => clearInterval(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fn, key, refreshMs])
  return { data, error, loading, reload: () => setTick((t) => t + 1), setData }
}

/* ---------------- Notifications ---------------- */

type Toast = { id: number; text: string; kind: 'ok' | 'error' }
const ToastContext = createContext<(text: string, kind?: Toast['kind']) => void>(() => {})
export function ToastHost({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([])
  const push = useCallback((text: string, kind: Toast['kind'] = 'ok') => {
    const id = Date.now() + Math.random()
    setToasts((t) => [...t, { id, text, kind }])
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 5000)
  }, [])
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast toast--${t.kind}`}>{t.text}</div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}
export const useToast = () => useContext(ToastContext)

/* ---------------- Éléments ---------------- */

export function Button({
  children, onClick, kind = 'default', disabled, type = 'button', small, title,
}: {
  children: ReactNode; onClick?: () => void; kind?: 'default' | 'primary' | 'danger' | 'ghost'
  disabled?: boolean; type?: 'button' | 'submit'; small?: boolean; title?: string
}) {
  return (
    <button type={type} className={`btn btn--${kind} ${small ? 'btn--sm' : ''}`} onClick={onClick} disabled={disabled} title={title}>
      {children}
    </button>
  )
}

export function Badge({ children, tone = 'neutral', title }: { children: ReactNode; tone?: 'neutral' | 'good' | 'warning' | 'serious' | 'critical' | 'accent'; title?: string }) {
  return <span className={`badge badge--${tone}`} title={title}>{children}</span>
}

const STATUS_ICON: Record<string, string> = { good: '●', warning: '▲', serious: '◆', critical: '✕', neutral: '○', accent: '●' }
/** Statut : icône + libellé, jamais la couleur seule. */
export function Status({ tone, label }: { tone: 'good' | 'warning' | 'serious' | 'critical' | 'neutral'; label: string }) {
  return (
    <span className={`status status--${tone}`}>
      <span aria-hidden="true">{STATUS_ICON[tone]}</span> {label}
    </span>
  )
}

export function Panel({ title, actions, children, flush, id }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; flush?: boolean; id?: string }) {
  return (
    <section className={`panel ${flush ? 'panel--flush' : ''}`} id={id}>
      {(title || actions) && (
        <header className="panel__head">
          <h2>{title}</h2>
          <div className="panel__actions">{actions}</div>
        </header>
      )}
      <div className="panel__body">{children}</div>
    </section>
  )
}

export function PageHead({ title, sub, actions }: { title: string; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="page-head">
      <div>
        <h1>{title}</h1>
        {sub && <p>{sub}</p>}
      </div>
      <div className="page-head__actions">{actions}</div>
    </header>
  )
}

export function Loading({ label = 'Chargement…' }: { label?: string }) {
  return <div className="muted pad">{label}</div>
}
export function ErrorLine({ error }: { error: unknown }) {
  if (!error) return null
  return <div className="error-line" role="alert">{errorText(error)}</div>
}
export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>
}

export function Avatar({ path, name, size = 24 }: { path?: string | null; name?: string | null; size?: number }) {
  const url = avatarUrl(path)
  return url ? (
    <img className="avatar" src={url} alt="" width={size} height={size} loading="lazy" referrerPolicy="no-referrer" />
  ) : (
    <span className="avatar avatar--empty" style={{ width: size, height: size, fontSize: size * 0.45 }} aria-hidden="true">
      {(name ?? '?').slice(0, 1).toUpperCase()}
    </span>
  )
}

export type UserCard = { id: string; username: string | null; hub_id?: string; avatar_path?: string | null; deleted?: boolean } | null

export function UserCell({ user, link = true }: { user: UserCard; link?: boolean }) {
  if (!user) return <span className="muted">—</span>
  if (user.deleted) return <span className="muted">Compte supprimé</span>
  const content = (
    <>
      <Avatar path={user.avatar_path} name={user.username} />
      <span className="user-cell__name">{user.username}</span>
      {user.hub_id && <span className="mono muted">{hubId(user.hub_id)}</span>}
    </>
  )
  return link ? <a className="user-cell" href={`#/users/${user.id}`}>{content}</a> : <span className="user-cell">{content}</span>
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <label className="field">
      <span className="field__label">{label}</span>
      {children}
      {hint && <span className="field__hint">{hint}</span>}
    </label>
  )
}

export function Tabs<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: [T, string][] }) {
  return (
    <div className="tabs" role="tablist">
      {items.map(([v, label]) => (
        <button key={v} type="button" role="tab" aria-selected={v === value} className={`tab ${v === value ? 'is-active' : ''}`} onClick={() => onChange(v)}>
          {label}
        </button>
      ))}
    </div>
  )
}

/* ---------------- Fenêtres ---------------- */

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null
    ref.current?.querySelector<HTMLElement>('input, textarea, select, button')?.focus()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      prev?.focus()
    }
  }, [onClose])
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'modal--wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <header className="modal__head">
          <h2>{title}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Fermer">✕</button>
        </header>
        <div className="modal__body">{children}</div>
      </div>
    </div>
  )
}

/**
 * Confirmation d'une action sensible : résumé, motif obligatoire (journalisé
 * dans l'audit), et pour les plus graves, saisie du pseudo pour confirmer.
 */
export function ConfirmAction({
  title, description, confirmLabel, danger, reasonLabel = 'Motif (journalisé dans l’audit)', requireReason = true,
  typeToConfirm, onConfirm, onClose, children,
}: {
  title: string; description: ReactNode; confirmLabel: string; danger?: boolean; reasonLabel?: string
  requireReason?: boolean; typeToConfirm?: string; onConfirm: (reason: string) => Promise<unknown>; onClose: () => void
  children?: ReactNode
}) {
  const [reason, setReason] = useState('')
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const toast = useToast()
  const ok = (!requireReason || reason.trim().length >= 3) && (!typeToConfirm || typed.trim() === typeToConfirm)
  return (
    <Modal title={title} onClose={onClose}>
      <form
        onSubmit={async (e) => {
          e.preventDefault()
          if (!ok || busy) return
          setBusy(true)
          setError(null)
          try {
            await onConfirm(reason.trim())
            toast('Action effectuée et journalisée.')
            onClose()
          } catch (err) {
            setError(err)
          } finally {
            setBusy(false)
          }
        }}
      >
        <div className="confirm__desc">{description}</div>
        {children}
        {requireReason && (
          <Field label={reasonLabel}>
            <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={500} required />
          </Field>
        )}
        {typeToConfirm && (
          <Field label={`Tapez « ${typeToConfirm} » pour confirmer`}>
            <input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
          </Field>
        )}
        <ErrorLine error={error} />
        <div className="modal__actions">
          <Button kind="ghost" onClick={onClose}>Annuler</Button>
          <Button type="submit" kind={danger ? 'danger' : 'primary'} disabled={!ok || busy}>{busy ? 'Envoi…' : confirmLabel}</Button>
        </div>
      </form>
    </Modal>
  )
}

export function CopyText({ value }: { value: string }) {
  const [done, setDone] = useState(false)
  return (
    <button type="button" className="copy" onClick={() => navigator.clipboard.writeText(value).then(() => { setDone(true); setTimeout(() => setDone(false), 1500) })}>
      <code>{value}</code> <span className="muted">{done ? 'copié' : 'copier'}</span>
    </button>
  )
}

export function Pager({ page, size, total, onPage }: { page: number; size: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / size))
  return (
    <div className="pager">
      <span className="muted">{total} résultat{total > 1 ? 's' : ''} · page {page}/{pages}</span>
      <Button small kind="ghost" disabled={page <= 1} onClick={() => onPage(page - 1)}>Précédent</Button>
      <Button small kind="ghost" disabled={page >= pages} onClick={() => onPage(page + 1)}>Suivant</Button>
    </div>
  )
}
