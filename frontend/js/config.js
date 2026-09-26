/** Shared API base — set on window to avoid duplicate const conflicts between scripts. */
(function () {
  const loc = window.location;
  // Normally the backend serves these pages, so the API is same-origin. When the
  // pages are opened from a separate static dev server instead, use the API port.
  const STATIC_DEV_PORTS = ['5500', '5501', '8080'];
  const origin = STATIC_DEV_PORTS.includes(loc.port)
    ? `${loc.protocol}//${loc.hostname}:8000`
    : loc.origin;
  window.BACKEND = origin;
  window.API = `${origin}/api`;
})();

function backendUnreachableMessage() {
  return `Cannot reach the server at ${window.BACKEND}. Start it with: cd backend && python main.py`;
}

function apiErrorMessage(data, fallback) {
  if (!data || !data.detail) return fallback;
  if (typeof data.detail === 'string') return data.detail;
  if (Array.isArray(data.detail)) return data.detail.map(d => d.msg || String(d)).join('; ');
  return fallback;
}
