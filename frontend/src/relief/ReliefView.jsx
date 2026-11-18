import { useCallback, useEffect, useState } from 'react'
import { api } from './api'
import ReliefMap, { LAYER_LABELS } from './ReliefMap'
import { ResourcePanel, UpdatesPanel } from './SidePanels'
import { MessagesPanel, WorkflowCard } from './Inbox'

const POLL_MS = 5000

const DEFAULT_LAYERS = {
  floodZones: true,
  requests: true,
  volunteers: true,
  centres: true,
  hotspots: true,
  gaps: true,
}

function Stat({ value, label, tone }) {
  return (
    <div className="stat">
      <span className={`stat-value ${tone || ''}`}>{value ?? '–'}</span>
      <span className="stat-label">{label}</span>
    </div>
  )
}

export default function ReliefView({ nav }) {
  const [data, setData] = useState({
    requests: [],
    volunteers: [],
    centres: [],
    hotspots: [],
    gaps: null,
    resources: null,
    updates: [],
    messages: [],
    stats: null,
  })
  const [floodZones, setFloodZones] = useState(null)
  const [weather, setWeather] = useState(null)
  const [error, setError] = useState(null)
  const [selectedId, setSelectedId] = useState(null)
  const [tab, setTab] = useState('messages')
  const [layers, setLayers] = useState(DEFAULT_LAYERS)
  const [refreshKey, setRefreshKey] = useState(0)
  const [rainBusy, setRainBusy] = useState(false)
  // the workflow card: { messageId } (from Messages / Updates) or { requestId } (from a map pin)
  const [card, setCard] = useState(null)

  const loadAll = useCallback(async () => {
    try {
      const [requests, volunteers, hotspots, gaps, resources, updates, messages, stats] = await Promise.all([
        api.requests(),
        api.volunteers(),
        api.hotspots(),
        api.gaps(),
        api.resources(),
        api.updates(),
        api.messages(),
        api.stats(),
      ])
      setData((d) => ({
        ...d,
        requests: requests.requests,
        volunteers: volunteers.volunteers,
        hotspots: hotspots.hotspots,
        gaps,
        resources,
        updates: updates.updates,
        messages: messages.messages,
        stats,
      }))
      setError(null)
    } catch (e) {
      setError(e.message || 'API offline')
    }
  }, [])

  const refresh = useCallback(() => {
    loadAll()
    setRefreshKey((k) => k + 1)
  }, [loadAll])

  // one-off layers + polling
  useEffect(() => {
    api.floodZones().then(setFloodZones).catch(() => {})
    api.centres().then((c) => setData((d) => ({ ...d, centres: c.centres }))).catch(() => {})
    api.weather().then(setWeather).catch(() => {})
    loadAll()
    const id = setInterval(loadAll, POLL_MS)
    return () => clearInterval(id)
  }, [loadAll])

  // "Simulate heavy rain" is a server-side switch (shared by all admins):
  //   OFF: customer messages wait ('pending'); ON: the AI processes them in arrival order, then live.
  const raining = Boolean(data.stats?.rain?.active)
  const waiting = data.stats?.rain?.pending || 0
  const toggleRain = async () => {
    setRainBusy(true)
    try {
      await api.setRain(!raining)
      if (!raining) setLayers((l) => ({ ...l, floodZones: true }))
      await loadAll()
    } catch (e) {
      setError(e.message)
    } finally {
      setRainBusy(false)
    }
  }

  // One reset for the whole simulation: customer messages, requests, updates, assignments, timelines,
  // volunteers and stock back to the sample data, and rain turned off. Accounts are kept.
  const resetDemo = async () => {
    if (!window.confirm('Reset the whole simulation? All customer messages, requests and their history are erased (customers will see an empty list), volunteers and stock go back to the start, and the rain stops. This cannot be undone.')) return
    try {
      await api.demoReset()
      setSelectedId(null)
      setCard(null)
      refresh()
    } catch (e) {
      setError(e.message)
    }
  }

  // open a request's panel on the right (status, assignment, workflow)
  // open the workflow card for a request (map pin, Updates tab) / for a message (Messages, Updates)
  const open = (id) => {
    setSelectedId(id)
    setCard({ requestId: id })
  }
  const openMessage = (id) => setCard({ messageId: id })

  const s = data.stats
  const rainNow = weather?.rain_mm_now
  const pendingUpdates = s?.pending_updates || 0

  return (
    <div className="app relief-app">
      <header className="topbar">
        <div className="brand">
          <span className="logo-dot" />
          <h1>GeoMatch</h1>
          <span className="subtitle">Chennai Flood Relief</span>
          {nav}
        </div>
        <div className="stats">
          <Stat value={s?.open_requests} label="Open" tone="busy-text" />
          <Stat value={s?.assigned_requests} label="Assigned" tone="available-text" />
          <Stat value={s?.people_waiting} label="People waiting" />
          <Stat value={s && `${s.free_volunteers}/${s.total_volunteers}`} label="Free volunteers" />
          <Stat value={s?.duplicates_merged} label="Duplicates merged" />
        </div>
        <div className="status">
          <span className="badge rain" title={weather?.error || 'Live rainfall for Chennai from Open-Meteo'}>
            🌧 {rainNow == null ? 'rain: n/a' : `${rainNow} mm now · ${weather.rain_mm_next_6h} mm next 6 h`}
          </span>
          {error ? (
            <span className="badge error">API: {error}</span>
          ) : (
            <span className={`badge ${s?.ai?.configured ? 'ok' : 'error'}`}>
              {s?.ai?.configured ? 'AI on' : 'AI off: keyword mode'}
            </span>
          )}
        </div>
      </header>

      <aside className="sidebar relief-sidebar">
        <div className="demo-bar">
          <button className={`btn ${raining ? 'danger' : 'rain-btn'}`} onClick={toggleRain} disabled={rainBusy || !data.stats}>
            {raining ? '■ Stop rain' : '🌧 Simulate heavy rain'}
          </button>
          <button className="btn secondary" onClick={resetDemo}>
            Reset demo
          </button>
        </div>
        {raining && (
          <p className="sim-last small-text">
            🌧 Relief operation running.{' '}
            {waiting > 0 ? `AI is processing messages in arrival order: ${waiting} still waiting…` : 'New messages are processed as they arrive.'}
          </p>
        )}
        {!raining && (
          <p className="sim-paused small-text">
            ⏸ Not started.{' '}
            {waiting > 0
              ? `${waiting} customer message${waiting === 1 ? ' is' : 's are'} waiting. Click “Simulate heavy rain” to start processing.`
              : 'Customer messages will wait until you click “Simulate heavy rain”.'}
          </p>
        )}

        <p className="inbox-note small-text">
          📩 Messages arrive from <strong>customers</strong>. The AI reads each one and assigns the nearest suitable
          volunteer automatically. Click any message to see its full workflow.
        </p>

        <div className="tabs" role="tablist">
          <button className={tab === 'messages' ? 'active' : ''} onClick={() => setTab('messages')}>
            Messages ({data.messages.length})
          </button>
          <button className={tab === 'resources' ? 'active' : ''} onClick={() => setTab('resources')}>
            Resources{data.resources?.low_stock.length ? ` ⚠${data.resources.low_stock.length}` : ''}
          </button>
          <button className={tab === 'updates' ? 'active' : ''} onClick={() => setTab('updates')}>
            Updates{pendingUpdates ? ` (${pendingUpdates})` : ''}
          </button>
        </div>

        {tab === 'resources' && <ResourcePanel resources={data.resources} />}
        {tab === 'messages' && <MessagesPanel messages={data.messages} onOpen={openMessage} />}
        {tab === 'updates' && (
          <UpdatesPanel updates={data.updates} onChanged={refresh} onOpen={open} onOpenMessage={openMessage} />
        )}
      </aside>

      <main className="relief-main">
        <ReliefMap
          layers={layers}
          floodZones={floodZones}
          requests={data.requests}
          volunteers={data.volunteers}
          centres={data.centres}
          hotspots={data.hotspots}
          gaps={data.gaps}
          selectedId={selectedId}
          onSelect={open}
          raining={raining}
        />

        <div className="layer-box">
          <strong>Layers</strong>
          {Object.keys(LAYER_LABELS).map((k) => (
            <label key={k}>
              <input
                type="checkbox"
                checked={layers[k]}
                onChange={() => setLayers((l) => ({ ...l, [k]: !l[k] }))}
              />{' '}
              {LAYER_LABELS[k]}
            </label>
          ))}
        </div>

      </main>

      {card && (
        <WorkflowCard
          key={card.messageId ? `m${card.messageId}` : `r${card.requestId}`}
          messageId={card.messageId}
          requestId={card.requestId}
          onClose={() => {
            setCard(null)
            setSelectedId(null)
          }}
          onChanged={loadAll}
        />
      )}
    </div>
  )
}
