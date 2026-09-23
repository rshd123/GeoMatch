import { useEffect, useState } from 'react'
import { MapContainer, TileLayer, Marker, Popup, useMap } from 'react-leaflet'
import L from 'leaflet'

type Driver = {
  user_id: string
  full_name: string
  email: string
  phone: string | null
  vehicle_type: string | null
  vehicle_plate: string | null
  vehicle_color: string | null
  is_available: boolean
  rating: string
  total_trips: number
  lat: number
  lng: number
}

const API = '/api/drivers'
const CENTER: [number, number] = [12.9716, 77.5946] // Bangalore

const markerIcon = (available: boolean) =>
  L.divIcon({
    className: 'driver-marker',
    html: `<div class="pin ${available ? 'available' : 'busy'}"></div>`,
    iconSize: [24, 36],
    iconAnchor: [12, 36],
    popupAnchor: [0, -34],
  })

function FitBounds({ drivers }: { drivers: Driver[] }) {
  const map = useMap()
  useEffect(() => {
    if (drivers.length === 0) return
    const bounds = L.latLngBounds(drivers.map((d) => [d.lat, d.lng] as [number, number]))
    map.fitBounds(bounds, { padding: [60, 60], maxZoom: 14 })
  }, [drivers, map])
  return null
}

export default function App() {
  const [drivers, setDrivers] = useState<Driver[]>([])
  const [error, setError] = useState<string | null>(null)
  const [lastFetch, setLastFetch] = useState<Date | null>(null)

  const load = async () => {
    try {
      const res = await fetch(API)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = await res.json()
      setDrivers(data.drivers ?? [])
      setError(null)
      setLastFetch(new Date())
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load drivers')
    }
  }

  useEffect(() => {
    load()
    const id = setInterval(load, 5000)
    return () => clearInterval(id)
  }, [])

  const available = drivers.filter((d) => d.is_available).length

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="logo-dot" />
          <h1>GeoMatch</h1>
          <span className="subtitle">Live Driver Map</span>
        </div>
        <div className="stats">
          <div className="stat">
            <span className="stat-value">{drivers.length}</span>
            <span className="stat-label">Total</span>
          </div>
          <div className="stat">
            <span className="stat-value available-text">{available}</span>
            <span className="stat-label">Available</span>
          </div>
          <div className="stat">
            <span className="stat-value busy-text">{drivers.length - available}</span>
            <span className="stat-label">Busy</span>
          </div>
        </div>
        <div className="status">
          {error ? (
            <span className="badge error">API offline — {error}</span>
          ) : (
            <span className="badge ok">
              Live{lastFetch ? ` · ${lastFetch.toLocaleTimeString()}` : ''}
            </span>
          )}
        </div>
      </header>

      <aside className="sidebar">
        <h2>Drivers</h2>
        {drivers.length === 0 && !error && <p className="muted">Loading…</p>}
        {error && <p className="muted">Start the backend on port 3000.</p>}
        <ul>
          {drivers.map((d) => (
            <li key={d.user_id} className={d.is_available ? 'is-available' : 'is-busy'}>
              <div className="dot" />
              <div className="driver-info">
                <div className="driver-name">{d.full_name}</div>
                <div className="driver-meta">
                  {d.vehicle_color} {d.vehicle_type} · {d.vehicle_plate}
                </div>
                <div className="driver-meta">
                  ★ {Number(d.rating).toFixed(1)} · {d.total_trips} trips
                </div>
              </div>
              <span className={`pill ${d.is_available ? 'ok' : 'busy'}`}>
                {d.is_available ? 'Available' : 'Busy'}
              </span>
            </li>
          ))}
        </ul>
      </aside>

      <main className="map-wrap">
        <MapContainer center={CENTER} zoom={12} className="map" zoomControl>
          <TileLayer
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OSM</a> &copy; <a href="https://www.esri.com/">Esri</a>'
            url="https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}"
          />
          <FitBounds drivers={drivers} />
          {drivers.map((d) => (
            <Marker key={d.user_id} position={[d.lat, d.lng]} icon={markerIcon(d.is_available)}>
              <Popup>
                <strong>{d.full_name}</strong>
                <br />
                {d.vehicle_color} {d.vehicle_type} · {d.vehicle_plate}
                <br />
                ★ {Number(d.rating).toFixed(1)} ·{' '}
                {d.is_available ? 'Available' : 'Busy'}
              </Popup>
            </Marker>
          ))}
        </MapContainer>
      </main>
    </div>
  )
}
