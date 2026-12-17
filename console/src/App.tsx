import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { auth, getToken, onSessionLost, rpc, setToken } from './api'
import { Login } from './Login'
import { Badge, Loading, MeContext, ToastHost, type Me } from './ui'
import { Overview } from './pages/Overview'
import { LiveActivity } from './pages/LiveActivity'
import { Users, UserDetail } from './pages/Users'
import { Roles } from './pages/Roles'
import { Economy } from './pages/Economy'
import { Trophies } from './pages/Trophies'
import { Items } from './pages/Items'
import { Reports } from './pages/Reports'
import { Logs } from './pages/Logs'
import { Monitoring } from './pages/Monitoring'
import { Audit } from './pages/Audit'
import { Settings } from './pages/Settings'

type Route = { path: string; label: string; perms: string[]; icon: string; render: (arg?: string) => ReactNode }

const ROUTES: Route[] = [
  { path: 'overview', label: 'Overview', perms: ['overview.view'], icon: 'M3 13h7V3H3zM14 21h7V11h-7zM3 21h7v-5H3zM14 7h7V3h-7z', render: () => <Overview /> },
  { path: 'live', label: 'Live Activity', perms: ['live.view'], icon: 'M3 12h4l3-8 4 16 3-8h4', render: () => <LiveActivity /> },
  { path: 'users', label: 'Users', perms: ['users.view'], icon: 'M16 19c0-2.8-2.7-4.5-6-4.5S4 16.2 4 19M10 11.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7M17 11a3 3 0 0 0 0-6M20 19c0-2-1.2-3.4-3-4', render: (id) => (id ? <UserDetail id={id} /> : <Users />) },
  { path: 'roles', label: 'Roles & Permissions', perms: ['roles.manage', 'admins.manage'], icon: 'M12 3 4.5 6v5.5c0 4.6 3.2 8.2 7.5 9.5 4.3-1.3 7.5-4.9 7.5-9.5V6zM9 12l2 2 4-4', render: () => <Roles /> },
  { path: 'economy', label: 'Economy', perms: ['economy.view'], icon: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M15 8.5c-.6-.9-1.7-1.5-3-1.5-1.9 0-3 1-3 2.3 0 3 6 1.7 6 4.6 0 1.3-1.2 2.4-3 2.4-1.4 0-2.5-.6-3.1-1.6M12 5v2M12 17v2', render: () => <Economy /> },
  { path: 'trophies', label: 'Trophies', perms: ['trophies.view'], icon: 'M8 20h8M12 16v4M7 4h10v5a5 5 0 0 1-10 0zM7 6H4.5a2.5 2.5 0 0 0 2.6 3.6M17 6h2.5a2.5 2.5 0 0 1-2.6 3.6', render: () => <Trophies /> },
  { path: 'badges', label: 'Badges', perms: ['badges.manage', 'store.view'], icon: 'm12 3 2.6 5.6 6 .7-4.5 4.1 1.2 6L12 16.4l-5.3 3 1.2-6-4.5-4.1 6-.7z', render: () => <Items mode="badges" /> },
  { path: 'store', label: 'Store', perms: ['store.view', 'store.manage'], icon: 'M4 7h16l-1.5 12h-13zM9 7V5a3 3 0 0 1 6 0v2', render: () => <Items mode="store" /> },
  { path: 'reports', label: 'Reports', perms: ['reports.view'], icon: 'M5 21V4M5 4h11l-2 4 2 4H5', render: () => <Reports /> },
  { path: 'logs', label: 'Logs', perms: ['logs.view'], icon: 'M4 5h16M4 10h16M4 15h10M4 20h7', render: () => <Logs /> },
  { path: 'monitoring', label: 'Monitoring', perms: ['monitoring.view'], icon: 'M3 4h18v12H3zM8 20h8M12 16v4M6 12l3-3 3 2 5-5', render: () => <Monitoring /> },
  { path: 'audit', label: 'Audit', perms: ['audit.view'], icon: 'M9 4h6l1 2h3v15H5V6h3zM9 12l2 2 4-4', render: () => <Audit /> },
  { path: 'settings', label: 'Settings', perms: ['settings.view'], icon: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.9 1.2V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-2.9-1.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.7 1.7 0 0 0 3 14H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.2-2.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.7 1.7 0 0 0 10 3V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 2.9 1.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1A1.7 1.7 0 0 0 21 10h.1a2 2 0 1 1 0 4H21a1.7 1.7 0 0 0-1.6 1', render: () => <Settings /> },
]

function useHash() {
  const [hash, setHash] = useState(() => window.location.hash)
  useEffect(() => {
    const on = () => setHash(window.location.hash)
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  return hash.replace(/^#\/?/, '')
}

const IDLE_MS = 15 * 60_000

export function App() {
  const [me, setMe] = useState<Me | null>(null)
  const [checking, setChecking] = useState(!!getToken())
  const [notice, setNotice] = useState<string | null>(null)
  // Change à chaque échec : l'écran de connexion repart de zéro.
  const [attempt, setAttempt] = useState(0)

  const loadMe = useCallback(() => {
    if (!getToken()) {
      setChecking(false)
      return
    }
    rpc<Me>('me')
      .then(setMe)
      .catch(() => {
        setToken(null)
        setNotice('La console n’a pas pu s’ouvrir (erreur serveur). Reconnectez-vous ; si cela recommence, consultez les journaux de la fonction admin-api.')
        setAttempt((n) => n + 1)
      })
      .finally(() => setChecking(false))
  }, [])

  useEffect(loadMe, [loadMe])
  useEffect(() => onSessionLost(() => {
    setMe(null)
    setNotice('Session expirée ou fermée. Reconnectez-vous.')
  }), [])

  const logout = useCallback(async (why?: string) => {
    await auth.logout()
    setToken(null)
    setMe(null)
    if (why) setNotice(why)
  }, [])

  // Déconnexion après 15 minutes sans interaction (la base applique la même
  // règle de son côté : le flux temps réel ne prolonge pas la session).
  useEffect(() => {
    if (!me) return
    let last = Date.now()
    const bump = () => (last = Date.now())
    const events = ['mousedown', 'keydown', 'wheel', 'touchstart']
    events.forEach((e) => window.addEventListener(e, bump, { passive: true }))
    const t = setInterval(() => {
      if (Date.now() - last > IDLE_MS) void logout('Déconnecté après 15 minutes d’inactivité.')
    }, 15_000)
    return () => {
      events.forEach((e) => window.removeEventListener(e, bump))
      clearInterval(t)
    }
  }, [me, logout])

  if (checking) return <Loading label="Vérification de la session…" />
  if (!me) return <Login key={attempt} notice={notice} onDone={() => { setNotice(null); setChecking(true); loadMe() }} />
  return (
    <MeContext.Provider value={me}>
      <ToastHost>
        <Shell me={me} onLogout={() => void logout()} />
      </ToastHost>
    </MeContext.Provider>
  )
}

function Shell({ me, onLogout }: { me: Me; onLogout: () => void }) {
  const hash = useHash()
  const [section, arg] = hash.split('/')
  const allowed = ROUTES.filter((r) => me.super || r.perms.some((p) => me.permissions.includes(p)))
  const route = allowed.find((r) => r.path === section) ?? allowed[0]
  const [navOpen, setNavOpen] = useState(false)
  useEffect(() => setNavOpen(false), [hash])
  useEffect(() => {
    document.title = `${route?.label ?? 'Console'} · Gaming Hub Console`
  }, [route])

  return (
    <div className={`shell ${navOpen ? 'nav-open' : ''}`}>
      <aside className="sidebar">
        <div className="brand">
          <img src="./symbol.png" alt="" width={26} height={26} />
          <div>
            <strong>Gaming Hub</strong>
            <span>Developer Console</span>
          </div>
        </div>
        <nav aria-label="Sections">
          {allowed.map((r) => (
            <a key={r.path} href={`#/${r.path}`} className={`nav-item ${route?.path === r.path ? 'is-active' : ''}`} aria-current={route?.path === r.path ? 'page' : undefined}>
              <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d={r.icon} /></svg>
              {r.label}
            </a>
          ))}
        </nav>
        <div className="sidebar__foot">
          <div className="whoami">
            <strong>{me.name}</strong>
            <span className="muted">{me.email}</span>
            <Badge tone="accent">{me.role_name}</Badge>
          </div>
          <button type="button" className="btn btn--ghost btn--sm" onClick={onLogout}>Se déconnecter</button>
          <p className="privacy-note">Aucun rôle, Super Admin compris, n’a accès au contenu des conversations, aux images ni aux fichiers des joueurs.</p>
        </div>
      </aside>
      <div className="main">
        <div className="topbar">
          <button type="button" className="icon-btn nav-toggle" onClick={() => setNavOpen((v) => !v)} aria-label="Menu">☰</button>
          <span className="muted">{route?.label}</span>
        </div>
        <main className="content">{route ? route.render(arg) : <p className="pad">Aucune section n’est accessible avec votre rôle.</p>}</main>
      </div>
    </div>
  )
}
