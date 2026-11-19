import { useEffect, useState } from 'react'
import { api } from './api'
import Timeline from './Timeline'
import RequestSection from './RequestSection'
import { timeAgo } from './format'

const CARD_POLL_MS = 4000

export const OUTCOME = {
  pending: { label: 'Waiting', cls: 'chip-fallback' },
  request: { label: 'New request', cls: 'chip-ai' },
  duplicate: { label: 'Duplicate (merged)', cls: 'chip-dup' },
  update: { label: 'Status update', cls: 'chip-assigned' },
  ignored: { label: 'Not a help request', cls: 'chip-fallback' },
}

/** Short status line for a message, from the admin's point of view */
const progress = (m) => {
  if (m.outcome === 'pending') return '⏸ Waiting: processed after “Simulate heavy rain” starts'
  if (m.outcome === 'ignored') return 'No action needed'
  if (m.outcome === 'update') {
    if (!m.update_request_id && !m.request_id) return 'Not linked to any open request'
    return m.update_confirmed ? 'Confirmed by admin' : 'Waiting for admin to confirm'
  }
  if (m.effective_status === 'assigned') return `🚤 ${m.volunteer_name} on the way${m.volunteer_distance_km ? ` (${m.volunteer_distance_km} km)` : ''}`
  if (m.effective_status === 'done') return '✅ Completed'
  if (m.effective_status === 'cancelled') return 'Cancelled'
  return '⏳ Waiting for a volunteer'
}

/** All incoming customer messages; click one to see its workflow */
export function MessagesPanel({ messages, onOpen }) {
  return (
    <section className="pad">
      <h2>Customer messages</h2>
      {messages.length === 0 && <p className="muted">No messages yet. They appear here as soon as a customer sends one.</p>}
      <ul className="msg-list">
        {messages.map((m) => (
          <li key={m.id} onClick={() => onOpen(m.id)} title="Open the workflow">
            <div className="msg-head">
              <strong>{m.customer_name || 'Sample data'}</strong>
              <span className={`chip ${OUTCOME[m.outcome].cls}`}>{OUTCOME[m.outcome].label}</span>
              <span className="muted small-text">{timeAgo(m.created_at)}</span>
            </div>
            <q>{m.raw_message}</q>
            <div className="small-text muted">
              {m.request_id ? `#${m.duplicate_of || m.request_id}${m.area ? ` · ${m.area}` : ''} · ` : ''}
              {progress(m)}
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}

/**
 * The workflow card: the ONE place to see and act on a message / request.
 * Open it with a messageId (from Messages / Updates) or a requestId (from a map pin).
 * Shows: customer + message -> request details -> actions -> priority -> duplicates -> timeline.
 * Live: reloads every few seconds while open.
 */
export function WorkflowCard({ messageId, requestId, onClose, onChanged }) {
  const [msgData, setMsgData] = useState(null) // from /messages/:id (when opened from a message)
  const [reqHeader, setReqHeader] = useState(null) // from /requests/:id (when opened from a pin)
  const [error, setError] = useState(null)

  // message mode: load the message (+ which request it belongs to), keep it live
  useEffect(() => {
    if (!messageId) return
    let alive = true
    const load = () =>
      api
        .message(messageId)
        .then((d) => alive && (setMsgData(d), setError(null)))
        .catch((e) => alive && setError(e.message))
    load()
    const id = setInterval(load, CARD_POLL_MS)
    return () => {
      alive = false
      clearInterval(id)
    }
  }, [messageId])

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const m = msgData?.message
  const shownRequestId = messageId ? msgData?.request?.id : requestId
  // header: from the message, or (pin mode) from the request detail RequestSection loads
  const customer = m ? m.customer_name : reqHeader?.customer_name
  const phone = m ? m.customer_phone : reqHeader?.customer_phone
  const text = m ? m.raw_message : reqHeader?.request?.raw_message
  const when = m ? m.created_at : reqHeader?.request?.created_at
  const title = m ? `Message #${m.id}` : reqHeader?.message_id ? `Message #${reqHeader.message_id}` : `Request #${requestId}`

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="workflow-card" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Workflow">
        <button className="close" onClick={onClose} aria-label="Close">
          ×
        </button>
        {messageId && !msgData && <p className="muted">{error || 'Loading…'}</p>}

        {(m || reqHeader) && (
          <>
            <header>
              <h2>{title}</h2>
              {m && <span className={`chip ${OUTCOME[m.outcome].cls}`}>{OUTCOME[m.outcome].label}</span>}
            </header>
            <div className="wf-customer">
              <span>
                👤 <strong>{customer || 'Sample data'}</strong>
                {phone ? ` · ${phone}` : ''}
              </span>
              {when && <span className="muted small-text">{new Date(when).toLocaleString()}</span>}
            </div>
            {text && <blockquote>{text}</blockquote>}
          </>
        )}

        {m?.outcome === 'pending' && (
          <p className="muted">
            Saved, not processed yet. The AI will read it and assign a volunteer once “Simulate heavy rain” is started
            (messages are handled in the order they arrived).
          </p>
        )}
        {m?.outcome === 'ignored' && (
          <p className="muted">The AI read this as a warning, news or thanks, not a request for help, so no request was created.</p>
        )}
        {m?.outcome === 'update' && !msgData.request && (
          <p className="warn">This status update did not match any open request ({m.update_match_reason}).</p>
        )}
        {m?.outcome === 'update' && msgData.request && (
          <p className="muted small-text">This is a status update about the request below. Confirm it in the Updates tab.</p>
        )}
        {msgData?.duplicate_timeline?.length > 0 && (
          <>
            <h3>This message (before it was merged)</h3>
            <Timeline events={msgData.duplicate_timeline} />
            <p className="muted small-text">It was merged into the request below.</p>
          </>
        )}

        {shownRequestId && <RequestSection requestId={shownRequestId} onChanged={onChanged} onLoaded={setReqHeader} />}
      </div>
    </div>
  )
}
