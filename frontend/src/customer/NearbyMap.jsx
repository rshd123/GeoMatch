import { useCallback, useEffect, useState } from 'react'
import { Circle, CircleMarker, MapContainer, Marker, TileLayer, Tooltip, useMap } from 'react-leaflet'
import L from 'leaflet'
import { api } from '../relief/api'
import { RESOURCE_ICON } from '../relief/format'

const POLL_MS = 10000
const VEHICLE_ICON = { auto: '🛺', bike: '🏍️', sedan: '🚗', hatchback: '🚗', suv: '🚙', van: '🚐' }

const riderIcon = (r) => {
  const main = r.kind === 'volunteer' ? (r.resources.includes('boat') ? RESOURCE_ICON.boat : '🦺') : VEHICLE_ICON[r.vehicle_type] || '🚗'
  return L.divIcon({
    className: 'vol-marker',
    html: `<div class="rider-pin ${r.kind} ${r.coming_to_you ? 'coming' : ''}">${main}</div>`,
    iconSize: [30, 30],
    iconAnchor: [15, 15],
  })
}

const riderLabel = (r) =>
  r.kind === 'volunteer'
    ? `${r.name} · relief volunteer${r.resources.length ? ` (${r.resources.map((x) => x.replace('_', ' ')).join(', ')})` : ''}`
    : `Driver · ${r.vehicle_type}`

function Recentre({ centre }) {
  const map = useMap()
  useEffect(() => {
    if (centre) map.setView([centre.lat, centre.lng], 13)
  }, [centre?.lat, centre?.lng, map]) // eslint-disable-line react-hooks/exhaustive-deps
  return null
}

/** Map of riders near the customer: free volunteers + available drivers within 5 km. */
export default function NearbyMap({ refreshKey }) {
  const [data, setData] = useState(null)
  const [myPos, setMyPos] = useState(null) // from the browser, only if the customer asks
  const [error, setError] = useState(null)
  const [locating, setLocating] = useState(false)

  const load = useCallback(async () => {
    try {
      setData(await api.myNearby(myPos))
      setError(null)
    } catch (e) {
      setError(e.message)
      if (e.status === 422) setMyPos(null) // outside Chennai: fall back to the latest request
    }
  }, [myPos])

  useEffect(() => {
    load()
    const id = setInterval(load, POLL_MS)
    return () => clearInterval(id)
  }, [load, refreshKey])

  const useMyLocation = () => {
    if (!navigator.geolocation) {
      setError('Your browser cannot share its location')
      return
    }
    setLocating(true)
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setLocating(false)
        setMyPos({ lat: Number(p.coords.latitude.toFixed(5)), lng: Number(p.coords.longitude.toFixed(5)) })
      },
      () => {
        setLocating(false)
        setError('Location permission was not given')
      },
      { timeout: 10000, maximumAge: 60000 }
    )
  }

  const riders = data?.riders || []
  const coming = riders.find((r) => r.coming_to_you)
  const volunteers = riders.filter((r) => r.kind === 'volunteer').length
  const drivers = riders.length - volunteers

  return (
    <section className="nearby-card">
      <div className="nearby-head">
        <h2>Nearby riders</h2>
        <button className="btn secondary small" onClick={useMyLocation} disabled={locating}>
          {locating ? 'Locating…' : '📍 Use my location'}
        </button>
      </div>

      {!data && !error && <p className="muted">Loading…</p>}
      {data && !data.centre && (
        <p className="muted">Send a help message with your area name (or use your location) to see riders near you.</p>
      )}
      {data?.centre && (
        <>
          <p className="muted small-text">
            Within {data.radius_m / 1000} km of {data.source}: {volunteers} relief volunteer{volunteers === 1 ? '' : 's'},{' '}
            {drivers} driver{drivers === 1 ? '' : 's'}.
          </p>
          {coming && (
            <p className="notice ok-box small-text">
              🚤 <strong>{coming.name}</strong> is coming to you · about {coming.distance_km} km away
            </p>
          )}
          <div className="nearby-map-wrap">
            <MapContainer center={[data.centre.lat, data.centre.lng]} zoom={13} className="nearby-map" zoomControl>
              <TileLayer
                attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; Esri'
                url="https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}"
              />
              <Recentre centre={data.centre} />
              <Circle
                center={[data.centre.lat, data.centre.lng]}
                radius={data.radius_m}
                pathOptions={{ color: '#3b82f6', weight: 1, dashArray: '4 6', fillOpacity: 0.04 }}
              />
              <CircleMarker
                center={[data.centre.lat, data.centre.lng]}
                radius={9}
                pathOptions={{ color: '#ffffff', weight: 3, fillColor: '#3b82f6', fillOpacity: 1 }}
              >
                <Tooltip permanent direction="top" offset={[0, -8]}>
                  You
                </Tooltip>
              </CircleMarker>
              {riders.map((r) => (
                <Marker key={`${r.kind}-${r.id}`} position={[r.lat, r.lng]} icon={riderIcon(r)}>
                  <Tooltip direction="top" offset={[0, -12]}>
                    {r.coming_to_you ? 'Coming to you: ' : ''}
                    {riderLabel(r)} · {r.distance_km} km
                  </Tooltip>
                </Marker>
              ))}
            </MapContainer>
          </div>
          <ul className="rider-list">
            {riders.slice(0, 8).map((r) => (
              <li key={`l-${r.kind}-${r.id}`} className={r.coming_to_you ? 'coming' : ''}>
                <span>
                  {r.coming_to_you ? '⭐ ' : ''}
                  {riderLabel(r)}
                </span>
                <span className="muted">{r.distance_km} km</span>
              </li>
            ))}
            {riders.length === 0 && <li className="muted">No free riders within {data.radius_m / 1000} km right now.</li>}
          </ul>
        </>
      )}
      {error && <p className="warn small-text">{error}</p>}
    </section>
  )
}
