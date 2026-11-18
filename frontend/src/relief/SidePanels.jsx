import { useState } from 'react'
import { api } from './api'
import { RESOURCE_ICON, RESOURCE_LABEL, timeAgo } from './format'

const TYPES = ['boat', 'medical_kit', 'food_packets', 'drinking_water', 'vehicle']

export function ResourcePanel({ resources }) {
  if (!resources) return <p className="muted pad">Loading…</p>
  return (
    <section className="pad">
      <h2>Resource availability</h2>
      <div className="res-grid">
        {TYPES.map((t) => {
          const tot = resources.totals[t] || { total: 0, reserved: 0, available: 0 }
          const pct = tot.total ? (tot.reserved / tot.total) * 100 : 0
          return (
            <div key={t} className="res-card">
              <div className="res-head">
                <span>
                  {RESOURCE_ICON[t]} {RESOURCE_LABEL[t]}
                </span>
                <strong>{tot.available}</strong>
              </div>
              <div className="bar">
                <div style={{ width: `${pct}%` }} />
              </div>
              <div className="muted small-text">
                {tot.reserved} reserved of {tot.total}
              </div>
            </div>
          )
        })}
      </div>

      <h3>⚠ Low stock</h3>
      {resources.low_stock.length === 0 ? (
        <p className="muted">Nothing low.</p>
      ) : (
        <ul className="plain-list">
          {resources.low_stock.map((r) => (
            <li key={r.id}>
              {RESOURCE_ICON[r.resource_type]} <strong>{r.holder}</strong>
              <span className="muted"> ({r.area})</span>: {r.available} {RESOURCE_LABEL[r.resource_type].toLowerCase()}{' '}
              left
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

export function UpdatesPanel({ updates, onChanged, onOpen, onOpenMessage }) {
  const [busy, setBusy] = useState(null)
  const [error, setError] = useState(null)

  const confirm = async (id) => {
    setBusy(id)
    setError(null)
    try {
      await api.confirmUpdate(id)
      onChanged()
    } catch (e) {
      setError(e.message || 'Failed')
    } finally {
      setBusy(null)
    }
  }

  return (
    <section className="pad">
      <h2>Status updates</h2>
      <p className="muted small-text">
        Messages like “they were rescued”. Never closed automatically: a coordinator confirms.
      </p>
      {updates.length === 0 && <p className="muted">No updates yet.</p>}
      <ul className="plain-list">
        {updates.map((u) => (
          <li key={u.id} className={`${u.is_confirmed ? 'confirmed' : ''} clickable`}>
            <q
              onClick={() => u.message_id && onOpenMessage(u.message_id)}
              title={u.message_id ? 'Open the workflow' : undefined}
            >
              {u.raw_message}
            </q>
            <div className="small-text muted">
              {timeAgo(u.created_at)} ·{' '}
              {u.request_id ? (
                <>
                  about{' '}
                  <button className="link" onClick={() => onOpen(u.request_id)}>
                    #{u.request_id}
                  </button>{' '}
                  {u.area ? `(${u.area}, ${u.request_status})` : ''}
                </>
              ) : (
                'no matching request'
              )}
            </div>
            {u.match_reason && <div className="small-text muted">{u.match_reason}</div>}
            {!u.is_confirmed && u.request_id && u.request_status !== 'done' && (
              <button className="btn small" disabled={busy !== null} onClick={() => confirm(u.id)}>
                {busy === u.id ? '…' : 'Confirm & close request'}
              </button>
            )}
            {u.is_confirmed && <span className="chip chip-assigned">confirmed</span>}
            {u.message_id && (
              <button className="link small-text wf-link" onClick={() => onOpenMessage(u.message_id)}>
                View workflow →
              </button>
            )}
          </li>
        ))}
      </ul>
      {error && <p className="warn">{error}</p>}
    </section>
  )
}
