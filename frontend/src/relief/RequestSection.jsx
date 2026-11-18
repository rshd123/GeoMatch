import { useCallback, useEffect, useState } from 'react'
import { api } from './api'
import Timeline from './Timeline'
import { NEED_ICON, RESOURCE_ICON, RISK_COLOR, SPECIAL_LABEL, peopleText, priorityColor, priorityOf } from './format'

const POLL_MS = 4000

// Parts of the priority score (max points each), matching relief_priority_breakdown() in SQL
const BREAKDOWN = [
  { key: 'urgency', label: 'Urgency', max: 40 },
  { key: 'special_needs', label: 'Special needs', max: 20 },
  { key: 'people', label: 'People', max: 15 },
  { key: 'flood_risk', label: 'Flood risk', max: 15 },
  { key: 'waiting', label: 'Waiting time', max: 10 },
]

const stockText = (available) =>
  Object.entries(available)
    .map(([type, qty]) => `${RESOURCE_ICON[type] || type} ${qty}`)
    .join('  ')

/**
 * Everything about one request, inside the workflow card: details, actions (assign / complete /
 * unassign / resolve / cancel), priority, merged duplicates and the timeline. Live: reloads every 4 s.
 *
 * @param {number}   requestId
 * @param {function} onChanged   called after an action, so the map and lists refresh
 * @param {function} onLoaded    receives the loaded detail (the card uses it for the header)
 */
export default function RequestSection({ requestId, onChanged, onLoaded }) {
  const [detail, setDetail] = useState(null)
  const [timeline, setTimeline] = useState([])
  const [cands, setCands] = useState(null)
  const [busy, setBusy] = useState(null)
  const [error, setError] = useState(null)
  const [shortages, setShortages] = useState([])

  const load = useCallback(async () => {
    try {
      const [d, tl] = await Promise.all([api.request(requestId), api.timeline(requestId)])
      setDetail(d)
      setTimeline(tl.timeline)
      onLoaded?.(d)
      setCands(d.request.status === 'new' && d.request.lat != null ? await api.candidates(requestId) : null)
      setError(null)
    } catch (e) {
      setError(e.message || 'Failed to load')
    }
  }, [requestId]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setShortages([])
    load()
    const id = setInterval(load, POLL_MS)
    return () => clearInterval(id)
  }, [load])

  const run = async (label, fn) => {
    setBusy(label)
    setError(null)
    try {
      await fn()
      await load()
      onChanged?.()
    } catch (e) {
      setError(e.message || 'Failed')
    } finally {
      setBusy(null)
    }
  }

  if (!detail) return <p className="muted">{error || 'Loading…'}</p>

  const r = detail.request
  const p = priorityOf(r)
  const a = detail.assignment

  return (
    <div className="request-section">
      <div className="wf-request">
        <div className="prio" style={{ borderColor: priorityColor(p), color: priorityColor(p) }} title="Priority">
          {p.toFixed(0)}
        </div>
        <div className="wf-request-main">
          <strong>
            {NEED_ICON[r.need_type]} Request #{r.id} · {r.area || 'location unknown'}
          </strong>
          <span className={`status-pill tone-${r.status === 'assigned' ? 'onway' : r.status === 'done' ? 'done' : r.status === 'new' ? 'waiting' : 'closed'}`}>
            {r.status}
          </span>
        </div>
      </div>

      <dl className="fields">
        <dt>Need</dt>
        <dd>{r.need_type}</dd>
        <dt>People</dt>
        <dd>
          {peopleText(r)}
          {r.people_is_estimate ? ' (estimate)' : ''}
        </dd>
        <dt>Where</dt>
        <dd>{r.address_text || '-'}</dd>
        <dt>Location</dt>
        <dd className={r.lat == null ? 'warn' : ''}>{r.location_note}</dd>
        <dt>Flood risk</dt>
        <dd style={{ color: RISK_COLOR[r.flood_risk] }}>{r.flood_risk}</dd>
        {r.special_needs.length > 0 && (
          <>
            <dt>Special</dt>
            <dd>
              {r.special_needs.map((s) => (
                <span key={s} className="chip chip-special">
                  {SPECIAL_LABEL[s] || s}
                </span>
              ))}
            </dd>
          </>
        )}
        {r.summary && (
          <>
            <dt>AI summary</dt>
            <dd className="muted">{r.summary}</dd>
          </>
        )}
      </dl>

      {/* ---------- actions ---------- */}
      {a && (
        <>
          <h3>Assignment ({a.status})</h3>
          <div className={`assign-card ${a.status}`}>
            <strong>{a.volunteer_name}</strong> · {(Number(a.distance_m) / 1000).toFixed(1)} km
            <div className="small-text">
              Reserved:{' '}
              {a.reserved.map((x) => `${RESOURCE_ICON[x.resource_type]} ${x.resource_type.replace('_', ' ')} ×${x.quantity}`).join(', ') ||
                'none'}
            </div>
            {a.explanation && <p className="explanation">💬 {a.explanation}</p>}
            {a.status === 'active' && (
              <div className="row">
                <button className="btn small" disabled={busy !== null} onClick={() => run('complete', () => api.complete(a.id))}>
                  {busy === 'complete' ? '…' : '✓ Completed'}
                </button>
                <button className="btn secondary small" disabled={busy !== null} onClick={() => run('unassign', () => api.cancel(a.id))}>
                  {busy === 'unassign' ? '…' : 'Unassign'}
                </button>
              </div>
            )}
          </div>
        </>
      )}

      {r.status === 'new' && (
        <>
          <h3>Assign a volunteer</h3>
          {r.lat == null && <p className="warn">No location yet: call the customer back to confirm the area before assigning.</p>}
          {cands && cands.candidates.length === 0 && (
            <p className="warn">No free volunteer with a suitable resource within {cands.radius_m / 1000} km (coverage gap).</p>
          )}
          {cands && cands.candidates.length > 0 && (
            <>
              <p className="muted small-text">Searched within {cands.radius_m / 1000} km · best match first</p>
              <ul className="cand-list">
                {cands.candidates.map((c, i) => (
                  <li key={c.id}>
                    <div>
                      <strong>
                        {i === 0 ? '★ ' : ''}
                        {c.name}
                      </strong>
                      <div className="muted small-text">{c.reasons.join(' · ')}</div>
                      <div className="small-text">{stockText(c.available)}</div>
                    </div>
                    <button
                      className={`btn small ${i === 0 ? '' : 'secondary'}`}
                      disabled={busy !== null}
                      onClick={() =>
                        run('assign', async () => {
                          const res = await api.assign(r.id, c.id)
                          setShortages(res.reserved.filter((x) => x.short_by > 0))
                        })
                      }
                    >
                      {busy === 'assign' ? '…' : 'Assign'}
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
          <div className="row">
            <button className="btn secondary small" disabled={busy !== null} onClick={() => run('done', () => api.setStatus(r.id, 'done'))}>
              Mark resolved
            </button>
            <button className="btn danger small" disabled={busy !== null} onClick={() => run('cancel', () => api.setStatus(r.id, 'cancelled'))}>
              Cancel request
            </button>
          </div>
        </>
      )}
      {shortages.length > 0 && (
        <p className="warn small-text">Not enough stock: short by {shortages.map((x) => `${x.short_by} ${x.resource_type}`).join(', ')}</p>
      )}
      {error && <p className="warn">{error}</p>}

      {/* ---------- why / history ---------- */}
      <h3>Why this priority</h3>
      <div className="breakdown">
        {BREAKDOWN.map((b) => {
          const v = Number(r.priority_breakdown?.[b.key] || 0)
          return (
            <div key={b.key} className="bar-row">
              <span>{b.label}</span>
              <div className="bar">
                <div style={{ width: `${(v / b.max) * 100}%` }} />
              </div>
              <span className="num">
                {v.toFixed(0)}/{b.max}
              </span>
            </div>
          )
        })}
      </div>

      {detail.duplicates.length > 0 && (
        <>
          <h3>🔁 Merged duplicates ({detail.duplicates.length})</h3>
          <ul className="dup-list">
            {detail.duplicates.map((d) => (
              <li key={d.id}>
                <q>{d.raw_message}</q>
                <div className="muted small-text">{d.duplicate_reason}</div>
              </li>
            ))}
          </ul>
        </>
      )}

      <h3>Workflow</h3>
      <Timeline events={timeline} />
    </div>
  )
}
