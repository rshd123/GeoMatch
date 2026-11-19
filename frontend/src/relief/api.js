import { authHeaders, clearSession } from '../session'

const BASE = '/api'

export class ApiError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

async function call(method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      ...authHeaders(),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  let data = null
  try {
    data = await res.json()
  } catch {
    /* empty or non-JSON body */
  }
  if (!res.ok) {
    // token expired or invalid: log out (but not for a failed attempt on the login form itself)
    if (res.status === 401 && !path.startsWith('/auth/')) clearSession()
    throw new ApiError(res.status, data?.error?.message || `HTTP ${res.status}`)
  }
  return data
}

export const api = {
  // accounts
  login: ({ full_name, phone, role }) => call('POST', '/auth/login', { full_name, phone, role }),
  me: () => call('GET', '/auth/me'),

  // customers
  sendMessage: (message) => call('POST', '/requests/parse', { message }),
  myMessages: () => call('GET', '/my/messages'),
  myNearby: (pos) => call('GET', pos ? `/my/nearby?lat=${pos.lat}&lng=${pos.lng}` : '/my/nearby'),

  // rain mode (start / stop processing messages)
  rainStatus: () => call('GET', '/relief/rain'),
  setRain: (active) => call('POST', '/relief/rain', { active }),

  // managers: inbox + workflow
  messages: () => call('GET', '/messages'),
  message: (id) => call('GET', `/messages/${id}`),
  timeline: (requestId) => call('GET', `/requests/${requestId}/timeline`),

  // managers
  requests: () => call('GET', '/requests?status=new,assigned'),
  request: (id) => call('GET', `/requests/${id}`),
  candidates: (id) => call('GET', `/requests/${id}/candidates`),
  assign: (id, volunteerId) => call('POST', `/requests/${id}/assign`, volunteerId ? { volunteer_id: volunteerId } : {}),
  setStatus: (id, status) => call('PUT', `/requests/${id}/status`, { status }),
  complete: (assignmentId) => call('POST', `/assignments/${assignmentId}/complete`),
  cancel: (assignmentId) => call('POST', `/assignments/${assignmentId}/cancel`),
  volunteers: () => call('GET', '/volunteers'),
  centres: () => call('GET', '/relief-centres'),
  resources: () => call('GET', '/resources'),
  hotspots: () => call('GET', '/hotspots'),
  gaps: () => call('GET', '/gaps'),
  stats: () => call('GET', '/stats'),
  updates: () => call('GET', '/updates'),
  confirmUpdate: (id) => call('POST', `/updates/${id}/confirm`),
  demoReset: () => call('POST', '/demo/reset'),
  demoNext: () => call('POST', '/demo/next'),
  drivers: () => call('GET', '/drivers'),

  // public
  floodZones: () => call('GET', '/flood-zones'),
  weather: () => call('GET', '/weather'),
}
