// Login session for THIS browser tab: { token, user: { id, full_name, phone, role } }.
//
// sessionStorage (not localStorage): each tab has its own login, so a customer tab and an
// admin tab can be open side by side without one replacing the other. A refresh keeps the
// login; closing the tab logs out.
//
// The stored role is only a hint for the first paint: App.jsx asks the server (/auth/me)
// who the token belongs to and uses that. The server checks the role on every API call anyway.
// Storage can be blocked (private mode, strict settings), so every access is wrapped.

const KEY = 'geomatch.session'

export const getSession = () => {
  try {
    const s = JSON.parse(sessionStorage.getItem(KEY) || 'null')
    return s && s.token && s.user ? s : null
  } catch {
    return null
  }
}

export const saveSession = (session) => {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(session))
  } catch {
    /* storage blocked: the login lasts until this page is reloaded */
  }
  window.dispatchEvent(new Event('auth:change'))
}

export const clearSession = () => {
  try {
    sessionStorage.removeItem(KEY)
    localStorage.removeItem(KEY) // clean up the old shared login from earlier versions
  } catch {
    /* ignore */
  }
  window.dispatchEvent(new Event('auth:change'))
}

export const authHeaders = () => {
  const s = getSession()
  return s ? { Authorization: `Bearer ${s.token}` } : {}
}

// Remove the old shared (all-tabs) login left by earlier versions, so it can never be picked up again
try {
  localStorage.removeItem(KEY)
} catch {
  /* ignore */
}
