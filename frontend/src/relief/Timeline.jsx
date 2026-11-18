import { NEED_ICON, RESOURCE_ICON, RISK_COLOR, SPECIAL_LABEL } from './format'

const time = (iso) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })

const reservedText = (list = []) =>
  list.map((r) => `${RESOURCE_ICON[r.resource_type] || ''} ${r.resource_type.replace('_', ' ')} ×${r.quantity}`).join(', ')

/** One timeline step → icon, title, body */
function describe(e) {
  const d = e.detail || {}
  switch (e.event) {
    case 'received':
      return { icon: '📩', title: `Message received from ${d.from || 'customer'}`, body: d.message && <q>{d.message}</q> }
    case 'parsed':
      return {
        icon: d.by === 'llm' ? '🤖' : '🔤',
        title: d.by === 'llm' ? `Read by AI${d.model ? ` (${d.model.split('/').pop()})` : ''}` : 'Read by keyword fallback (AI unavailable)',
        body: (
          <>
            <div>
              {NEED_ICON[d.need] || ''} <strong>{d.need}</strong> · {d.people ? `${d.people_is_estimate ? '~' : ''}${d.people} people` : 'people unknown'}
              {' · '}urgency {d.urgency}/5
            </div>
            <div>
              📍 {d.area || 'area not found'}
              {d.address ? `, ${d.address}` : ''}
            </div>
            {d.special_needs?.length > 0 && <div>Special: {d.special_needs.map((s) => SPECIAL_LABEL[s] || s).join(', ')}</div>}
            {d.summary && <div className="muted">“{d.summary}”</div>}
            {d.ai_error && <div className="warn">{d.ai_error}</div>}
          </>
        ),
      }
    case 'located':
      return {
        icon: '🗺️',
        title: 'Located and prioritised',
        body: (
          <>
            <div>{d.note}</div>
            <div>
              Flood risk: <strong style={{ color: RISK_COLOR[d.flood_risk] }}>{d.flood_risk}</strong> · priority{' '}
              <strong>{Number(d.priority?.total || 0).toFixed(0)}</strong>/100
              <span className="muted">
                {' '}
                (urgency {d.priority?.urgency}, special {d.priority?.special_needs}, people {d.priority?.people}, flood {d.priority?.flood_risk})
              </span>
            </div>
          </>
        ),
      }
    case 'duplicate_check':
      if (d.is_duplicate) return { icon: '🔁', title: `Duplicate of request #${d.duplicate_of}: merged`, body: 'No second volunteer needed.' }
      return {
        icon: '✔️',
        title: 'Duplicate check: not a duplicate',
        body: d.compared?.length ? `Compared with ${d.compared.length} nearby request(s): ${d.compared.map((c) => `#${c.request_id} (${c.reason})`).join('; ')}` : 'No similar requests nearby.',
      }
    case 'duplicate_joined':
      return { icon: '🔁', title: `Another report was merged in (request #${d.from_request})`, body: d.message && <q>{d.message}</q> }
    case 'merged_into':
      return { icon: '🔁', title: `Merged into request #${d.request_id}` }
    case 'auto_assigned':
    case 'assigned':
      return {
        icon: e.event === 'auto_assigned' ? '⚡' : '👤',
        title: `${e.event === 'auto_assigned' ? 'AI automatically assigned' : 'Admin assigned'} ${d.volunteer} (${d.distance_km} km away)`,
        body: (
          <>
            {d.explanation && <div className="explanation">💬 {d.explanation}</div>}
            {d.reserved?.length > 0 && <div>Reserved: {reservedText(d.reserved)}</div>}
            {d.alternatives?.length > 0 && (
              <div className="muted">Other options: {d.alternatives.map((a) => `${a.name} ${a.distance_km} km`).join(', ')}</div>
            )}
          </>
        ),
      }
    case 'no_volunteer':
      return { icon: '⚠️', title: 'No volunteer could be assigned yet', body: d.reason, warn: true }
    case 'completed':
      return {
        icon: '✅',
        title: `Completed by ${d.volunteer || 'volunteer'}`,
        body: [d.used?.length ? `Used: ${d.used.join(', ')}` : null, d.returned?.length ? `Returned: ${d.returned.join(', ')}` : null]
          .filter(Boolean)
          .join(' · '),
      }
    case 'unassigned':
      return { icon: '↩️', title: `${d.volunteer || 'Volunteer'} unassigned: request back in the queue`, body: d.returned?.length ? `Released: ${d.returned.join(', ')}` : null }
    case 'closed':
      return { icon: d.status === 'done' ? '✅' : '✖️', title: `Closed by admin (${d.status === 'done' ? 'resolved' : 'cancelled'})` }
    case 'update_received':
      return { icon: '📨', title: 'Status update from customer', body: d.message && <q>{d.message}</q> }
    case 'update_confirmed':
      return { icon: '✅', title: 'Admin confirmed the update and closed the request' }
    default:
      return { icon: '•', title: e.event }
  }
}

export default function Timeline({ events }) {
  if (!events?.length) return <p className="muted small-text">No steps recorded yet.</p>
  return (
    <ol className="timeline">
      {events.map((e) => {
        const s = describe(e)
        return (
          <li key={e.id} className={s.warn ? 'warn-step' : ''}>
            <span className="tl-icon">{s.icon}</span>
            <div className="tl-body">
              <div className="tl-head">
                <strong>{s.title}</strong>
                <span className="muted small-text">{time(e.created_at)}</span>
              </div>
              {s.body && <div className="small-text">{s.body}</div>}
            </div>
          </li>
        )
      })}
    </ol>
  )
}
