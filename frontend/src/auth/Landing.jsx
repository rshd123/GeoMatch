import { useState } from 'react'
import { api } from '../relief/api'
import { saveSession } from '../session'

const ROLES = {
  customer: {
    title: 'I need help',
    label: 'Customer',
    icon: '🆘',
    text: 'Send a help message during a flood and follow what happens to it.',
  },
  manager: {
    title: 'Relief admin',
    label: 'Admin',
    icon: '🧭',
    text: 'See all requests on the map, assign volunteers and track resources.',
  },
}

function LoginForm({ role, onBack }) {
  const [form, setForm] = useState({ full_name: '', phone: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const info = ROLES[role]
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }))

  const submit = async (e) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const res = await api.login({ full_name: form.full_name.trim(), phone: form.phone.trim(), role })
      saveSession({ token: res.token, user: res.user })
    } catch (err) {
      setError(err.message || 'Something went wrong')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="auth-card" onSubmit={submit}>
      <button type="button" className="link back" onClick={onBack}>
        ← Back
      </button>
      <div className="auth-role">
        <span className="auth-icon">{info.icon}</span>
        <div>
          <h2>{info.label} login</h2>
          <p className="muted small-text">{info.text}</p>
        </div>
      </div>

      <label>
        Your name
        <input value={form.full_name} onChange={set('full_name')} required minLength={2} maxLength={100} autoComplete="name" />
      </label>
      <label>
        Mobile number
        <input
          type="tel"
          inputMode="tel"
          value={form.phone}
          onChange={set('phone')}
          required
          placeholder="98400 12345"
          autoComplete="tel"
        />
      </label>

      {error && <p className="warn">{error}</p>}
      <button className="btn wide" disabled={busy}>
        {busy ? 'Please wait…' : 'Continue'}
      </button>

      <p className="muted small-text center">
        {role === 'customer'
          ? 'First time? We create your account automatically. Use the same name and number next time.'
          : 'Admin accounts are created by an existing admin.'}
      </p>
    </form>
  )
}

// URL for each role: /user (customer) and /admin (manager)
export const ROLE_PATH = { customer: '/user', manager: '/admin' }

/**
 * role given (we are on /user or /admin): show that role's login only.
 * no role (we are on /): ask "Who are you?" and link to /user or /admin.
 */
export default function Landing({ role = null }) {
  return (
    <div className="landing">
      <header className="landing-head">
        <div className="brand">
          <span className="logo-dot" />
          <h1>GeoMatch</h1>
        </div>
        <p className="muted">Chennai flood relief: help requests matched to the nearest volunteer.</p>
      </header>

      {!role ? (
        <>
          <h2 className="landing-q">Who are you?</h2>
          <div className="role-choices">
            {Object.entries(ROLES).map(([key, r]) => (
              <a key={key} className="role-card" href={ROLE_PATH[key]}>
                <span className="auth-icon big">{r.icon}</span>
                <strong>{r.title}</strong>
                <span className="chip">{r.label}</span>
                <span className="muted small-text">{r.text}</span>
                <span className="muted small-text">localhost:5173{ROLE_PATH[key]}</span>
              </a>
            ))}
          </div>
        </>
      ) : (
        <LoginForm role={role} onBack={() => window.location.assign('/')} />
      )}
    </div>
  )
}
