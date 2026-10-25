/**
 * Session handling. The access and refresh tokens live in httpOnly cookies set by
 * the backend, so page scripts never see them. Only a non-secret profile (name,
 * role) is cached locally, to route between portals and label the header.
 */

// Tokens from before the cookie migration must not linger in storage.
try {
  localStorage.removeItem('cc_token');
  localStorage.removeItem('cc_refresh_token');
} catch { /* storage unavailable */ }

// Marks requests from this frontend: the backend then uses cookies, and its CSRF
// check requires this header on every state-changing cookie-authenticated request.
const CSRF_HEADERS = { 'X-Requested-With': 'CarbonChain' };

function getUser() {
  try {
    return JSON.parse(localStorage.getItem('cc_user') || 'null');
  } catch {
    return null;
  }
}

function saveUser(user) {
  try { localStorage.setItem('cc_user', JSON.stringify(user)); } catch { /* storage unavailable */ }
}

function clearSession() {
  try { localStorage.removeItem('cc_user'); } catch { /* storage unavailable */ }
}

function requestHeaders(body) {
  const headers = { ...CSRF_HEADERS };
  // Let the browser set the multipart boundary for FormData uploads.
  if (body !== undefined && !(body instanceof FormData)) headers['Content-Type'] = 'application/json';
  return headers;
}

let _refreshing = null;

/** Rotate the session using the refresh cookie. Resolves true on success. */
function tryRefreshSession() {
  _refreshing ??= fetch(`${window.API}/auth/refresh`, {
    method: 'POST',
    credentials: 'include',
    headers: CSRF_HEADERS,
  })
    .then(res => res.ok)
    .catch(() => false)
    .finally(() => { _refreshing = null; });
  return _refreshing;
}

async function apiFetch(path, options = {}) {
  const send = () => fetch(`${window.API}${path}`, {
    ...options,
    credentials: 'include',
    headers: { ...requestHeaders(options.body), ...(options.headers || {}) },
  });
  let res = await send();
  if (res.status === 401) {
    if (await tryRefreshSession()) {
      res = await send();
      if (res.status !== 401) return res;
    }
    clearSession();
    window.location.href = 'login.html';
    throw new Error('Session expired');
  }
  return res;
}

function requireRole(role, redirect = 'login.html') {
  const user = getUser();
  if (!user) {
    window.location.href = redirect;
    return null;
  }
  if (user.role !== role) {
    window.location.href = portalForRole(user.role);
    return null;
  }
  // The cached profile only routes the page; every API call re-checks the session.
  verifySessionRole(role);
  return user;
}

/**
 * The cached profile is per origin but the session cookie is per host, so the
 * two can disagree (e.g. signed in as another user on a different port). Ask the
 * backend who the session really belongs to and move to that user's portal.
 */
async function verifySessionRole(role) {
  let res;
  try {
    res = await apiFetch('/auth/me');
  } catch {
    return; // unreachable backend or expired session is handled elsewhere
  }
  if (!res.ok) return;
  const me = await res.json().catch(() => null);
  if (!me?.role) return;
  saveUser({
    role: me.role, full_name: me.full_name, user_id: me.id, email: me.email, organization: me.organization,
  });
  if (me.role !== role) window.location.href = portalForRole(me.role);
}

function portalForRole(role) {
  if (role === 'admin') return 'admin.html';
  if (role === 'company') return 'company.html';
  return 'landowner.html';
}

async function logout() {
  try {
    await fetch(`${window.API}/auth/logout`, { method: 'POST', credentials: 'include', headers: CSRF_HEADERS });
  } catch { /* ignore: cookies expire on their own */ }
  clearSession();
  window.location.href = 'login.html';
}

let _toastTimer = null;

/** type: 'info' | 'success' | 'error' */
function toast(msg, type = 'info') {
  const t = document.getElementById('toast');
  if (!t) return;
  t.setAttribute('role', type === 'error' ? 'alert' : 'status');
  t.className = `toast-${type}`;
  t.textContent = msg;
  // Force reflow so repeated toasts re-trigger the transition.
  void t.offsetWidth;
  t.classList.add('show');
  clearTimeout(_toastTimer);
  _toastTimer = setTimeout(() => t.classList.remove('show'), type === 'error' ? 6000 : 3500);
}

window.loadLeaseTimeline = async (contractId, elementId) => {
  const el = document.getElementById(elementId);
  if (!el) return;
  if (el.dataset.open === '1') { el.dataset.open = ''; el.innerHTML = ''; return; }
  el.dataset.open = '1';
  el.textContent = 'Loading blockchain milestones…';
  try {
    const events = await apiJson(`/blockchain/leases/${contractId}/events`);
    if (!events.length) {
      el.textContent = 'No blockchain milestones recorded yet.';
      return;
    }
    setHTML(el, html`<ol class="timeline">${events.map(event => html`
      <li>
        <strong>${humanize(event.milestone)}</strong>
        <span class="muted"> · block #${event.block_number}</span><br>
        ${copyable(event.tx_hash, shortHash(event.tx_hash))}
      </li>`)}</ol>`);
  } catch (error) {
    el.textContent = error.message;
  }
};
