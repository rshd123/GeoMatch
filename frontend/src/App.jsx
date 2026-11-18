import { useEffect, useState } from 'react'
import Landing from './auth/Landing'
import CustomerView from './customer/CustomerView'
import ReliefView from './relief/ReliefView'
import DriversView from './drivers/DriversView'
import { api } from './relief/api'
import { clearSession, getSession, saveSession } from './session'

// Each member has their own URL:
//   /user   customer: send help messages, see own messages + nearby riders
//   /admin  relief admin: dashboard (and /admin#drivers for the live drivers map)
//   /       "Who are you?" with links to the two
const pathRole = () => {
  const p = window.location.pathname.replace(/\/+$/, '')
  if (p === '/user') return 'customer'
  if (p === '/admin') return 'manager'
  return null
}

const fromHash = () => (window.location.hash === '#drivers' ? 'drivers' : 'relief')

export default function App() {
  const role = pathRole()
  const [session, setSession] = useState(getSession)
  const [checked, setChecked] = useState(false)
  const [view, setView] = useState(fromHash)

  // follow logins / logouts (including automatic logout when a token expires)
  useEffect(() => {
    const onAuth = () => setSession(getSession())
    const onHash = () => setView(fromHash())
    window.addEventListener('auth:change', onAuth)
    window.addEventListener('hashchange', onHash)
    return () => {
      window.removeEventListener('auth:change', onAuth)
      window.removeEventListener('hashchange', onHash)
    }
  }, [])

  // on page load, ask the server who this token belongs to. The role shown is always the
  // server's answer, never the copy saved in the browser.
  useEffect(() => {
    const stored = getSession()
    if (!stored) {
      setChecked(true)
      return
    }
    api
      .me()
      .then(({ user }) => saveSession({ token: stored.token, user }))
      .catch(() => clearSession())
      .finally(() => setChecked(true))
    // only on first load; later changes come through 'auth:change'
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (!checked) return <div className="landing"><p className="muted">Loading…</p></div>

  // "/": choose customer or admin
  if (!role) return <Landing />

  // nobody logged in here, or a different role is logged in: show THIS URL's login only
  if (!session || session.user.role !== role) return <Landing role={role} />

  const logout = () => clearSession() // stays on the same URL and shows its login again

  if (role === 'customer') return <CustomerView user={session.user} onLogout={logout} />

  // admin (manager)
  const nav = (
    <>
      <nav className="view-nav" aria-label="Views">
        <a href="#relief" className={view === 'relief' ? 'active' : ''}>
          Flood relief
        </a>
        <a href="#drivers" className={view === 'drivers' ? 'active' : ''}>
          Live drivers
        </a>
      </nav>
      <button className="btn secondary small logout" onClick={logout} title={session.user.full_name}>
        Log out
      </button>
    </>
  )
  return view === 'drivers' ? <DriversView nav={nav} /> : <ReliefView nav={nav} />
}
