import { useEffect, useMemo } from 'react'
import { Circle, CircleMarker, GeoJSON, MapContainer, Marker, Pane, Popup, TileLayer, Tooltip, useMap } from 'react-leaflet'
import L from 'leaflet'
import { NEED_ICON, RESOURCE_ICON, RISK_COLOR, peopleText, priorityColor, priorityOf, spreadPositions } from './format'

export const LAYER_LABELS = {
  floodZones: 'Flood zones (2015)',
  requests: 'Help requests',
  volunteers: 'Volunteers',
  centres: 'Relief centres',
  hotspots: 'Hotspots',
  gaps: 'Coverage gaps',
}

const CHENNAI = [13.01, 80.21]
const RESOURCE_ORDER = ['boat', 'medical_kit', 'vehicle', 'food_packets', 'drinking_water']

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

const volunteerIcon = (v) => {
  // show the most useful resource they carry
  const main = RESOURCE_ORDER.find((t) => v.resources.some((r) => r.resource_type === t)) || 'vehicle'
  return L.divIcon({
    className: 'vol-marker',
    html: `<div class="vol-pin ${v.is_available ? '' : 'busy'}" title="${escapeHtml(v.name)}">${RESOURCE_ICON[main]}</div>`,
    iconSize: [30, 30],
    iconAnchor: [15, 15],
    popupAnchor: [0, -14],
  })
}

const centreIcon = L.divIcon({
  className: 'vol-marker',
  html: '<div class="centre-pin">⛺</div>',
  iconSize: [30, 30],
  iconAnchor: [15, 15],
})

const zoneStyle = (feature) => {
  const risk = feature?.properties?.risk_level || 'low'
  return {
    color: RISK_COLOR[risk],
    weight: 0.5,
    fillColor: RISK_COLOR[risk],
    fillOpacity: risk === 'high' ? 0.32 : risk === 'medium' ? 0.22 : 0.12,
  }
}

const zoneTooltip = (feature, layer) => {
  const p = feature.properties || {}
  const km = (Number(p.flooded_length_m) / 1000).toFixed(1)
  layer.bindTooltip(`${escapeHtml(p.name)}: ${p.risk_level} flood risk<br/>${km} km of street flooded in 2015`, {
    sticky: true,
  })
}

function FlyTo({ target }) {
  const map = useMap()
  useEffect(() => {
    if (target) map.flyTo(target, Math.max(map.getZoom(), 14), { duration: 0.6 })
  }, [target, map])
  return null
}

export default function ReliefMap({
  layers,
  floodZones,
  requests,
  volunteers,
  centres,
  hotspots,
  gaps,
  selectedId,
  onSelect,
  raining,
}) {
  const positions = useMemo(() => spreadPositions(requests), [requests])
  const selected = selectedId != null ? positions.get(selectedId) || null : null
  const gapIds = useMemo(() => new Set((gaps?.requests || []).map((g) => g.request_id)), [gaps])

  return (
    <div className={`map-wrap ${raining ? 'raining' : ''}`}>
      <MapContainer center={CHENNAI} zoom={12} className="map" zoomControl>
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; Esri | Flood data: crowd-sourced, 2 Dec 2015'
          url="https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}"
        />
        <FlyTo target={selected} />

        {/* Fixed stacking order, so layers that load later (flood zones) never cover the pins */}
        <Pane name="zones" style={{ zIndex: 350 }} />
        <Pane name="areas" style={{ zIndex: 380 }} />
        {/* above volunteer icons (markerPane 600), below tooltips (650): pins are what coordinators click */}
        <Pane name="pins" style={{ zIndex: 620 }} />

        {layers.floodZones && floodZones && (
          <GeoJSON
            key={floodZones.features.length}
            pane="zones"
            data={floodZones}
            style={zoneStyle}
            onEachFeature={zoneTooltip}
          />
        )}

        {layers.hotspots &&
          hotspots.map((h) => (
            <Circle
              key={`hs-${h.hotspot_id}`}
              center={[h.lat, h.lng]}
              radius={1200}
              pane="areas"
              pathOptions={{ color: '#a78bfa', weight: 2, dashArray: '6 6', fillColor: '#a78bfa', fillOpacity: 0.08 }}
            >
              <Tooltip>
                Hotspot {h.area}: {h.requests} requests, {h.people} people
              </Tooltip>
            </Circle>
          ))}

        {layers.centres &&
          centres.map((c) => (
            <Marker key={`c-${c.id}`} position={[c.lat, c.lng]} icon={centreIcon}>
              <Popup>
                <strong>{c.name}</strong>
                <br />
                Capacity {c.capacity_people ?? '?'} people
              </Popup>
            </Marker>
          ))}

        {layers.volunteers &&
          volunteers.map((v) => (
            <Marker key={`v-${v.id}`} position={[v.lat, v.lng]} icon={volunteerIcon(v)}>
              <Popup>
                <strong>{v.name}</strong> ({v.team_type})
                <br />
                {v.is_available ? 'Free' : v.active_request_id ? `Busy: request #${v.active_request_id}` : 'Unavailable'}
                {' · '}takes {v.max_people} people per trip
                <br />
                {v.resources
                  .map((r) => `${RESOURCE_ICON[r.resource_type]} ${r.available}${r.reserved ? ` (+${r.reserved} reserved)` : ''}`)
                  .join('  ')}
              </Popup>
            </Marker>
          ))}

        {layers.requests &&
          requests.map((r) => {
            const pos = positions.get(r.id)
            if (!pos) return null
            const p = priorityOf(r)
            const isSel = r.id === selectedId
            const assigned = r.status === 'assigned'
            const gap = layers.gaps && gapIds.has(r.id)
            return (
              <CircleMarker
                key={`r-${r.id}`}
                center={pos}
                radius={isSel ? 12 : gap ? 11 : 9}
                pane="pins"
                pathOptions={{
                  // outline: selected = white, assigned = green, coverage gap = dashed red
                  color: isSel ? '#ffffff' : assigned ? '#34d399' : gap ? '#f87171' : '#e2e8f0',
                  weight: isSel || assigned || gap ? 4 : 2,
                  dashArray: gap && !isSel ? '4 3' : null,
                  className: gap ? 'gap-ring' : '',
                  fillColor: priorityColor(p),
                  fillOpacity: assigned ? 0.55 : 0.95,
                }}
                eventHandlers={{ click: () => onSelect(r.id) }}
              >
                <Tooltip direction="top" offset={[0, -6]}>
                  #{r.id} {NEED_ICON[r.need_type]} {r.area} · {peopleText(r)} · priority {p.toFixed(0)}
                  {assigned ? ' · assigned' : ''}
                  {gap ? ' · coverage gap' : ''}
                </Tooltip>
              </CircleMarker>
            )
          })}

      </MapContainer>

      <div className="legend">
        <div>
          <strong>Priority</strong>
          <span className="sw" style={{ background: '#ef4444' }} /> 70+
          <span className="sw" style={{ background: '#f97316' }} /> 55+
          <span className="sw" style={{ background: '#facc15' }} /> 40+
          <span className="sw" style={{ background: '#60a5fa' }} /> lower
        </div>
        <div>
          <strong>Flood risk</strong>
          <span className="sw sq" style={{ background: RISK_COLOR.high }} /> high
          <span className="sw sq" style={{ background: RISK_COLOR.medium }} /> medium
          <span className="sw sq" style={{ background: RISK_COLOR.low }} /> low
        </div>
        <div>
          <strong>Outline</strong>
          <span className="sw ring gap" /> coverage gap
          <span className="sw ring assigned" /> assigned
        </div>
        <div className="muted">Pins at an area centre are spread out slightly so each can be clicked.</div>
      </div>
    </div>
  )
}
