import { useCallback, useEffect, useState } from 'react'
import { api } from '../relief/api'
import { NEED_ICON, timeAgo } from '../relief/format'
import NearbyMap from './NearbyMap'

const POLL_MS = 10000

/** Plain-language status of one message, for the person who sent it */
const statusOf = (m) => {
  if (m.outcome === 'pending') {
    return { tone: 'waiting', title: 'Received', text: 'Your message is saved. The relief team will start working on it shortly.' }
  }
  if (m.outcome === 'ignored') {
    return { tone: 'closed', title: 'Not a help request', text: 'This did not look like a request for help, so no volunteer was sent.' }
  }
  if (m.outcome === 'update') {
    if (!m.request_id) return { tone: 'closed', title: 'Update sent', text: 'Passed to the relief team. It did not match any open request.' }
    return m.update_confirmed
      ? { tone: 'done', title: 'Update confirmed', text: 'The relief team confirmed your update and closed the request.' }
      : { tone: 'waiting', title: 'Update sent', text: 'The relief team will confirm it shortly.' }
  }
  const s = m.effective_status
  const dup = m.outcome === 'duplicate' ? ' (someone else reported this too; we joined the reports)' : ''
  if (s === 'assigned' && m.assignment_status === 'active') {
    return {
      tone: 'onway',
      title: 'Help is on the way',
      text: `${m.volunteer_name} is coming${m.volunteer_distance_km ? ` (about ${m.volunteer_distance_km} km away)` : ''}${dup}.`,
    }
  }
  if (s === 'done') return { tone: 'done', title: 'Completed', text: 'The relief team marked this as done. Stay safe.' }
  if (s === 'cancelled') return { tone: 'closed', title: 'Closed', text: 'This request was closed by the relief team.' }
  if (!m.area) {
    return { tone: 'waiting', title: 'Received', text: 'We could not tell where you are. Please send another message with your area name.' }
  }
  return { tone: 'waiting', title: 'Received', text: `We are finding the nearest volunteer who can help${dup}.` }
}

function SentNotice({ result }) {
  if (!result) return null
  if (result.type === 'pending') {
    return (
      <p className="notice ok-box">
        <strong>✓ Your message was received.</strong> The relief team will start working on it shortly. Its status
        below updates automatically.
      </p>
    )
  }
  if (result.type === 'ignored') {
    return (
      <p className="notice warn-box">
        This doesn’t look like a request for help. If you need help, say where you are, how many people, and what
        you need.
      </p>
    )
  }
  if (result.type === 'update') {
    return <p className="notice ok-box">Thanks. Your update was passed to the relief team.</p>
  }
  const r = result.request
  const a = result.assignment
  return (
    <div className="notice ok-box">
      <strong>✓ Your request was received.</strong>
      {a && (
        <div>
          🚤 <strong>{a.volunteer.name}</strong> has been assigned and is about {a.volunteer.distance_km} km away.
        </div>
      )}
      {!a && !result.duplicate?.is_duplicate && r?.area && <div>We are finding the nearest volunteer who can help.</div>}
      {result.duplicate?.is_duplicate && <div>Someone already reported this. We joined your message to that report.</div>}
      {!r?.area && (
        <div className="warn">
          We couldn’t tell where you are. Please send another message with your area name (for example “Velachery”).
        </div>
      )}
    </div>
  )
}

export default function CustomerView({ user, onLogout }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [last, setLast] = useState(null)
  const [mine, setMine] = useState(null) // my messages
  const [sentCount, setSentCount] = useState(0) // refreshes the nearby map after each message

  const load = useCallback(async () => {
    try {
      setMine((await api.myMessages()).messages)
    } catch (e) {
      setError(e.message)
    }
  }, [])

  useEffect(() => {
    load()
    const id = setInterval(load, POLL_MS)
    return () => clearInterval(id)
  }, [load])

  const send = async (e) => {
    e.preventDefault()
    if (!text.trim() || busy) return
    setBusy(true)
    setError(null)
    try {
      const r = await api.sendMessage(text)
      setLast(r)
      setText('')
      setSentCount((n) => n + 1)
      load()
    } catch (err) {
      setError(err.message || 'Could not send. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="customer-page">
      <header className="topbar">
        <div className="brand">
          <span className="logo-dot" />
          <h1>GeoMatch</h1>
          <span className="subtitle">Flood help</span>
        </div>
        <div className="user-box">
          <span className="muted">{user.full_name}</span>
          <button className="btn secondary small" onClick={onLogout}>
            Log out
          </button>
        </div>
      </header>

      <main className="customer-main">
        <form className="help-card" onSubmit={send}>
          <h2>🆘 Ask for help</h2>
          <p className="muted small-text">
            Say <strong>where you are</strong> (area and street), <strong>how many people</strong>, and{' '}
            <strong>what you need</strong>. Mention anyone pregnant, elderly, a baby, or with a medical need.
          </p>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={4}
            maxLength={2000}
            placeholder="e.g. We are stuck at Vijaya Nagar 3rd Street, Velachery. 5 of us, including a pregnant lady. Water is up to our waist."
          />
          <div className="row">
            <button className="btn" disabled={busy || !text.trim()}>
              {busy ? 'Sending…' : 'Send message'}
            </button>
            <span className="muted small-text">{text.length}/2000</span>
          </div>
          {error && <p className="warn">{error}</p>}
          <SentNotice result={last} />
          {!user.phone && (
            <p className="muted small-text">Tip: include a phone number in your message so volunteers can call you.</p>
          )}
        </form>

        <NearbyMap refreshKey={sentCount} />

        <section className="my-requests">
          <h2>My messages</h2>
          {mine === null && <p className="muted">Loading…</p>}
          {mine?.length === 0 && <p className="muted">You haven’t sent any messages yet.</p>}
          <ul>
            {(mine || []).map((m) => {
              const st = statusOf(m)
              return (
                <li key={m.id} className={`my-req tone-${st.tone}`}>
                  <div className="my-req-head">
                    <span className={`status-pill tone-${st.tone}`}>{st.title}</span>
                    <span className="muted small-text">{timeAgo(m.created_at)}</span>
                  </div>
                  <q>{m.raw_message}</q>
                  <div className="small-text">{st.text}</div>
                  {m.request_id && m.outcome !== 'update' && (
                    <div className="muted small-text">
                      {NEED_ICON[m.need_type] || ''} {m.need_type || 'need unclear'}
                      {m.area ? ` · ${m.area}` : ' · location unclear'}
                      {m.people_count ? ` · ${m.people_count} people` : ''} · request #{m.duplicate_of || m.request_id}
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        </section>
      </main>
    </div>
  )
}
