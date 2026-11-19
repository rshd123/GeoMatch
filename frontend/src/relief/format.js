export const NEED_ICON = {
  rescue: '🛟',
  medical: '💊',
  food: '🍱',
  water: '💧',
  shelter: '🏠',
  other: '❓',
}

export const RESOURCE_LABEL = {
  boat: 'Boats',
  food_packets: 'Food packets',
  drinking_water: 'Drinking water',
  medical_kit: 'Medical kits',
  vehicle: 'Vehicles',
}

export const RESOURCE_ICON = {
  boat: '🚤',
  food_packets: '🍱',
  drinking_water: '💧',
  medical_kit: '⛑️',
  vehicle: '🚚',
}

export const RISK_COLOR = {
  high: '#ef4444',
  medium: '#f97316',
  low: '#facc15',
  none: '#64748b',
}

export const SPECIAL_LABEL = {
  pregnant: 'Pregnant',
  elderly: 'Elderly',
  infant: 'Infant',
  children: 'Children',
  disabled: 'Disabled',
  medical_condition: 'Medical condition',
}

export const priorityOf = (r) => Number(r.priority_score) || 0

/** Priority band → colour (same bands as the legend) */
export const priorityColor = (p) => (p >= 70 ? '#ef4444' : p >= 55 ? '#f97316' : p >= 40 ? '#facc15' : '#60a5fa')

export const priorityLabel = (p) => (p >= 70 ? 'Critical' : p >= 55 ? 'High' : p >= 40 ? 'Medium' : 'Low')

export const timeAgo = (iso) => {
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000))
  if (s < 60) return `${s}s ago`
  if (s < 3600) return `${Math.round(s / 60)} min ago`
  return `${Math.round(s / 3600)} h ago`
}

export const peopleText = (r) =>
  r.people_count == null
    ? 'people: ?'
    : `${r.people_is_estimate ? '~' : ''}${r.people_count} ${r.people_count === 1 ? 'person' : 'people'}`

/**
 * Requests located only by area all share the area's centre point. Spread them on a small
 * spiral (about 120 m apart) so every pin can be clicked. Display only: the data is unchanged.
 * @returns {Map<number, [number, number]>} request id → [lat, lng]
 */
export const spreadPositions = (requests) => {
  const groups = new Map()
  for (const r of requests) {
    if (r.lat == null || r.lng == null) continue
    const key = `${r.lat.toFixed(5)},${r.lng.toFixed(5)}`
    groups.set(key, [...(groups.get(key) || []), r])
  }
  const out = new Map()
  for (const group of groups.values()) {
    group
      .sort((a, b) => a.id - b.id)
      .forEach((r, i) => {
        if (i === 0) return out.set(r.id, [r.lat, r.lng])
        const angle = i * 2.39996 // golden angle
        const dist = 0.0011 * Math.sqrt(i) // ~120 m per step
        out.set(r.id, [
          r.lat + dist * Math.cos(angle),
          r.lng + (dist * Math.sin(angle)) / Math.cos((r.lat * Math.PI) / 180),
        ])
      })
  }
  return out
}
