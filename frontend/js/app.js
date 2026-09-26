/**
 * Public dashboard (index.html). Every figure shown here comes from the backend;
 * when it is unreachable the page shows "—" and says so instead of inventing data.
 * Relies on config.js, auth.js (toast, CSRF_HEADERS) and ui.js (html``, formatting).
 */
const API = window.API;
const BACKEND = window.BACKEND || API.replace(/\/api$/, '');

//  NAVIGATION

function showPage(pageId, event) {
  document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
  document.querySelectorAll('.nav-tab').forEach(t => t.classList.remove('active'));
  const page = document.getElementById('page-' + pageId);
  if (!page) return;
  page.classList.add('active');

  if (event && event.currentTarget) {
    event.currentTarget.classList.add('active');
  } else {
    const tab = document.querySelector(`.nav-tab[data-page="${pageId}"]`);
    if (tab) tab.classList.add('active');
  }

  if (pageId === 'dashboard') {
    loadDashboard();
    startDashboardRefresh();
  } else {
    stopDashboardRefresh();
  }

  if (pageId === 'projects')   loadProjects();
  if (pageId === 'satellite')  loadSatellitePage();
  if (pageId === 'trading')    loadTradingPage();
  if (pageId === 'blockchain') loadBlockchainPage();
}

//  API HELPERS

/** GET JSON from the public API; throws on network or HTTP errors. */
async function getJson(path, timeoutMs = 8000) {
  const res = await fetch(`${API}${path}`, { credentials: 'include', signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/**
 * POST JSON using the visitor's session cookie if they are signed in. Returns the
 * parsed body, or throws with a message that explains sign-in requirements.
 */
async function postJson(path, body, signInHint) {
  let res;
  try {
    res = await fetch(`${API}${path}`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', ...CSRF_HEADERS },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error(backendUnreachableMessage());
  }
  let data = null;
  try { data = await res.json(); } catch { /* empty body */ }
  if (res.status === 401) throw new Error(signInHint || 'Please sign in first.');
  if (res.status === 403) throw new Error(signInHint || apiErrorMessage(data, 'Not allowed for your account.'));
  if (!res.ok) throw new Error(apiErrorMessage(data, `Request failed (${res.status})`));
  return data;
}

const setText = (id, value) => {
  const el = document.getElementById(id);
  if (el) el.textContent = value;
};

function compact(n) {
  if (n == null) return '—';
  if (n >= 1e7) return `${(n / 1e7).toFixed(1)}Cr`;
  if (n >= 1e5) return `${(n / 1e5).toFixed(1)}L`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return fmtNum(n, 0);
}

function timeAgo(iso) {
  const d = new Date(iso);
  const s = Math.round((Date.now() - d.getTime()) / 1000);
  if (Number.isNaN(s)) return '';
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

//  DASHBOARD

let dashboardRefreshInterval = null;
let dashboardData = null;

async function loadDashboard() {
  const status = document.getElementById('dashboard-status');
  try {
    dashboardData = await getJson('/dashboard', 5000);
    renderDashboard(dashboardData);
    if (status) {
      status.textContent = `Live · updated ${new Date().toLocaleTimeString('en-IN')}`;
      status.classList.remove('offline');
    }
  } catch (e) {
    console.warn('Dashboard unavailable', e);
    if (status) {
      status.textContent = 'Server unreachable. Figures will appear when it is back.';
      status.classList.add('offline');
    }
  }
}

function renderDashboard(d) {
  setText('hs-projects', fmtNum(d.total_projects, 0));
  setText('hs-issued', compact(d.issued_tco2e));
  setText('hs-retired', compact(d.retired_tco2e));
  setText('hs-ndvi', d.avg_ndvi_region != null ? d.avg_ndvi_region.toFixed(2) : '—');
  setText('m-minted', compact(d.total_credits_cct));
  setText('m-trades', fmtNum(d.total_trades, 0));
  setText('m-volume', `${fmtINR(d.total_volume_inr)} total volume`);
  setText('m-listings', fmtNum(d.active_listings, 0));
  setText('m-price', fmtINR(d.cct_price_inr));

  const dot = { trade: 'blue', mint: 'green', issuance: 'green', retirement: 'amber' };
  const label = { trade: 'Trade', mint: 'Mint', issuance: 'Issuance', retirement: 'Retirement' };
  setHTML('live-feed', d.recent_activity.length
    ? d.recent_activity.map(e => html`
      <div class="feed-item">
        <div class="feed-dot ${dot[e.kind] || 'green'}"></div>
        <div class="feed-text">${e.text} <span>// ${label[e.kind] || e.kind}</span></div>
        <div class="feed-time">${timeAgo(e.at)}</div>
      </div>`)
    : html`<div class="feed-item"><div class="feed-dot amber"></div><div class="feed-text">No activity recorded yet</div></div>`);

  const stages = [
    ['SUBMITTED', 'Submitted', 'blue'],
    ['UNDER_VERIFICATION', 'Under verification', 'amber'],
    ['VERIFIED', 'Verified', 'green'],
    ['ISSUED', 'Issued', 'green'],
    ['REJECTED', 'Rejected', 'amber'],
  ];
  const pipe = d.issuance_pipeline || {};
  const maxPipe = Math.max(1, ...Object.values(pipe));
  setHTML('issuance-pipeline', html`
    ${stages.map(([key, name, color]) => html`
      <div class="pipeline-row">
        <span>${name}</span>
        <div class="progress-bar"><div class="progress-fill ${color}" style="width:${Math.round(((pipe[key] || 0) / maxPipe) * 100)}%"></div></div>
        <span>${pipe[key] || 0}</span>
      </div>`)}
    <div class="card-sub" style="margin-top:10px;">${fmtNum(d.issued_tco2e, 0)} tCO₂e issued · ${fmtNum(d.retired_tco2e, 0)} tCO₂e retired</div>`);

  const types = Object.entries(d.projects_by_type || {}).sort((a, b) => b[1] - a[1]);
  const totalTypes = types.reduce((s, [, n]) => s + n, 0) || 1;
  const colors = ['green', 'blue', 'amber'];
  setHTML('project-mix', types.length
    ? types.map(([type, n], i) => {
      const pct = Math.round((n / totalTypes) * 100);
      return html`
        <div class="mix-row">
          <div class="mix-head"><span>${type || 'Unspecified'}</span><span>${n} · ${pct}%</span></div>
          <div class="progress-bar"><div class="progress-fill ${colors[i % colors.length]}" style="width:${pct}%"></div></div>
        </div>`;
    })
    : html`<div class="card-sub">No projects yet</div>`);
}

function startDashboardRefresh() {
  if (dashboardRefreshInterval) clearInterval(dashboardRefreshInterval);
  dashboardRefreshInterval = setInterval(loadDashboard, 30000);
}

function stopDashboardRefresh() {
  if (dashboardRefreshInterval) {
    clearInterval(dashboardRefreshInterval);
    dashboardRefreshInterval = null;
  }
}

//  SATELLITE PAGE — NASA MODIS NDVI from the backend

async function loadSatellitePage() {
  try {
    const data = await getJson('/ndvi/mumbai');
    const zones = data.zones || [];
    const measured = zones.filter(z => z.ndvi != null);
    const avg = measured.length ? measured.reduce((s, z) => s + z.ndvi, 0) / measured.length : null;
    const latest = measured.map(z => z.recorded_at).filter(Boolean).sort().pop();
    setText('sat-zones', `${measured.length} / ${zones.length}`);
    setText('sat-avg', avg != null ? avg.toFixed(2) : '—');
    setText('sat-updated', latest ? new Date(latest).toLocaleDateString('en-IN', { dateStyle: 'medium' }) : '—');
    const tone = { EXCELLENT: 'green', GOOD: 'green', MODERATE: 'amber', POOR: 'amber' };
    setHTML('sat-grid', zones.length
      ? zones.sort((a, b) => (b.ndvi ?? -1) - (a.ndvi ?? -1)).map(z => html`
        <div class="ndvi-zone">
          <span class="name">${z.name}</span>
          <span class="val">${z.ndvi != null ? `${z.ndvi.toFixed(2)} · ${humanize(z.health)}` : 'Not measured yet'}</span>
          <div class="progress-bar"><div class="progress-fill ${tone[z.health] || 'blue'}" style="width:${Math.round((z.ndvi || 0) * 100)}%"></div></div>
        </div>`)
      : html`<div class="card-sub">No NDVI zones recorded yet.</div>`);
  } catch {
    setHTML('sat-grid', html`<div class="card-sub">NDVI data unavailable. Is the server running?</div>`);
  }
}

async function runSatelliteScan(e) {
  await withBusy(e.currentTarget, 'Fetching from NASA', async () => {
    try {
      const data = await postJson('/ndvi/refresh', undefined, 'Refreshing NDVI requires an admin sign-in.');
      toast(data.message || 'NDVI refreshed', 'success');
      loadSatellitePage();
    } catch (err) {
      toast(err.message, 'error');
    }
  });
}

//  PROJECTS

let projectsCache = [];

async function loadProjects() {
  try {
    projectsCache = await getJson('/projects');
  } catch {
    setHTML('projects-table', html`<tr><td colspan="7" class="card-sub">Projects unavailable. Is the server running?</td></tr>`);
    return;
  }
  const badge = { ACTIVE: 'green', PENDING: 'blue', REVIEW: 'amber', REJECTED: 'red', EVALUATING: 'amber' };
  setHTML('projects-table', projectsCache.length
    ? projectsCache.map(p => html`
      <tr>
        <td>${p.name}<div class="mono">${p.location || ''}${p.osm_id ? ` · OSM #${p.osm_id}` : ''}</div></td>
        <td>${p.type}</td>
        <td>${p.area_ha ? `${fmtNum(p.area_ha)} ha` : '—'}</td>
        <td>${p.claimed_co2 ? fmtNum(p.claimed_co2, 0) : '—'}</td>
        <td style="color:var(--green);font-family:var(--mono);">${p.pact_score ?? '—'}</td>
        <td style="font-family:var(--mono);">${fmtNum(p.tokens_issued || 0, 0)}</td>
        <td><span class="badge badge-${badge[p.status] || 'blue'}">${p.status}</span></td>
      </tr>`)
    : html`<tr><td colspan="7" class="card-sub">No projects registered yet</td></tr>`);
}

function toggleAddProject(show) {
  const f = document.getElementById('add-project-form');
  if (f) f.hidden = show === undefined ? !f.hidden : !show;
}

async function registerProject(e) {
  const val = id => document.getElementById(id)?.value.trim();
  const name = val('new-proj-name');
  const loc = val('new-proj-loc');
  const area = parseFloat(val('new-proj-area'));
  const co2 = parseFloat(val('new-proj-co2'));
  if (!name || !loc || !area || !co2) return toast('Fill in every field', 'error');
  await withBusy(e.currentTarget, 'Saving', async () => {
    try {
      const data = await postJson('/projects', {
        name, type: val('new-proj-type'), location: loc, area_ha: area, claimed_co2: co2,
      }, 'Registering projects requires an admin sign-in.');
      toast(`"${data.project.name}" registered`, 'success');
      document.querySelectorAll('#add-project-form input').forEach(i => { i.value = ''; });
      toggleAddProject(false);
      loadProjects();
    } catch (err) {
      toast(err.message, 'error');
    }
  });
}

//  BLOCKCHAIN

const EVENT_TITLE = { CreditMinted: 'MINT', TradeRecorded: 'TRADE', CreditRetired: 'RETIRE' };

async function loadBlockchainPage() {
  pollChainStatus();
  renderChain();
  fillMintProjects();
}

async function renderChain() {
  setHTML('chain-display', html`<div class="card-sub">Loading chain events…</div>`);
  let events;
  try {
    events = await getJson('/blockchain/recent');
  } catch {
    setHTML('chain-display', html`<div class="card-sub">Blockchain unavailable. Start the Hardhat node and refresh.</div>`);
    setHTML('chain-feed', html`<div class="feed-item" style="border-radius:0;"><div class="feed-dot red"></div><div class="feed-text">Chain unreachable</div></div>`);
    return;
  }
  renderTokenStats();
  renderChainFeed(events);
  if (!events.length) {
    setHTML('chain-display', html`<div class="card-sub">No blockchain events recorded yet.</div>`);
    return;
  }
  setHTML('chain-display', events.map((event, i) => {
    const title = EVENT_TITLE[event.event_type] || 'LEASE';
    const details = event.event_type === 'CreditMinted'
      ? `Project #${event.project_id} · PACT ${(event.pact_score_bps / 100).toFixed(2)}`
      : event.event_type === 'TradeRecorded'
        ? `${event.trade_type} · ${shortHash(event.trader)}`
        : event.event_type === 'CreditRetired'
          ? `Retired for ${shortHash(event.by)}`
          : `Contract #${event.contract_id} · ${event.milestone}`;
    return html`${i > 0 ? html`<div class="block-arrow">←</div>` : ''}
      <div class="block" ${i === 0 ? new SafeHtml('style="border-color:var(--green)"') : ''}>
        <div class="block-num">#${event.block_number}</div>
        <div class="block-hash">${copyable(event.tx_hash, shortHash(event.tx_hash))}</div>
        <div class="block-data">${title} ${fmtNum(event.amount || 0, 0)} CCT<br>${details}<br>${event.timestamp}</div>
      </div>`;
  }));
}

async function renderTokenStats() {
  try {
    const data = await getJson('/blockchain/token');
    setText('token-minted', fmtNum(data.total_minted, 0));
    setText('token-circulating', fmtNum(data.circulating, 0));
    setText('token-retired', fmtNum(data.retired, 0));
    setText('chain-circulating', compact(data.circulating));
  } catch {
    ['token-minted', 'token-circulating', 'token-retired', 'chain-circulating'].forEach(id => setText(id, '—'));
  }
}

function renderChainFeed(events) {
  if (!events.length) {
    setHTML('chain-feed', html`<div class="feed-item" style="border-radius:0;"><div class="feed-dot amber"></div><div class="feed-text">No on-chain activity yet</div></div>`);
    return;
  }
  const dot = { CreditMinted: 'green', CreditRetired: 'blue', TradeRecorded: 'amber' };
  setHTML('chain-feed', events.slice(0, 6).map(event => {
    const amount = fmtNum(event.amount || 0, 0);
    const text = event.event_type === 'CreditMinted'
      ? `MINT ${amount} CCT → ${shortHash(event.to_address)}`
      : event.event_type === 'CreditRetired'
        ? `RETIRE ${amount} CCT · ${shortHash(event.by)}`
        : event.event_type === 'TradeRecorded'
          ? `${event.trade_type} ${amount} CCT · ${shortHash(event.trader)}`
          : `LEASE #${event.contract_id} · ${event.milestone}`;
    return html`<div class="feed-item" style="border-radius:0;">
      <div class="feed-dot ${dot[event.event_type] || 'green'}"></div>
      <div class="feed-text">${text} <span>// Block #${event.block_number}</span></div>
    </div>`;
  }));
}

function updateChainStatus(data) {
  const dot = document.getElementById('chain-status-dot');
  const label = document.getElementById('chain-status-label');
  const color = data.connected ? 'var(--green)' : 'var(--red)';
  if (dot) {
    dot.style.background = color;
    dot.style.boxShadow = `0 0 8px ${color}`;
  }
  if (label) label.textContent = data.connected ? `CHAIN LIVE · BLOCK ${data.latest_block}` : 'CHAIN OFFLINE';
  setText('chain-height', data.connected ? fmtNum(data.latest_block, 0) : '—');
  setText('chain-network', data.connected ? `Chain ID ${data.network}` : 'Offline');
}

async function pollChainStatus() {
  try {
    updateChainStatus(await getJson('/blockchain/status', 5000));
  } catch {
    updateChainStatus({ connected: false });
  }
}

async function fillMintProjects() {
  const select = document.getElementById('mint-project');
  if (!select) return;
  try {
    if (!projectsCache.length) projectsCache = await getJson('/projects');
    setHTML(select, projectsCache.map(p => html`<option value="${p.id}">${p.name}</option>`));
  } catch {
    setHTML(select, html`<option value="">Projects unavailable</option>`);
  }
}

async function mintToken(e) {
  const projectId = parseInt(document.getElementById('mint-project')?.value, 10);
  const amount = parseInt(document.getElementById('mint-amount')?.value, 10);
  const pact = parseFloat(document.getElementById('mint-pact')?.value);
  const wallet = document.getElementById('mint-wallet')?.value.trim();
  if (!projectId || !amount || Number.isNaN(pact) || !wallet) return toast('Fill in every field', 'error');
  await withBusy(e.currentTarget, 'Minting', async () => {
    try {
      const data = await postJson('/credits/mint', {
        project_id: projectId, amount_cct: amount, pact_score: pact, wallet_address: wallet,
      }, 'Minting requires an admin sign-in.');
      toast(data.message, 'success');
      renderChain();
      projectsCache = [];
      loadProjects();
    } catch (err) {
      toast(`Mint failed: ${err.message}`, 'error');
    }
  });
}

//  TRADING

let tradeType = 'BUY';

function setTradeType(type) {
  tradeType = type;
  document.querySelectorAll('.trade-type-btn').forEach(btn => {
    const on = btn.dataset.tradeType === type;
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-pressed', on);
  });
}

function tradeInputs() {
  const amount = parseFloat(document.getElementById('trade-amount')?.value) || 0;
  const price = parseFloat(document.getElementById('trade-price')?.value) || 0;
  return { amount, price, subtotal: amount * price };
}

function updateTradeCalc() {
  const { subtotal } = tradeInputs();
  const fee = subtotal * 0.003;
  setText('trade-subtotal', fmtINR(subtotal));
  setText('trade-fee', fmtINR(fee));
  setText('trade-total', fmtINR(subtotal + fee));
}

async function executeTrade(e) {
  const { amount, price } = tradeInputs();
  if (!amount || !price) return toast('Enter an amount and price', 'error');
  await withBusy(e.currentTarget, 'Recording', async () => {
    try {
      await postJson('/trades', { trade_type: tradeType, amount_cct: Math.round(amount), price_inr: price },
        'Recording trades requires a company or admin sign-in.');
      toast(`${tradeType} recorded: ${fmtNum(amount, 0)} CCT at ${fmtINR(price)}`, 'success');
      loadTradingPage();
    } catch (err) {
      toast(err.message, 'error');
    }
  });
}

async function loadTradingPage() {
  updateTradeCalc();
  try {
    const d = dashboardData || await getJson('/dashboard');
    setText('t-price', fmtINR(d.cct_price_inr));
    setText('t-volume', `₹${compact(d.total_volume_inr)}`);
    setText('t-count', fmtNum(d.total_trades, 0));
    const priceInput = document.getElementById('trade-price');
    if (priceInput && !priceInput.dataset.touched) priceInput.value = d.cct_price_inr;
    updateTradeCalc();
  } catch { /* cards keep their "—" placeholders */ }
  try {
    const trades = await getJson('/trades?limit=10');
    setHTML('trades-table', trades.length
      ? trades.map(t => html`<tr>
          <td><span class="badge badge-${t.trade_type === 'BUY' ? 'green' : 'red'}">${t.trade_type}</span></td>
          <td class="mono">${fmtNum(t.amount_cct, 0)}</td>
          <td class="mono">${fmtINR(t.price_inr)}</td>
          <td class="mono">${fmtINR(t.total_inr)}</td>
          <td class="mono" style="color:var(--text3);">${fmtDate(t.traded_at)}</td>
        </tr>`)
      : html`<tr><td colspan="5" class="card-sub">No trades recorded yet</td></tr>`);
  } catch {
    setHTML('trades-table', html`<tr><td colspan="5" class="card-sub">Trades unavailable</td></tr>`);
  }
}

//  INIT

function initUI() {
  document.querySelectorAll('.nav-tab').forEach(tab => {
    tab.addEventListener('click', e => showPage(tab.dataset.page, e));
  });

  document.getElementById('btn-run-satellite')?.addEventListener('click', runSatelliteScan);
  document.getElementById('btn-refresh-chain')?.addEventListener('click', renderChain);
  document.getElementById('btn-mint-token')?.addEventListener('click', mintToken);

  document.querySelectorAll('.trade-type-btn').forEach(btn =>
    btn.addEventListener('click', () => setTradeType(btn.dataset.tradeType)));
  document.getElementById('trade-amount')?.addEventListener('input', updateTradeCalc);
  document.getElementById('trade-price')?.addEventListener('input', e => {
    e.target.dataset.touched = '1';
    updateTradeCalc();
  });
  document.getElementById('btn-trade-execute')?.addEventListener('click', executeTrade);

  document.getElementById('btn-show-add-project')?.addEventListener('click', () => toggleAddProject());
  document.getElementById('btn-register-project')?.addEventListener('click', registerProject);
  document.getElementById('btn-cancel-add-project')?.addEventListener('click', () => toggleAddProject(false));

  pollChainStatus();
  setInterval(pollChainStatus, 15000);
  loadDashboard();
  startDashboardRefresh();
}

window.addEventListener('DOMContentLoaded', initUI);

//  FOREST MAP 

let carbonMap       = null;   // Leaflet map instance
let mapMarkers      = [];     // all markers currently on map
let allMapProjects  = [];     // raw project data from backend
let activeFilter    = 'all';  // current filter selection

//Status colors for project markers and badges
const STATUS_COLOR = {
  ACTIVE:     '#22c55e',
  PENDING:    '#38bdf8',
  REVIEW:     '#f59e0b',
  REJECTED:   '#f87171',
  EVALUATING: '#a855f7',
};

function markerColor(project) {
  return STATUS_COLOR[project.status] || '#4a6152';
}

//Build a custom SVG circle marker
function makeMarkerIcon(color, size = 14) {
  return L.divIcon({
    className: '',
    html: `<div style="
      width:${size}px; height:${size}px; border-radius:50%;
      background:${color};
      border:2px solid rgba(255,255,255,0.25);
      box-shadow:0 0 8px ${color}88;
    "></div>`,
    iconSize:   [size, size],
    iconAnchor: [size / 2, size / 2],
  });
}

// Build popup HTML for a project (escaped; the button is wired on popupopen)
function buildPopup(p) {
  const color = markerColor(p);
  const ndvi = getNdviForProject(p);
  return String(html`
    <div class="popup-name">${p.name}</div>
    <div class="popup-row"><span class="popup-label">TYPE</span><span class="popup-val">${p.type}</span></div>
    <div class="popup-row"><span class="popup-label">LOCATION</span><span class="popup-val">${p.location}</span></div>
    <div class="popup-row"><span class="popup-label">AREA</span><span class="popup-val">${p.area_ha ? `${fmtNum(p.area_ha)} ha` : '—'}</span></div>
    <div class="popup-row"><span class="popup-label">CLAIMED CO₂</span><span class="popup-val amber">${p.claimed_co2 ? `${fmtNum(p.claimed_co2, 0)} tCO₂/yr` : '—'}</span></div>
    <div class="popup-row"><span class="popup-label">PACT SCORE</span><span class="popup-val green">${p.pact_score ?? 'Pending eval'}</span></div>
    <div class="popup-row"><span class="popup-label">TOKENS</span><span class="popup-val blue">${fmtNum(p.tokens_issued || 0, 0)} CCT</span></div>
    ${ndvi ? html`<div class="popup-row"><span class="popup-label">NDVI</span><span class="popup-val green">${ndvi}</span></div>` : ''}
    <span class="popup-badge" style="background:${color}22; border:1px solid ${color}55; color:${color};">${p.status}</span>
    <button class="popup-btn" type="button">View in panel →</button>`);
}

// Match NDVI data to a project by proximity
let ndviZones = [];
function getNdviForProject(p) {
  if (!p.lat) return null;
  let best = null, bestDist = 999;
  ndviZones.filter(z => z.ndvi != null).forEach(z => {
    const d = Math.abs(z.lat - p.lat) + Math.abs(z.lon - p.lon);
    if (d < bestDist) { bestDist = d; best = z; }
  });
  return best && bestDist < 0.08 ? best.ndvi : null;
}

// Initialise Leaflet map
function initMap() {
  if (carbonMap) return; // already initialised

  // Clear any old map instance from the container
  const mapContainer = document.getElementById('carbonchain-map');
  if (mapContainer && mapContainer._leaflet_id) {
    delete mapContainer._leaflet_id;
  }

  carbonMap = L.map('carbonchain-map', {
    center:    [19.15, 72.92],   // Mumbai/Thane centre
    zoom:      11,
    zoomControl: true,
  });

  // OpenStreetMap tiles (free, no API key)
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '© OpenStreetMap contributors',
    maxZoom: 18,
  }).addTo(carbonMap);

  // Region boundary circle (visual indicator)
  L.circle([19.15, 72.92], {
    radius:    35000,
    color:     '#22c55e',
    fillColor: '#22c55e',
    fillOpacity: 0.04,
    weight:    1,
    dashArray: '6 4',
  }).addTo(carbonMap);
}

// Place markers for a list of projects
function placeMarkers(projects) {
  // Clear existing
  mapMarkers.forEach(m => carbonMap.removeLayer(m));
  mapMarkers = [];

  projects.forEach(p => {
    if (!p.lat || !p.lon) return;

    const marker = L.marker([p.lat, p.lon], {
      icon: makeMarkerIcon(markerColor(p)),
    });

    marker.bindPopup(buildPopup(p), { maxWidth: 260, minWidth: 220 });
    // Leaflet stops click propagation inside popups, so wire the button directly.
    marker.on('popupopen', e => {
      e.popup.getElement()?.querySelector('.popup-btn')
        ?.addEventListener('click', () => highlightSidebarCard(p.id), { once: true });
    });

    marker.on('click', () => highlightSidebarCard(p.id));

    marker.projectId = p.id;
    marker.addTo(carbonMap);
    mapMarkers.push(marker);
  });
}

// Render the sidebar project list
function renderSidebarList(projects) {
  const list = document.getElementById('map-project-list');
  if (!list) return;

  if (!projects.length) {
    list.innerHTML = `<div style="color:var(--text3);font-family:var(--mono);font-size:12px;padding:16px 0;text-align:center;">No projects match this filter</div>`;
    return;
  }

  setHTML(list, projects.map(p => {
    const color = markerColor(p);
    const ndvi = getNdviForProject(p);
    return html`
      <div class="map-project-card" id="sidebar-card-${p.id}" ${act('flyToProject', p.id)} role="button" tabindex="0">
        <div class="map-proj-name">${p.name}</div>
        <div style="margin-bottom:4px;">
          <span class="badge" style="background:${color}22; border:1px solid ${color}55; color:${color}; font-size:9px;">${p.status}</span>
          <span style="font-family:var(--mono); font-size:10px; color:var(--text3); margin-left:6px;">${p.type}</span>
        </div>
        <div class="map-proj-meta">
          <span>${p.area_ha ? `${fmtNum(p.area_ha)} ha` : '—'}</span>
          <span>${p.claimed_co2 ? `${fmtNum(p.claimed_co2, 0)} tCO₂` : '—'}</span>
          ${p.pact_score ? html`<span style="color:var(--green);">PACT ${p.pact_score}</span>` : ''}
        </div>
        ${ndvi ? html`
          <div class="map-proj-ndvi">
            <span style="color:var(--text3);">NDVI</span>
            <span style="color:var(--green); margin-left:6px;">${ndvi}</span>
            <div class="ndvi-bar"><div class="ndvi-fill" style="width:${ndvi * 100}%;"></div></div>
          </div>` : ''}
      </div>`;
  }));
}

// Fly to a project on the map
function flyToProject(projectId) {
  highlightSidebarCard(projectId);
  const p = allMapProjects.find(x => x.id === projectId);
  if (!p || !p.lat || !carbonMap) return;
  // flyTo divides by the map size and the travel distance, so it yields NaN when
  // the container was hidden (size 0) or the view is already there; jump instead.
  carbonMap.invalidateSize();
  const size = carbonMap.getSize();
  const target = L.latLng(p.lat, p.lon);
  const already = carbonMap.getZoom() === 14 && carbonMap.getCenter().distanceTo(target) < 1;
  if (!size.x || !size.y || already) {
    carbonMap.setView(target, 14);
  } else {
    carbonMap.flyTo(target, 14, { duration: 1.2 });
  }

  mapMarkers.find(m => m.projectId === projectId)?.openPopup();
}

function highlightSidebarCard(projectId) {
  document.querySelectorAll('.map-project-card').forEach(c => c.classList.remove('highlighted'));
  const card = document.getElementById(`sidebar-card-${projectId}`);
  if (card) {
    card.classList.add('highlighted');
    card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
}

// Apply filter
function applyMapFilter(filter) {
  activeFilter = filter;
  document.querySelectorAll('.map-filter-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.filter === filter);
  });

  const filtered = filter === 'all'
    ? allMapProjects
    : allMapProjects.filter(p => p.status === filter || p.type === filter);

  placeMarkers(filtered);
  renderSidebarList(filtered);

  const countEl = document.getElementById('map-project-count');
  if (countEl) countEl.textContent = `${filtered.length} projects`;
}

// Load weather into sidebar
async function loadMapWeather() {
  const el = document.getElementById('weather-content');
  if (!el) return;
  try {
    const data = await getJson('/weather/mumbai');
    const c    = data.current;
    setHTML(el, html`
      <div class="weather-grid">
        <div class="weather-item">
          <div class="weather-label">Temp</div>
          <div class="weather-value">${c.temperature_c}°C</div>
        </div>
        <div class="weather-item">
          <div class="weather-label">Rain</div>
          <div class="weather-value">${c.precipitation_mm}<span style="font-size:12px;font-family:var(--mono);"> mm</span></div>
        </div>
        <div class="weather-item">
          <div class="weather-label">Wind</div>
          <div class="weather-value">${c.windspeed_kmh}<span style="font-size:12px;font-family:var(--mono);"> km/h</span></div>
        </div>
        <div class="weather-item">
          <div class="weather-label">Humidity</div>
          <div class="weather-value">${c.humidity_pct ?? '—'}<span style="font-size:12px;font-family:var(--mono);">%</span></div>
        </div>
      </div>
      <div style="font-family:var(--mono); font-size:9px; color:var(--text3); margin-top:8px;">// Open-Meteo · Live</div>`);
  } catch (e) {
    el.innerHTML = `<span style="font-family:var(--mono); font-size:11px; color:var(--text3);">Backend offline</span>`;
  }
}

// Load NDVI summary into sidebar 
async function loadMapNdvi() {
  const el = document.getElementById('ndvi-summary');
  if (!el) return;
  try {
    const data = await getJson('/ndvi/mumbai');
    ndviZones  = data.zones;

    const measured = data.zones.filter(z => z.ndvi != null);
    const avg = measured.length ? (measured.reduce((s, z) => s + z.ndvi, 0) / measured.length).toFixed(2) : '—';
    setHTML(el, html`
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
        <span style="font-family:var(--mono); font-size:10px; color:var(--text3);">AVG NDVI</span>
        <span style="font-family:var(--display); font-size:24px; color:var(--green);">${avg}</span>
      </div>
      ${data.zones.map(z => html`
        <div style="margin-bottom:8px;">
          <div style="display:flex; justify-content:space-between; font-size:11px; margin-bottom:2px;">
            <span style="color:var(--text2);">${z.name.split(' ').slice(0,3).join(' ')}</span>
            <span style="font-family:var(--mono); color:var(--green);">${z.ndvi ?? '—'}</span>
          </div>
          <div class="ndvi-bar"><div class="ndvi-fill" style="width:${(z.ndvi || 0) * 100}%;"></div></div>
        </div>`)}
      <div style="font-family:var(--mono); font-size:9px; color:var(--text3); margin-top:4px;">// NASA MODIS MOD13Q1</div>`);
  } catch (e) {
    el.innerHTML = `<span style="font-family:var(--mono); font-size:11px; color:var(--text3);">Backend offline</span>`;
  }
}

// Main loader — called when Map tab is clicked
async function loadMapPage() {
  // Step 1: init Leaflet (safe to call multiple times)
  initMap();

  // Step 2: fix Leaflet tile rendering bug when page was hidden
  setTimeout(() => carbonMap.invalidateSize(), 100);

  // Step 3: fetch NDVI first (used inside project cards)
  await loadMapNdvi();

  // Step 4: fetch real projects from backend
  try {
    allMapProjects = await getJson('/projects');
    applyMapFilter(activeFilter);
  } catch (e) {
    allMapProjects = [];
    setHTML('map-project-list', html`<div class="card-sub" style="padding:16px 0;text-align:center;">Projects unavailable. Is the server running?</div>`);
    setText('map-project-count', '—');
  }

  // Step 5: load live weather
  loadMapWeather();

  // Step 6: enable parcel drawing on map
  initParcelDrawing();
}

//  PARCEL DRAWING & AGBD ANALYSIS

let drawControl   = null;
let drawnLayer    = null;
let parcelLayer   = null;
let currentParcel = null;
let ndviOverlay   = null;

function initParcelDrawing() {
  if (!carbonMap || drawControl) return;

  drawnLayer = new L.FeatureGroup();
  carbonMap.addLayer(drawnLayer);

  drawControl = new L.Control.Draw({
    draw: {
      polygon: {
        allowIntersection: false,
        shapeOptions: { color: '#22c55e', fillColor: '#22c55e', fillOpacity: 0.15, weight: 2 },
      },
      polyline: false, rectangle: false, circle: false, circlemarker: false, marker: false,
    },
    edit: { featureGroup: drawnLayer, remove: true },
  });
  carbonMap.addControl(drawControl);

  carbonMap.on(L.Draw.Event.CREATED, e => {
    drawnLayer.clearLayers();
    parcelLayer = e.layer;
    drawnLayer.addLayer(parcelLayer);
    currentParcel = null;
    if (ndviOverlay) { carbonMap.removeLayer(ndviOverlay); ndviOverlay = null; }
    const btn = document.getElementById('btn-analyze-parcel');
    if (btn) btn.disabled = false;
    toast('Parcel drawn — click Analyze Biomass');
  });

  carbonMap.on(L.Draw.Event.DELETED, () => {
    parcelLayer = null;
    currentParcel = null;
    clearParcelResults();
    const btn = document.getElementById('btn-analyze-parcel');
    if (btn) btn.disabled = true;
  });
}

function getDrawnGeoJSON() {
  if (!parcelLayer) return null;
  return parcelLayer.toGeoJSON().geometry;
}

async function saveAndAnalyzeParcel() {
  const geometry = getDrawnGeoJSON();
  if (!geometry) {
    toast('Draw a parcel polygon on the map first');
    return;
  }

  const name = document.getElementById('parcel-name')?.value?.trim() || 'Land Parcel';
  const btn = document.getElementById('btn-analyze-parcel');
  const resultsEl = document.getElementById('parcel-results');

  if (btn) { btn.disabled = true; btn.textContent = '⟳ Analyzing...'; }
  if (resultsEl) {
    resultsEl.innerHTML = '<div class="parcel-results-placeholder">Running Sentinel-2 + GEDI analysis...</div>';
  }

  try {
    let parcelId = currentParcel?.id;
    let areaHa = currentParcel?.area_ha;

    if (!parcelId) {
      const createData = await postJson('/parcels', { name, geometry, location_label: 'Mumbai / Thane' });
      parcelId = createData.parcel.id;
      areaHa = createData.parcel.area_ha;
      currentParcel = { id: parcelId, geometry, area_ha: areaHa };
    }

    const analyzeData = await postJson(`/parcels/${parcelId}/analyze`, { carbon_fraction: 0.47 });
    renderParcelResults(analyzeData.assessment, areaHa);
    toast(`Analysis ${analyzeData.assessment.status} — ${name}`);
  } catch (e) {
    if (resultsEl) {
      setHTML(resultsEl, html`<div style="color:var(--red);font-family:var(--mono);font-size:12px;padding:16px 0;text-align:center;">${e.message}</div>`);
    }
    toast(`Analysis failed: ${e.message}`, 'error');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '⟳ Analyze Biomass'; }
  }
}

function renderParcelResults(assessment, areaHa) {
  const el = document.getElementById('parcel-results');
  const disclaimer = document.getElementById('parcel-disclaimer');
  if (!el) return;

  const statusColor = assessment.status === 'COMPLETE' ? 'var(--green)' : 'var(--amber)';
  const carbon = assessment.carbon || {};
  const agbd = assessment.mean_agbd;

  setHTML(el, html`
    <span class="parcel-status-badge" style="background:${statusColor}22;border:1px solid ${statusColor}55;color:${statusColor};">${assessment.status}</span>
    <div class="parcel-stat-row"><span class="parcel-stat-label">AREA</span><span class="parcel-stat-val">${areaHa != null ? Number(areaHa).toFixed(2) : '—'} ha</span></div>
    ${agbd != null ? html`<div class="parcel-stat-row"><span class="parcel-stat-label">MEAN AGBD</span><span class="parcel-stat-val">${agbd} Mg/ha</span></div>` : ''}
    ${assessment.total_biomass_mg != null ? html`<div class="parcel-stat-row"><span class="parcel-stat-label">TOTAL BIOMASS</span><span class="parcel-stat-val amber">${Number(assessment.total_biomass_mg).toLocaleString()} Mg</span></div>` : ''}
    ${carbon.carbon_stock_mgc != null ? html`<div class="parcel-stat-row"><span class="parcel-stat-label">CARBON STOCK</span><span class="parcel-stat-val blue">~${Number(carbon.carbon_stock_mgc).toLocaleString()} Mg C</span></div>` : ''}
    ${carbon.co2e_tonnes != null ? html`<div class="parcel-stat-row"><span class="parcel-stat-label">CO₂e (est.)</span><span class="parcel-stat-val">~${Number(carbon.co2e_tonnes).toLocaleString()} tCO₂e</span></div>` : ''}
    ${assessment.ndvi_mean != null ? html`<div class="parcel-stat-row"><span class="parcel-stat-label">NDVI (S2)</span><span class="parcel-stat-val" style="font-size:14px;">${assessment.ndvi_mean}</span></div>` : ''}
    ${assessment.evi_mean != null ? html`<div class="parcel-stat-row"><span class="parcel-stat-label">EVI (S2)</span><span class="parcel-stat-val" style="font-size:14px;">${assessment.evi_mean}</span></div>` : ''}
    ${assessment.gedi_footprint_count != null ? html`<div class="parcel-stat-row"><span class="parcel-stat-label">GEDI FOOTPRINTS</span><span class="parcel-stat-val" style="font-size:14px;">${assessment.gedi_footprint_count}</span></div>` : ''}
    <div style="font-family:var(--mono);font-size:9px;color:var(--text3);margin-top:10px;">// ${assessment.model_name || 'Model'} v${assessment.model_version || '?'}</div>
    ${assessment.notes ? html`<div style="font-family:var(--mono);font-size:10px;color:var(--amber);margin-top:8px;line-height:1.5;">${assessment.notes}</div>` : ''}
  `);

  if (disclaimer) disclaimer.style.display = 'block';

  if (assessment.raster_url && parcelLayer && carbonMap) {
    if (ndviOverlay) carbonMap.removeLayer(ndviOverlay);
    ndviOverlay = L.imageOverlay(`${BACKEND}${assessment.raster_url}`, parcelLayer.getBounds(), { opacity: 0.65 });
    ndviOverlay.addTo(carbonMap);
  }
}

function clearParcelResults() {
  const el = document.getElementById('parcel-results');
  const disclaimer = document.getElementById('parcel-disclaimer');
  if (el) el.innerHTML = 'Draw a polygon on the map, then click Analyze Biomass.';
  if (disclaimer) disclaimer.style.display = 'none';
  if (ndviOverlay && carbonMap) { carbonMap.removeLayer(ndviOverlay); ndviOverlay = null; }
}

function clearParcelDrawing() {
  if (drawnLayer) drawnLayer.clearLayers();
  parcelLayer = null;
  currentParcel = null;
  clearParcelResults();
  const btn = document.getElementById('btn-analyze-parcel');
  if (btn) btn.disabled = true;
}

function resetParcelState() {
  drawControl = null;
  drawnLayer = null;
  parcelLayer = null;
  currentParcel = null;
  ndviOverlay = null;
  clearParcelResults();
  const btn = document.getElementById('btn-analyze-parcel');
  if (btn) btn.disabled = true;
}

function initParcelUI() {
  document.getElementById('btn-draw-parcel')?.addEventListener('click', () => {
    if (!carbonMap) { toast('Open the Forest Map tab first'); return; }
    initParcelDrawing();
    new L.Draw.Polygon(carbonMap, drawControl.options.draw.polygon).enable();
    toast('Click map to draw corners — double-click to finish');
  });

  document.getElementById('btn-clear-parcel')?.addEventListener('click', clearParcelDrawing);
  document.getElementById('btn-analyze-parcel')?.addEventListener('click', saveAndAnalyzeParcel);
}

// Wire up map filter buttons 
function initMapUI() {
  document.querySelectorAll('.map-filter-btn').forEach(btn => {
    btn.addEventListener('click', () => applyMapFilter(btn.dataset.filter));
  });

  const refreshBtn = document.getElementById('btn-refresh-map');
  if (refreshBtn) refreshBtn.addEventListener('click', () => {
    if (carbonMap) carbonMap.remove();
    carbonMap = null;
    allMapProjects = [];
    ndviZones = [];
    resetParcelState();
    document.getElementById('map-project-list').innerHTML = '<div style="color:var(--text3);font-family:var(--mono);font-size:12px;padding:20px 0;text-align:center;">Refreshing...</div>';
    loadMapPage();
  });
}

// Hook map into existing showPage
const _origShowPage = window.showPage;
window.showPage = function(pageId, event) {
  _origShowPage(pageId, event);
  if (pageId === 'map') loadMapPage();
  if (pageId === 'calculator') {
    initCalculator();
    recalcFootprint();
  }
};

// Init map UI buttons on DOM ready
window.addEventListener('DOMContentLoaded', () => { initMapUI(); initParcelUI(); });

//  CARBON FOOTPRINT CALCULATOR

// Sector default emission presets
const SECTOR_PRESETS = {
  manufacturing: { scope1: 12400, scope2: 8200,  scope3: 31000 },
  it:            { scope1: 800,   scope2: 4200,  scope3: 9500  },
  finance:       { scope1: 400,   scope2: 2800,  scope3: 6200  },
  retail:        { scope1: 2100,  scope2: 3400,  scope3: 18000 },
  transport:     { scope1: 18000, scope2: 2100,  scope3: 12000 },
  construction:  { scope1: 9800,  scope2: 5600,  scope3: 22000 },
  hospitality:   { scope1: 3200,  scope2: 6100,  scope3: 8400  },
  healthcare:    { scope1: 2800,  scope2: 5200,  scope3: 11000 },
};

let calcDonutChart = null;

// Update sector presets when dropdown changes 
function updateCalcSector() {
  const sector  = document.getElementById('calc-sector')?.value;
  const preset  = SECTOR_PRESETS[sector];
  if (!preset) return;
  document.getElementById('calc-scope1').value = preset.scope1;
  document.getElementById('calc-scope2').value = preset.scope2;
  document.getElementById('calc-scope3').value = preset.scope3;
  recalcFootprint();
}

// Update reduction label
function updateReductionLabel() {
  const val = document.getElementById('calc-reduction')?.value;
  const el  = document.getElementById('calc-reduction-val');
  if (el) el.textContent = val + '%';
}

// Core calculation (runs live as user types)
function recalcFootprint() {
  const s1       = parseFloat(document.getElementById('calc-scope1')?.value) || 0;
  const s2       = parseFloat(document.getElementById('calc-scope2')?.value) || 0;
  const s3       = parseFloat(document.getElementById('calc-scope3')?.value) || 0;
  const redPct   = parseFloat(document.getElementById('calc-reduction')?.value) || 0;
  const total    = s1 + s2 + s3;
  const after    = Math.round(total * (1 - redPct / 100));
  const cct      = after;
  const cost     = cct * 1240;

  // Update summary cards
  const fmt = n => n.toLocaleString('en-IN');
  const setEl = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };

  setEl('calc-total-display', fmt(total));
  setEl('calc-after-display', fmt(after));
  setEl('calc-cct-display',   fmt(cct));
  setEl('calc-cost-display',  '₹' + (cost >= 1e7 ? (cost/1e7).toFixed(1) + 'Cr' : (cost/1e5).toFixed(1) + 'L'));

  // Update donut chart
  updateCalcChart(s1, s2, s3);
}

// Donut chart
function updateCalcChart(s1, s2, s3) {
  const ctx = document.getElementById('calc-chart');
  if (!ctx) return;

  if (calcDonutChart) {
    calcDonutChart.data.datasets[0].data = [s1, s2, s3];
    calcDonutChart.update();
    return;
  }

  calcDonutChart = new Chart(ctx, {
    type: 'doughnut',
    data: {
      labels:   ['Scope 1 (Direct)', 'Scope 2 (Energy)', 'Scope 3 (Value Chain)'],
      datasets: [{
        data:            [s1, s2, s3],
        backgroundColor: ['#f87171', '#f59e0b', '#38bdf8'],
        borderColor:     ['#0e1610'],
        borderWidth:     3,
        hoverOffset:     6,
      }],
    },
    options: {
      responsive:          true,
      maintainAspectRatio: false,
      cutout:              '68%',
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: ctx => ` ${ctx.label}: ${ctx.parsed.toLocaleString('en-IN')} tCO₂`
          }
        }
      },
    },
  });
}

// Offset plan from the backend: Claude when the server has an API key, otherwise a
// deterministic rule-based plan. Quantities and costs are computed server-side.
async function runCalcAI(e) {
  const val = id => document.getElementById(id)?.value;
  const body = {
    company: (val('calc-company') || 'Company').trim().slice(0, 120),
    sector: val('calc-sector') || 'manufacturing',
    scope1: parseFloat(val('calc-scope1')) || 0,
    scope2: parseFloat(val('calc-scope2')) || 0,
    scope3: parseFloat(val('calc-scope3')) || 0,
    reduction_pct: parseFloat(val('calc-reduction')) || 0,
    target_year: parseInt(val('calc-year'), 10) || 2030,
    project_type: val('calc-proj-type') || 'any',
  };
  if (body.scope1 + body.scope2 + body.scope3 <= 0) return toast('Enter at least one emissions figure', 'error');

  const result = document.getElementById('calc-ai-result');
  const placeholder = document.getElementById('calc-ai-placeholder');
  if (placeholder) placeholder.style.display = 'none';
  if (result) {
    result.style.display = 'block';
    setHTML(result, html`<div class="card-sub" style="padding:20px 0;text-align:center;"><span class="spinner"></span> Building your offset plan…</div>`);
  }
  await withBusy(e.currentTarget, 'Analysing', async () => {
    try {
      renderCalcResult(await postJson('/calculator/recommend', body));
    } catch (err) {
      setHTML(result, html`<div class="card-sub" style="color:var(--red);padding:20px 0;text-align:center;">${err.message}</div>`);
    }
  });
}

function renderCalcResult(r) {
  const result = document.getElementById('calc-ai-result');
  if (!result) return;
  const uColor = { LOW: 'green', MEDIUM: 'amber', HIGH: 'red', CRITICAL: 'red' }[r.urgency] || 'amber';
  const s1 = parseFloat(document.getElementById('calc-scope1')?.value) || 0;
  const s2 = parseFloat(document.getElementById('calc-scope2')?.value) || 0;
  const s3 = parseFloat(document.getElementById('calc-scope3')?.value) || 0;
  const total = r.total_tco2e || 1;
  const pct = v => Math.round((v / total) * 100);
  const bar = (label, v, color, strong) => html`
    <div class="calc-pathway-row">
      <span class="calc-pathway-label" ${strong ? new SafeHtml('style="color:var(--green);"') : ''}>${label}</span>
      <div class="calc-pathway-bar-wrap"><div class="calc-pathway-fill" style="width:${pct(v)}%; background:${color};"></div></div>
      <span class="calc-pathway-val">${fmtNum(v, 0)}</span>
    </div>`;

  setHTML(result, html`
    <div style="display:flex; align-items:flex-start; gap:12px; margin-bottom:16px; padding-bottom:16px; border-bottom:1px solid var(--border);">
      <span class="badge badge-${uColor}" style="flex-shrink:0; margin-top:2px;">${r.urgency} urgency</span>
      <div style="font-size:13px; color:var(--text2); line-height:1.6;">${r.summary}</div>
    </div>

    <div class="card-title" style="margin-bottom:10px;">// Emission pathway</div>
    <div class="calc-pathway">
      ${bar('Scope 1', s1, '#f87171')}
      ${bar('Scope 2', s2, '#f59e0b')}
      ${bar('Scope 3', s3, '#38bdf8')}
      ${bar('To offset', r.residual_tco2e, '#22c55e', true)}
    </div>

    <div class="card-title" style="margin:16px 0 10px;">// Recommended projects</div>
    ${r.recommended_projects.length
      ? r.recommended_projects.map(p => html`
        <div class="calc-project-match">
          <div class="calc-project-match-name">${p.name}</div>
          <div class="calc-project-match-row"><span>CCT</span><span style="color:var(--green);">${fmtNum(p.cct_to_buy, 0)}</span></div>
          <div class="calc-project-match-row"><span>Indicative cost</span><span style="color:var(--amber);">${fmtINR(p.cost_inr)}</span></div>
          <div style="font-size:11px; color:var(--text3); margin-top:6px; line-height:1.5;">${p.reason}</div>
        </div>`)
      : html`<div class="card-sub">No active projects are available right now.</div>`}

    <div class="card-title" style="margin:16px 0 10px;">// Internal reduction tips</div>
    ${r.reduction_tips.map(t => html`
      <div style="font-size:12px; color:var(--text2); padding:6px 0; border-bottom:1px solid var(--border); display:flex; gap:8px; line-height:1.5;">
        <span style="color:var(--green); flex-shrink:0;">→</span>${t}
      </div>`)}

    <div style="background:rgba(248,113,113,0.06); border:1px solid rgba(248,113,113,0.2); border-radius:6px; padding:12px 14px; margin-top:16px;">
      <div style="font-family:var(--mono); font-size:10px; color:var(--red); margin-bottom:4px;">⚠ RISK</div>
      <div style="font-size:12px; color:var(--text2);">${r.risk_note}</div>
    </div>

    <div style="display:flex; justify-content:space-between; align-items:center; margin-top:16px; padding:14px; background:var(--bg3); border-radius:6px;">
      <span style="font-family:var(--mono); font-size:11px; color:var(--text3);">NET ZERO TARGET</span>
      <span style="font-family:var(--display); font-size:32px; color:var(--green);">${r.net_zero_year}</span>
    </div>

    <a class="btn btn-green btn-full" style="margin-top:16px;text-decoration:none;" href="login.html#register">Lease verified land to offset →</a>
    <div class="calc-source-plan">
      ${r.source === 'claude' ? 'Plan written by Claude from live project data.' : 'Rule-based plan from live project data.'}
      Costs use the indicative price of ${fmtINR(r.cct_price_inr)} per CCT.
    </div>`);
}

let calculatorWired = false;

function initCalculator() {
  if (calculatorWired) return;
  calculatorWired = true;
  document.getElementById('calc-sector')?.addEventListener('change', updateCalcSector);
  ['calc-scope1', 'calc-scope2', 'calc-scope3', 'calc-year'].forEach(id =>
    document.getElementById(id)?.addEventListener('input', recalcFootprint));
  document.getElementById('calc-reduction')?.addEventListener('input', () => {
    updateReductionLabel();
    recalcFootprint();
  });
  document.getElementById('btn-calc-ai')?.addEventListener('click', runCalcAI);
  recalcFootprint();
}

window.addEventListener('DOMContentLoaded', () => {
  if (document.getElementById('page-calculator')) initCalculator();
});
