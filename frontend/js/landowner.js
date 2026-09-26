const user = requireRole('landowner');
if (!user) throw new Error('unauthorized');

initPortalHeader(user, 'Landowner');

// Latest data from each loader; the overview is derived from it.
const state = { parcels: null, kyc: null, listings: null, inquiries: null, contracts: null };

// ── Analysis results persist per parcel across reloads ──
const ANALYSIS_STORAGE_KEY = 'carbonchain_land_analysis_v2';
const analysisResults = new Map();
try {
  Object.entries(JSON.parse(localStorage.getItem(ANALYSIS_STORAGE_KEY) || '{}'))
    .forEach(([k, v]) => analysisResults.set(k, v));
} catch {
  try { localStorage.removeItem(ANALYSIS_STORAGE_KEY); } catch { /* storage unavailable */ }
}

function saveAnalysisResults() {
  try {
    localStorage.setItem(ANALYSIS_STORAGE_KEY, JSON.stringify(Object.fromEntries(analysisResults)));
  } catch { /* storage unavailable: results just won't persist */ }
}

// ── Overview ──
function renderOverview() {
  const { parcels, kyc, listings, inquiries, contracts } = state;
  if (!parcels || !kyc || !listings) return;
  const anyVerified = parcels.some(p => p.verification_status === 'VERIFIED');
  const anyRejected = parcels.some(p => p.verification_status === 'REJECTED');
  const issued = listings.some(l => l.issuance?.status === 'ISSUED');
  const inIssuance = listings.some(l => l.issuance && l.issuance.status !== 'REJECTED');

  const steps = [
    { title: 'Register land', done: parcels.length > 0, tab: 'land', cta: 'Draw boundary',
      hint: parcels.length ? `${parcels.length} parcel(s) registered` : 'Draw your boundary and upload a document' },
    { title: 'Land verified', done: anyVerified, tab: 'land', cta: 'View parcels',
      hint: anyVerified ? 'Ownership confirmed' : anyRejected ? 'A parcel was rejected. See admin notes' : parcels.length ? 'Awaiting admin review' : 'After registration' },
    { title: 'KYC verified', done: kyc.status === 'VERIFIED', tab: 'kyc', cta: kyc.status === 'NOT_STARTED' ? 'Start KYC' : 'View KYC',
      hint: { VERIFIED: 'Identity confirmed', SUBMITTED: 'Awaiting admin review', UNDER_REVIEW: 'Under review', REJECTED: 'Rejected. Please resubmit' }[kyc.status] || 'Submit your identity details' },
    { title: 'Publish listing', done: listings.length > 0, tab: 'listings', cta: 'Publish',
      hint: listings.length ? `${listings.length} listing(s) live` : 'Needs verified land and KYC' },
    { title: 'Credits issued', done: issued, tab: 'listings', cta: inIssuance ? 'Track issuance' : 'Submit for verification',
      hint: issued ? 'Registry serial assigned' : inIssuance ? 'Verification in progress' : 'Submit a listing to a VVB' },
  ];
  const current = steps.findIndex(s => !s.done);
  setHTML('onboarding', steps.map((s, i) => html`
    <li class="${s.done ? 'done' : i === current ? 'current' : ''}">
      <div class="step-title">${s.title}</div>
      <div class="step-hint">${s.hint}</div>
      ${i === current ? html`<button class="step-cta" type="button" ${act('showTab', s.tab)}>${s.cta} →</button>` : ''}
    </li>`));

  const openInq = (inquiries || []).filter(i => i.status === 'SUBMITTED').length;
  const toSign = (contracts || []).filter(c => !c.landowner_signed).length;
  const totalHa = parcels.reduce((a, p) => a + (p.area_ha || 0), 0);
  const tile = (label, value, hint, tab, tone) => html`
    <button class="kpi" type="button" ${act('showTab', tab)}>
      <div class="kpi-label">${label}</div><div class="kpi-value ${tone || ''}">${value}</div><div class="kpi-hint">${hint}</div>
    </button>`;
  setHTML('owner-kpis', [
    tile('Registered land', fmtNum(totalHa), `hectares across ${parcels.length} parcel(s)`, 'land'),
    tile('Listings', listings.length, issued ? 'with issued credits' : 'published to companies', 'listings'),
    tile('New inquiries', openInq, 'awaiting your response', 'leases', openInq ? 'warn' : ''),
    tile('Contracts to sign', toSign, 'awaiting your signature', 'leases', toSign ? 'warn' : ''),
  ]);
  setTabBadge('leases', openInq + toSign);
}

// ── Map & boundary ──
let map, drawControl, drawnLayer, parcelLayer = null;

function initMap() {
  if (map) return;
  map = L.map('owner-map').setView([19.15, 72.92], 11);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 18, attribution: '&copy; OpenStreetMap contributors',
  }).addTo(map);
  L.circle([19.15, 72.92], { radius: 35000, color: '#22c55e', fillOpacity: 0.03, weight: 1, dashArray: '4 4' }).addTo(map);

  drawnLayer = new L.FeatureGroup().addTo(map);
  drawControl = new L.Control.Draw({
    draw: {
      polygon: {
        allowIntersection: false,
        shapeOptions: { color: '#22c55e', fillColor: '#22c55e', fillOpacity: 0.2, weight: 2 },
      },
      polyline: false, rectangle: false, circle: false, circlemarker: false, marker: false,
    },
    edit: { featureGroup: drawnLayer, remove: true },
  });
  map.addControl(drawControl);

  map.on(L.Draw.Event.CREATED, e => {
    drawnLayer.clearLayers();
    parcelLayer = e.layer;
    drawnLayer.addLayer(parcelLayer);
    updateBoundaryPreview(parcelLayer);
    document.getElementById('btn-register-land').disabled = false;
    toast('Boundary captured. Complete the document details and submit.', 'success');
  });
  map.on(L.Draw.Event.EDITED, () => { if (parcelLayer) updateBoundaryPreview(parcelLayer); });
  map.on(L.Draw.Event.DELETED, clearBoundary);
}

document.addEventListener('tabshown', e => {
  if (e.detail !== 'land') return;
  initMap();
  setTimeout(() => map.invalidateSize(), 50);
});

function clearBoundary() {
  if (drawnLayer) drawnLayer.clearLayers();
  parcelLayer = null;
  document.getElementById('stat-boundary').textContent = 'Not drawn';
  document.getElementById('stat-area').textContent = '—';
  document.getElementById('stat-lat').textContent = '—';
  document.getElementById('stat-lon').textContent = '—';
  document.getElementById('btn-register-land').disabled = true;
}

/** Client-side preview only — server values are authoritative */
function updateBoundaryPreview(layer) {
  const coords = layer.toGeoJSON().geometry.coordinates[0];
  let area = 0;
  const earthRadius = 6378137;
  for (let i = 0; i < coords.length - 1; i++) {
    const [lon1, lat1] = coords[i];
    const [lon2, lat2] = coords[i + 1];
    area += ((lon2 - lon1) * Math.PI / 180) * (2 + Math.sin(lat1 * Math.PI / 180) + Math.sin(lat2 * Math.PI / 180));
  }
  area = Math.abs(area) * earthRadius * earthRadius / 2;
  let cLat = 0, cLon = 0;
  coords.slice(0, -1).forEach(c => { cLon += c[0]; cLat += c[1]; });
  cLat /= (coords.length - 1);
  cLon /= (coords.length - 1);

  document.getElementById('stat-boundary').textContent = 'Captured ✓';
  document.getElementById('stat-area').textContent = `${(area / 10000).toFixed(4)} ha (preview)`;
  document.getElementById('stat-lat').textContent = cLat.toFixed(6);
  document.getElementById('stat-lon').textContent = cLon.toFixed(6);
}

document.getElementById('btn-draw-boundary').addEventListener('click', () => {
  initMap();
  map.invalidateSize();
  new L.Draw.Polygon(map, drawControl.options.draw.polygon).enable();
  toast('Click each corner of your land. Click the first point again to finish.');
});

document.getElementById('btn-clear-boundary').addEventListener('click', clearBoundary);

document.getElementById('btn-register-land').addEventListener('click', async e => {
  if (!parcelLayer) return toast('Draw your land boundary on the map first', 'error');
  const formEl = document.getElementById('land-form');
  if (!formEl.reportValidity()) return;

  const val = id => document.getElementById(id).value.trim();
  const docInput = document.getElementById('land-document');
  if (docInput.files[0].size > 10 * 1024 * 1024) return toast('Document is larger than 10 MB', 'error');

  const form = new FormData();
  form.append('geometry', JSON.stringify(parcelLayer.toGeoJSON().geometry));
  form.append('survey_number', val('survey-number'));
  form.append('plot_number', val('plot-number'));
  form.append('village', val('village'));
  form.append('taluka', val('taluka'));
  form.append('district', val('district'));
  form.append('document_type', val('document-type'));
  form.append('declared_area_document_ha', val('declared-area'));
  form.append('document', docInput.files[0]);

  await withBusy(e.currentTarget, 'Submitting', async () => {
    try {
      const data = await apiJson('/landowner/land/register', { method: 'POST', body: form });
      toast(`Land submitted. ${data.area_ha} ha computed from your boundary.`, 'success');
      clearBoundary();
      formEl.reset();
      guarded('my-land', loadMyLand);
    } catch (err) { toast(err.message, 'error'); }
  });
});

// ── Parcels ──
function renderAnalysis(parcelId) {
  const r = analysisResults.get(String(parcelId));
  if (!r) return '';
  if (r.error) return html`<div class="analysis"><div class="callout callout-bad" style="margin:0;">${r.error}</div></div>`;
  const range = x => (x && x.min != null ? `${fmtNum(x.min)}–${fmtNum(x.max)}` : '—');
  return html`<div class="analysis">
    <div class="item-sub">Satellite analysis · ${fmtDate(r.at)}</div>
    <dl class="kv">
      <div><dt>Annual potential</dt><dd class="good">${range(r.annual)} tCO₂e/yr</dd></div>
      <div><dt>Net creditable</dt><dd>${range(r.net)} tCO₂e/yr</dd></div>
      <div><dt>Mean NDVI</dt><dd>${r.ndvi ?? '—'}</dd></div>
      <div><dt>Biomass (AGBD)</dt><dd>${r.agbd != null ? `${fmtNum(r.agbd)} Mg/ha` : '—'}</dd></div>
      <div><dt>Additionality</dt><dd>${r.additionality != null ? `${r.additionality}%` : '—'}</dd></div>
      <div><dt>NDVI trend</dt><dd>${r.trend || '—'}</dd></div>
    </dl>
    <div class="item-body">Source: ${r.source || '—'}${r.model ? ` · ${r.model}` : ''}</div>
    <div class="analysis-note">${r.disclaimer}</div>
  </div>`;
}

async function loadMyLand() {
  setHTML('my-land', loadingState());
  const parcels = await apiJson('/landowner/land');
  state.parcels = parcels;
  renderOverview();

  const select = document.getElementById('listing-parcel-id');
  const verified = parcels.filter(p => p.verification_status === 'VERIFIED');
  setHTML(select, verified.length
    ? verified.map(p => html`<option value="${p.id}">Survey ${p.survey_number} · ${fmtNum(p.area_ha)} ha (${p.village})</option>`)
    : html`<option value="">${parcels.length ? 'Awaiting land verification' : 'Register land first'}</option>`);

  if (!parcels.length) {
    setHTML('my-land', emptyState('No land registered yet', 'Use the form above to draw your boundary and upload a document.'));
    return;
  }
  setHTML('my-land', html`<div class="item-list cols-2">${parcels.map(p => html`
    <article class="listing-card">
      <div class="item-head"><h3>Survey ${p.survey_number} / Plot ${p.plot_number}</h3>${pill(p.verification_status)}</div>
      <div class="item-sub">${p.village}, p.taluka, ${p.district}</div>
      <dl class="kv">
        <div><dt>Drawn area</dt><dd class="good">${fmtNum(p.area_ha, 4)} ha</dd></div>
        <div><dt>Document area</dt><dd class="${p.area_mismatch_flag ? 'warn' : ''}">${fmtNum(p.declared_area_document_ha, 4)} ha</dd></div>
      </dl>
      <div class="item-body">${docTypeLabel(p.document_type)} · Centroid <span class="mono">${p.centroid_lat}, ${p.centroid_lon}</span></div>
      ${p.area_mismatch_flag ? html`<div class="callout callout-warn">Drawn and document areas differ by more than 15%. The admin will review this.</div>` : ''}
      ${p.admin_notes ? html`<div class="quote"><small>Admin notes</small>${p.admin_notes}</div>` : ''}
      <div class="btn-row">
        <button class="btn btn-green btn-sm" type="button" ${act('analyzeLand', p.id)}>
          ${analysisResults.has(String(p.id)) ? 'Re-run analysis' : 'Analyze carbon potential'}
        </button>
      </div>
      <div id="analysis-${p.id}">${renderAnalysis(p.id)}</div>
    </article>`)}</div>`);
}

window.analyzeLand = async (parcelId, btn) => {
  await withBusy(btn, 'Analyzing satellite data', async () => {
    let result;
    try {
      const data = await apiJson(`/landowner/land/${parcelId}/analyze`, { method: 'POST' });
      const cp = data.credit_potential || {};
      const bl = data.baseline_assessment || cp.baseline_assessment || {};
      const sat = data.satellite_analysis || {};
      const ch = sat.ndvi_change || {};
      result = {
        at: new Date().toISOString(),
        annual: cp.estimated_annual_removal_tco2e,
        net: bl.net_creditable_annual_tco2e,
        ndvi: sat.ndvi_mean,
        agbd: sat.mean_agbd_mg_ha,
        source: sat.agbd_source,
        model: sat.model_name ? `${sat.model_name} ${sat.model_version || ''}`.trim() : null,
        additionality: bl.additionality_score_pct,
        trend: ch.available ? `${ch.vegetation_trend} (Δ ${ch.ndvi_delta}, ${ch.lookback_months} mo)` : null,
        disclaimer: cp.disclaimer || data.disclaimer || 'Preliminary estimate, not verified carbon credits.',
      };
    } catch (e) {
      result = { error: e.message || 'Analysis failed' };
    }
    analysisResults.set(String(parcelId), result);
    saveAnalysisResults();
    setHTML(`analysis-${parcelId}`, renderAnalysis(parcelId));
  });
};

// ── KYC ──
async function loadKYC() {
  const k = await apiJson('/landowner/kyc');
  state.kyc = k;
  renderOverview();
  setTabBadge('kyc', ['NOT_STARTED', 'REJECTED'].includes(k.status) ? '!' : 0);
  const msg = {
    NOT_STARTED: ['info', 'Submit your details to begin. KYC is required before you can publish a listing.'],
    SUBMITTED: ['info', 'Submitted. An admin will verify your identity offline.'],
    UNDER_REVIEW: ['info', 'Under review by an admin.'],
    VERIFIED: ['ok', 'Your identity is verified.'],
    REJECTED: ['bad', 'Your KYC was rejected. Update your details and resubmit.'],
  }[k.status] || ['info', ''];
  setHTML('kyc-status', html`
    <div class="pill-row" style="margin-bottom:10px;">${pill(k.status)}
      ${k.submitted_at ? html`<span class="muted mono" style="font-size:11px;">Submitted ${fmtDate(k.submitted_at)}</span>` : ''}</div>
    <div class="callout callout-${msg[0] === 'bad' ? 'bad' : 'info'}">${msg[1]}</div>
    ${k.admin_notes ? html`<div class="quote" style="margin-bottom:16px;"><small>Admin notes</small>${k.admin_notes}</div>` : ''}`);
  if (k.full_name) document.getElementById('kyc-name').value = k.full_name;
  if (k.phone) document.getElementById('kyc-phone').value = k.phone;
  if (k.address) document.getElementById('kyc-address').value = k.address;
  if (k.id_document_ref) document.getElementById('kyc-id').value = k.id_document_ref;
  const locked = k.status === 'VERIFIED';
  document.querySelectorAll('#kyc-form input, #kyc-form textarea, #kyc-form button').forEach(el => { el.disabled = locked; });
  document.getElementById('btn-kyc').textContent = locked ? 'KYC verified' : k.status === 'NOT_STARTED' ? 'Submit KYC' : 'Resubmit KYC';
}

document.getElementById('kyc-form').addEventListener('submit', async e => {
  e.preventDefault();
  if (!e.target.reportValidity()) return;
  await withBusy(document.getElementById('btn-kyc'), 'Submitting', async () => {
    try {
      const data = await apiJson('/landowner/kyc/submit', {
        method: 'POST',
        body: JSON.stringify({
          full_name: document.getElementById('kyc-name').value.trim(),
          phone: document.getElementById('kyc-phone').value.trim(),
          address: document.getElementById('kyc-address').value.trim(),
          id_document_ref: document.getElementById('kyc-id').value.trim(),
        }),
      });
      toast(data.message, 'success');
    } catch (err) { toast(err.message, 'error'); }
  });
  guarded('kyc-status', loadKYC);
});

// ── Listings & issuance ──
const METHODOLOGIES = [
  ['AR-ACM0003', 'AR-ACM0003 · Afforestation / Reforestation'],
  ['VM0007', 'VM0007 · REDD+ Framework (Verra)'],
  ['VM0033', 'VM0033 · Tidal Wetland / Seagrass (Verra)'],
  ['AR-AMS0007', 'AR-AMS0007 · Small-scale A/R'],
  ['GS4GG-LR', 'GS4GG-LR · Gold Standard Land Use & Forests'],
  ['OTHER', 'Other'],
];

async function loadListings() {
  setHTML('my-listings', loadingState());
  const list = await apiJson('/landowner/listings');
  state.listings = list;
  renderOverview();
  if (!list.length) {
    setHTML('my-listings', emptyState('No listings yet', 'Publish a verified parcel to make it visible to companies.'));
    return;
  }
  setHTML('my-listings', html`<div class="item-list cols-2">${list.map(l => {
    const iss = l.issuance;
    const canSubmit = !iss || iss.status === 'REJECTED';
    return html`
    <article class="listing-card">
      <div class="item-head"><h3>${l.title}</h3>${pill(iss ? iss.status : 'NOT_SUBMITTED', iss ? null : 'Not submitted')}</div>
      <div class="item-sub">Survey ${l.survey_number || '—'} · ${l.preliminary_only ? 'Preliminary estimate' : 'Verified credits'}</div>
      <dl class="kv">
        <div><dt>Area</dt><dd>${fmtNum(l.area_ha)} ha</dd></div>
        <div><dt>Lease</dt><dd>${l.lease_duration_years} yrs</dd></div>
        <div><dt>Credits</dt><dd class="good">${fmtNum(l.estimated_annual_credits_tco2)} tCO₂e/yr</dd></div>
      </dl>
      ${iss ? html`<div class="item-body">
          ${[iss.registry_label, iss.methodology].filter(Boolean).join(' · ')}
          ${iss.verifier_name ? html`<br>VVB: ${iss.verifier_name}` : ''}
          ${iss.registry_serial_number ? html`<br>Serial ${copyable(iss.registry_serial_number)}` : ''}
        </div>` : ''}
      ${iss?.status === 'REJECTED' && iss.verifier_notes ? html`<div class="quote"><small>Rejection reason</small>${iss.verifier_notes}</div>` : ''}
      <div class="btn-row">
        ${canSubmit ? html`<button class="btn btn-amber btn-sm" type="button" ${act('submitIssuance', l.id)}>${iss ? 'Resubmit for verification' : 'Submit for verification'}</button>` : ''}
        ${iss && ['VERIFIED', 'ISSUED'].includes(iss.status) ? html`<button class="btn btn-outline btn-sm" type="button"
          ${act('downloadAuthed', `/landowner/verification/${iss.id}/certificate`, `issuance-certificate-${iss.id}.pdf`)}>Download certificate</button>` : ''}
      </div>
    </article>`;
  })}</div>`);
}

window.submitIssuance = async listingId => {
  const values = await openDialog({
    title: 'Submit for third-party verification',
    description: 'An admin will assign a Validation & Verification Body (VVB) to verify your land’s carbon credits.',
    fields: [
      { name: 'registry', label: 'Registry', type: 'select', value: 'VERRA',
        options: [{ value: 'VERRA', label: 'Verra VCS' }, { value: 'GOLD_STANDARD', label: 'Gold Standard' }] },
      { name: 'methodology', label: 'Methodology', type: 'select', value: 'AR-ACM0003',
        options: METHODOLOGIES.map(([value, label]) => ({ value, label })),
        help: 'VM codes are Verra-only; GS4GG is Gold Standard-only.' },
      { name: 'evidence', label: 'Evidence notes', type: 'textarea', placeholder: 'Baseline documents, sample plots, additionality narrative…' },
    ],
    confirmLabel: 'Submit',
    tone: 'amber',
  });
  if (!values) return;
  try {
    const data = await apiJson(`/landowner/listings/${listingId}/verification/submit`, {
      method: 'POST',
      body: JSON.stringify({ registry: values.registry, methodology: values.methodology, evidence_notes: values.evidence || undefined }),
    });
    toast(data.message, 'success');
    guarded('my-listings', loadListings);
  } catch (e) { toast(e.message, 'error'); }
};

document.getElementById('listing-form').addEventListener('submit', async e => {
  e.preventDefault();
  if (!e.target.reportValidity()) return;
  const parcelId = document.getElementById('listing-parcel-id').value;
  await withBusy(document.getElementById('btn-listing'), 'Publishing', async () => {
    try {
      const data = await apiJson('/landowner/listings', {
        method: 'POST',
        body: JSON.stringify({
          parcel_id: parseInt(parcelId, 10),
          title: document.getElementById('list-title').value.trim() || undefined,
          lease_duration_years: parseInt(document.getElementById('list-lease').value, 10),
          notes: document.getElementById('list-notes').value.trim() || undefined,
        }),
      });
      toast(data.message, 'success');
      e.target.reset();
      guarded('my-listings', loadListings);
    } catch (err) { toast(err.message, 'error'); }
  });
});

// ── Inquiries ──
async function loadInquiries() {
  setHTML('lease-inquiries', loadingState());
  const data = await apiJson('/landowner/inquiries');
  state.inquiries = data.inquiries || [];
  renderOverview();
  if (!data.count) {
    setHTML('lease-inquiries', emptyState('No lease inquiries yet', 'Companies can send inquiries once you publish a listing.'));
    return;
  }
  setHTML('lease-inquiries', html`<div class="item-list">${data.inquiries.map(i => html`
    <article class="listing-card" id="inq-${i.id}">
      <div class="item-head"><h3>${i.listing_title || 'Listing'}</h3>${pill(i.status)}</div>
      <div class="item-sub">
        ${i.company_name}${i.company_organization ? ` · ${i.company_organization}` : ''}
        ${i.company_phone ? html` · <a href="tel:${i.company_phone}" style="color:inherit;">${i.company_phone}</a>` : ''}
        ${i.proposed_lease_years ? ` · proposes ${i.proposed_lease_years} yr lease` : ''}
      </div>
      <div class="quote"><small>Company message</small>${i.message}</div>
      ${i.landowner_response ? html`<div class="quote"><small>Your response</small>${i.landowner_response}</div>` : ''}
      ${i.status === 'SUBMITTED' ? html`
        <div class="btn-row">
          <button class="btn btn-green btn-sm" type="button" ${act('respondInquiry', i.id, 'ACCEPTED')}>Accept</button>
          <button class="btn btn-red btn-sm" type="button" ${act('respondInquiry', i.id, 'DECLINED')}>Decline</button>
        </div>` : ''}
      ${i.status === 'ACCEPTED' ? chatPanel(i.id) : ''}
    </article>`)}</div>`);
}

window.respondInquiry = async (id, status) => {
  const accept = status === 'ACCEPTED';
  const values = await openDialog({
    title: accept ? 'Accept inquiry' : 'Decline inquiry',
    description: accept
      ? 'Accepting generates a draft lease contract for both parties to sign, and opens messaging with the company.'
      : 'The company will see your response.',
    fields: [{
      name: 'response', label: 'Your response to the company', type: 'textarea', required: true, minLength: 5,
      value: accept ? 'We accept your lease proposal. Let’s finalise the details here.' : 'Thank you, but the land is not available at this time.',
    }],
    confirmLabel: accept ? 'Accept & create contract' : 'Decline',
    tone: accept ? 'green' : 'red',
  });
  if (!values) return;
  try {
    const data = await apiJson(`/landowner/inquiries/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status, landowner_response: values.response }),
    });
    toast(data.message, 'success');
    guarded('lease-inquiries', loadInquiries);
    guarded('my-contracts', loadContracts);
  } catch (e) { toast(e.message, 'error'); }
};

// ── Contracts ──
async function loadContracts() {
  setHTML('my-contracts', loadingState());
  const data = await apiJson('/landowner/contracts');
  state.contracts = data.contracts || [];
  renderOverview();
  if (!data.count) {
    setHTML('my-contracts', emptyState('No contracts yet', 'Accept a lease inquiry to generate one.'));
    return;
  }
  setHTML('my-contracts', html`<div class="item-list cols-2">${data.contracts.map(c => html`
    <article class="contract-card">
      <div class="pill-row">${pill(c.status)} ${pill(c.payment_status)}</div>
      <h3>${c.listing_title || `Contract #${c.id}`}</h3>
      <div class="item-sub">Company ${c.company_name}${c.company_org ? ` · ${c.company_org}` : ''}</div>
      <dl class="kv">
        <div><dt>Area</dt><dd>${fmtNum(c.area_ha)} ha</dd></div>
        <div><dt>Term</dt><dd>${c.lease_years} yrs</dd></div>
        <div><dt>Annual</dt><dd>${fmtINR(c.annual_lease_inr)}</dd></div>
        <div><dt>Total</dt><dd class="good">${fmtINR(c.total_lease_inr)}</dd></div>
      </dl>
      <div class="item-body">
        You: ${c.landowner_signed ? `signed ${fmtDate(c.landowner_signed_at)}` : 'awaiting your signature'}<br>
        Company: ${c.company_signed ? `signed ${fmtDate(c.company_signed_at)}` : 'awaiting signature'}
        ${c.payment_reference ? html`<br>Payment ref <span class="mono">${c.payment_reference}</span>` : ''}
      </div>
      <div class="btn-row">
        ${!c.landowner_signed ? html`<button class="btn btn-green btn-sm" type="button" ${act('signContract', c.id)}>Sign contract</button>` : ''}
        ${c.has_pdf ? html`<button class="btn btn-outline btn-sm" type="button" ${act('downloadAuthed', `/landowner/contracts/${c.id}/pdf`, `lease-contract-${c.id}.pdf`)}>Download PDF</button>` : ''}
        <button class="btn btn-outline btn-sm" type="button" ${act('loadLeaseTimeline', c.id, `lease-timeline-${c.id}`)}>Blockchain audit</button>
      </div>
      <div id="lease-timeline-${c.id}"></div>
    </article>`)}</div>`);
}

window.signContract = async contractId => {
  const values = await openDialog({
    title: 'Sign lease contract',
    description: 'Type your full legal name. It is recorded with a timestamp and printed on the contract PDF.',
    fields: [
      { name: 'name', label: 'Full name', required: true, minLength: 2, value: user.full_name },
      { name: 'agree', label: 'I have read the contract and agree that my typed name is my electronic signature.', type: 'checkbox', required: true },
    ],
    confirmLabel: 'Sign contract',
  });
  if (!values) return;
  try {
    const data = await apiJson(`/landowner/contracts/${contractId}/sign`, {
      method: 'POST',
      body: JSON.stringify({ typed_name: values.name }),
    });
    toast(data.message, 'success');
    guarded('my-contracts', loadContracts);
  } catch (e) { toast(e.message, 'error'); }
};

// ── Messaging (polls while a thread is open) ──
const _msgPollers = {};

function chatPanel(id) {
  return html`
    <div class="btn-row"><button class="btn btn-outline btn-sm" type="button" ${act('toggleMessages', id)} aria-controls="msgs-${id}">Messages</button></div>
    <div id="msgs-${id}" class="chat-panel" hidden>
      <div class="chat-thread" aria-live="polite"></div>
      <form class="chat-input-row" ${submitAct('sendMsg', id)}>
        <label class="sr-only" for="msg-input-${id}">Message</label>
        <input class="form-input" id="msg-input-${id}" placeholder="Type a message…" maxlength="2000" autocomplete="off">
        <button class="btn btn-green" type="submit">Send</button>
      </form>
    </div>`;
}

window.toggleMessages = async inquiryId => {
  const el = document.getElementById(`msgs-${inquiryId}`);
  if (!el) return;
  el.hidden = !el.hidden;
  if (el.hidden) {
    clearInterval(_msgPollers[inquiryId]);
    delete _msgPollers[inquiryId];
    return;
  }
  await refreshMessages(inquiryId);
  _msgPollers[inquiryId] ??= setInterval(() => refreshMessages(inquiryId), 10000);
};

async function refreshMessages(inquiryId) {
  const thread = document.querySelector(`#msgs-${inquiryId} .chat-thread`);
  if (!thread) {
    clearInterval(_msgPollers[inquiryId]);
    delete _msgPollers[inquiryId];
    return;
  }
  try {
    const data = await apiJson(`/landowner/inquiries/${inquiryId}/messages`);
    const atBottom = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 40;
    setHTML(thread, data.messages.length
      ? data.messages.map(m => html`
        <div class="chat-msg ${m.sender_role} ${m.sender_role === 'landowner' ? 'mine' : ''}">
          <div class="chat-meta">${m.sender_role === 'landowner' ? 'You' : 'Company'} · ${fmtDate(m.created_at)}</div>${m.body}
        </div>`)
      : html`<span class="muted">No messages yet. Say hello.</span>`);
    if (atBottom) thread.scrollTop = thread.scrollHeight;
  } catch (e) { console.error(e); }
}

window.sendMsg = async inquiryId => {
  const input = document.getElementById(`msg-input-${inquiryId}`);
  const body = input?.value.trim();
  if (!body) return;
  await withBusy(input.form.querySelector('button'), 'Sending', async () => {
    try {
      await apiJson(`/landowner/inquiries/${inquiryId}/messages`, { method: 'POST', body: JSON.stringify({ body }) });
      input.value = '';
      await refreshMessages(inquiryId);
      const thread = document.querySelector(`#msgs-${inquiryId} .chat-thread`);
      if (thread) thread.scrollTop = thread.scrollHeight;
    } catch (e) { toast(e.message, 'error'); }
  });
};

guarded('kyc-status', loadKYC);
guarded('my-land', loadMyLand);
guarded('my-listings', loadListings);
guarded('lease-inquiries', loadInquiries);
guarded('my-contracts', loadContracts);

// Last, so the 'tabshown' listeners above see the initial tab.
initTabs('overview');
