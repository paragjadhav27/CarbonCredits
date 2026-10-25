const user = requireRole('company');
if (!user) throw new Error('unauthorized');

initPortalHeader(user, user.organization || 'Company');
initTabs('marketplace');

let map, markers = {};
let _mapFitted = false;
let listings = [];
let inquiriesByListing = {};

// ── Marketplace ──
async function loadMarketplace() {
  setHTML('listings', loadingState(3));
  const [market, inq] = await Promise.all([
    apiJson('/company/available-landowners'),
    // Only used to mark listings already inquired about; the Inquiries tab reports its own errors.
    apiJson('/company/inquiries').catch(() => ({ inquiries: [] })),
  ]);
  listings = market.landowners || [];
  inquiriesByListing = {};
  (inq.inquiries || []).forEach(i => { inquiriesByListing[i.listing_id] = i; });
  renderMarketplace();
}

function renderMarketplace() {
  const q = document.getElementById('market-search').value.trim().toLowerCase();
  const filter = document.getElementById('market-filter').value;
  const sort = document.getElementById('market-sort').value;

  let rows = listings.filter(item => {
    if (filter === 'issued' && item.issuance?.status !== 'ISSUED') return false;
    if (filter === 'open' && inquiriesByListing[item.listing_id]) return false;
    if (!q) return true;
    return [item.land.title, item.land.village, item.land.location_label, item.owner.full_name, item.owner.organization]
      .some(v => v && v.toLowerCase().includes(q));
  });
  const key = {
    credits: i => i.carbon_potential.estimated_annual_credits_tco2 || 0,
    area: i => i.land.area_ha || 0,
    lease: i => i.lease.duration_years || 0,
  }[sort];
  rows = rows.sort((a, b) => key(b) - key(a));

  document.getElementById('market-count').textContent = `${rows.length} of ${listings.length}`;
  renderMap(rows);

  if (!listings.length) {
    setHTML('listings', emptyState('No land listed yet', 'Listings appear once a landowner passes KYC and land verification.'));
    return;
  }
  if (!rows.length) {
    setHTML('listings', emptyState('No listings match these filters'));
    return;
  }
  setHTML('listings', html`<div class="item-list">${rows.map(item => {
    const cp = item.carbon_potential;
    const iss = item.issuance;
    const existing = inquiriesByListing[item.listing_id];
    return html`
    <article class="listing-card" id="listing-${item.listing_id}">
      <div class="item-head">
        <h3>${item.land.title}</h3>
        ${iss ? pill(iss.status) : pill('PRELIMINARY', 'Preliminary')}
      </div>
      <div class="item-sub">
        ${item.owner.full_name}${item.owner.organization ? ` · ${item.owner.organization}` : ''} · KYC verified<br>
        ${[item.land.village, item.land.location_label].filter(Boolean).join(' · ')}
        · Survey ${item.land.survey_number || '—'} / Plot ${item.land.plot_number || '—'}
      </div>
      <dl class="kv">
        <div><dt>Area</dt><dd>${fmtNum(item.land.area_ha)} ha</dd></div>
        <div><dt>Lease</dt><dd>${item.lease.duration_years} yrs · ${humanize(item.lease.type)}</dd></div>
        <div><dt>${cp.preliminary_only === false ? 'Verified' : 'Est.'} credits</dt><dd class="good">${fmtNum(cp.estimated_annual_credits_tco2)} tCO₂e/yr</dd></div>
        <div><dt>Lease total</dt><dd>~${fmtNum(cp.estimated_total_credits_tco2, 0)} tCO₂e</dd></div>
      </dl>
      ${iss && (iss.registry_label || iss.registry_serial_number) ? html`
        <div class="item-body">${iss.registry_label || ''}${iss.methodology ? ` · ${iss.methodology}` : ''}
          ${iss.registry_serial_number ? html`<br>Serial ${copyable(iss.registry_serial_number)}` : ''}</div>` : ''}
      ${item.notes ? html`<div class="quote"><small>Landowner notes</small>${item.notes}</div>` : ''}
      <div class="btn-row">
        ${existing
          ? html`<button class="btn btn-outline" type="button" ${act('showTab', 'inquiries')}>Inquiry ${humanize(existing.status).toLowerCase()} · view</button>`
          : html`<button class="btn btn-green" type="button" ${act('openInquiry', item.listing_id)}>Express lease interest</button>`}
        <button class="btn btn-outline" type="button" ${act('focusOnMap', item.listing_id)}>Show on map</button>
      </div>
    </article>`;
  })}</div>`);
}

['market-search', 'market-filter', 'market-sort'].forEach(id =>
  document.getElementById(id).addEventListener(id === 'market-search' ? 'input' : 'change', renderMarketplace));

function renderMap(rows) {
  if (!map) {
    map = L.map('company-map').setView([19.15, 72.92], 10);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 18, attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map);
  }
  Object.values(markers).forEach(m => map.removeLayer(m));
  markers = {};
  rows.filter(i => i.land.lat != null && i.land.lon != null).forEach(item => {
    const popup = html`<b>${item.land.title}</b><br>${item.owner.full_name}<br>
      ${fmtNum(item.land.area_ha)} ha · ${item.lease.duration_years} yr lease`;
    markers[item.listing_id] = L.marker([item.land.lat, item.land.lon]).bindPopup(String(popup)).addTo(map);
  });
  const pts = Object.values(markers).map(m => m.getLatLng());
  const visible = document.getElementById('company-map').offsetParent !== null;
  if (pts.length && visible) {
    map.fitBounds(L.latLngBounds(pts).pad(0.3), { maxZoom: 13 });
    _mapFitted = true;
  }
}

window.focusOnMap = listingId => {
  const m = markers[listingId];
  if (!m) return toast('This listing has no map location', 'error');
  map.setView(m.getLatLng(), 14);
  m.openPopup();
  if (window.innerWidth < 900) document.getElementById('company-map').scrollIntoView({ behavior: 'smooth' });
};


document.addEventListener('tabshown', e => {
  if (e.detail !== 'marketplace' || !map) return;
  setTimeout(() => {
    map.invalidateSize();
    // Bounds computed while the tab was hidden are wrong; fit once it's visible.
    const pts = Object.values(markers).map(m => m.getLatLng());
    if (!_mapFitted && pts.length) map.fitBounds(L.latLngBounds(pts).pad(0.3), { maxZoom: 13 });
    _mapFitted = true;
  }, 50);
});

window.openInquiry = async listingId => {
  const item = listings.find(l => l.listing_id === listingId);
  const values = await openDialog({
    title: 'Express lease interest',
    description: `Send an inquiry to ${item.owner.full_name} about "${item.land.title}". They can accept or decline.`,
    fields: [
      { name: 'message', label: 'Message to landowner', type: 'textarea', required: true, minLength: 10,
        value: 'We are interested in leasing this land for a carbon project.',
        help: 'At least 10 characters. Mention your project type and timeline.' },
      { name: 'years', label: 'Proposed lease duration (years)', type: 'number', min: 1, max: 99, step: 1,
        value: item.lease.duration_years },
    ],
    confirmLabel: 'Send inquiry',
  });
  if (!values) return;
  try {
    const data = await apiJson('/company/inquiries', {
      method: 'POST',
      body: JSON.stringify({
        listing_id: listingId,
        message: values.message,
        proposed_lease_years: values.years ? parseInt(values.years, 10) : null,
      }),
    });
    toast(data.message, 'success');
    guarded('listings', loadMarketplace);
    guarded('my-inquiries', loadInquiries);
  } catch (e) { toast(e.message, 'error'); }
};

// ── Inquiries ──
function renderInquiries(data) {
  setTabBadge('inquiries', (data.inquiries || []).filter(i => i.status === 'ACCEPTED').length);
  if (!data.count) {
    setHTML('my-inquiries', emptyState('No inquiries sent yet', 'Browse the marketplace and express interest in a listing.'));
    return;
  }
  setHTML('my-inquiries', html`<div class="item-list">${data.inquiries.map(i => html`
    <article class="listing-card">
      <div class="item-head"><h3>${i.listing_title || `Listing #${i.listing_id}`}</h3>${pill(i.status)}</div>
      <div class="item-sub">Sent ${fmtDate(i.created_at)}${i.proposed_lease_years ? ` · ${i.proposed_lease_years} yr lease proposed` : ''}</div>
      <div class="quote"><small>Your message</small>${i.message}</div>
      ${i.landowner_response ? html`<div class="quote"><small>Landowner response · ${fmtDate(i.responded_at)}</small>${i.landowner_response}</div>` : ''}
      ${i.status === 'ACCEPTED' ? chatPanel(i.id) : ''}
    </article>`)}</div>`);
}

async function loadInquiries() {
  setHTML('my-inquiries', loadingState());
  renderInquiries(await apiJson('/company/inquiries'));
}

// ── Contracts ──
async function loadContracts() {
  setHTML('my-contracts', loadingState());
  const data = await apiJson('/company/contracts');
  const actionable = data.contracts.filter(c => !c.company_signed || (c.status === 'SIGNED' && c.payment_status === 'UNPAID'));
  setTabBadge('contracts', actionable.length);
  if (!data.count) {
    setHTML('my-contracts', emptyState('No contracts yet', 'A draft contract is generated when a landowner accepts your inquiry.'));
    return;
  }
  setHTML('my-contracts', html`<div class="item-list cols-2">${data.contracts.map(c => html`
    <article class="contract-card">
      <div class="pill-row">${pill(c.status)} ${pill(c.payment_status)}</div>
      <h3>${c.listing_title || `Contract #${c.id}`}</h3>
      <div class="item-sub">Landowner ${c.landowner_name}${c.landowner_org ? ` · ${c.landowner_org}` : ''}</div>
      <dl class="kv">
        <div><dt>Area</dt><dd>${fmtNum(c.area_ha)} ha</dd></div>
        <div><dt>Term</dt><dd>${c.lease_years} yrs</dd></div>
        <div><dt>Annual</dt><dd>${fmtINR(c.annual_lease_inr)}</dd></div>
        <div><dt>Total</dt><dd>${fmtINR(c.total_lease_inr)}</dd></div>
      </dl>
      <div class="item-body">
        Landowner: ${c.landowner_signed ? `signed ${fmtDate(c.landowner_signed_at)}` : 'awaiting signature'}<br>
        You: ${c.company_signed ? `signed ${fmtDate(c.company_signed_at)}` : 'awaiting your signature'}
        ${c.payment_reference ? html`<br>Payment ref <span class="mono">${c.payment_reference}</span>` : ''}
      </div>
      <div class="btn-row">
        ${!c.company_signed ? html`<button class="btn btn-green btn-sm" type="button" ${act('signContract', c.id)}>Sign contract</button>` : ''}
        ${c.status === 'SIGNED' && c.payment_status === 'UNPAID' ? html`<button class="btn btn-amber btn-sm" type="button" ${act('recordPayment', c.id, c.total_lease_inr || 0)}>Record payment</button>` : ''}
        ${c.has_pdf ? html`<button class="btn btn-outline btn-sm" type="button" ${act('downloadAuthed', `/company/contracts/${c.id}/pdf`, `lease-contract-${c.id}.pdf`)}>Download PDF</button>` : ''}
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
    const data = await apiJson(`/company/contracts/${contractId}/sign`, {
      method: 'POST',
      body: JSON.stringify({ typed_name: values.name }),
    });
    toast(data.message, 'success');
    guarded('my-contracts', loadContracts);
  } catch (e) { toast(e.message, 'error'); }
};

window.recordPayment = async (contractId, totalAmount) => {
  const values = await openDialog({
    title: 'Record payment',
    description: `Record the ${fmtINR(totalAmount)} lease payment you made offline.`,
    fields: [
      { name: 'ref', label: 'Payment reference', required: true, minLength: 3, placeholder: 'UPI / NEFT / cheque number' },
    ],
    confirmLabel: 'Record payment',
    tone: 'amber',
  });
  if (!values) return;
  try {
    const data = await apiJson(`/company/contracts/${contractId}/pay`, {
      method: 'POST',
      body: JSON.stringify({ amount_inr: totalAmount, reference: values.ref }),
    });
    toast(data.message, 'success');
    guarded('my-contracts', loadContracts);
    guarded('my-credits', loadRetirable);
  } catch (e) { toast(e.message, 'error'); }
};

// ── Wallet ──
// A MetaMask-verified wallet receives the CCT and burns it itself (self-custody).
// Without one, the platform burns custodied CCT and the on-chain event names
// either a typed-in address or the platform issuer.
async function loadRetireWallet() {
  const data = await apiJson('/company/wallet');
  const s = window.walletStatus ? walletStatus() : { balance: null };
  if (data.wallet_verified) {
    setHTML('retire-wallet', html`<strong>MetaMask wallet linked</strong> ${copyable(data.wallet_address)}
        ${s.balance != null ? html` · holds <strong>${fmtNum(s.balance, 0)} CCT</strong>` : ''}<br>
        Retired credits are delivered to this wallet and you burn them yourself by confirming in MetaMask.
        <div class="btn-row">
          <button class="btn btn-outline btn-sm" type="button" ${act('addTokenToWallet')}>Add CCT to MetaMask</button>
          <button class="btn btn-outline btn-sm" type="button" ${act('unlinkWallet')}>Unlink</button>
        </div>`);
    return;
  }
  setHTML('retire-wallet', html`${data.using_fallback
      ? html`Retirements are currently burned by the platform and attributed to the issuer ${copyable(data.issuer_fallback, shortHash(data.issuer_fallback))}.`
      : html`Retirements are burned by the platform and attributed to ${copyable(data.wallet_address)} (not verified).`}
      Connect MetaMask to hold your CCT and retire it from your own wallet.
      <div class="btn-row">
        <button class="btn btn-green btn-sm" type="button" ${act('connectWallet')}>Connect MetaMask</button>
        <button class="btn btn-outline btn-sm" type="button" ${act('setRetireWallet')}>Enter address manually</button>
      </div>`);
}

document.addEventListener('walletchanged', () => guarded('retire-wallet', loadRetireWallet));

window.setRetireWallet = async () => {
  const values = await openDialog({
    title: 'Company wallet',
    description: 'A typed-in address is not verified: credits stay in platform custody and this address is only named as beneficiary in on-chain retirement events. Use Connect MetaMask to hold and retire credits yourself.',
    fields: [{ name: 'address', label: 'Wallet address', required: true, placeholder: '0x…', help: '42-character Ethereum address starting with 0x.' }],
    confirmLabel: 'Save wallet',
  });
  if (!values) return;
  try {
    const data = await apiJson('/company/wallet', {
      method: 'PATCH',
      body: JSON.stringify({ wallet_address: values.address }),
    });
    toast(data.message, 'success');
    guarded('retire-wallet', loadRetireWallet);
  } catch (e) { toast(e.message, 'error'); }
};

// ── Retirement ──
// Retiring burns the credits on-chain: permanent, and never resold.
/** Paid leases that cannot be retired yet because their credits are not issued. */
function awaitingIssuanceList(items) {
  if (!items.length) return '';
  const reason = status => status
    ? `Issuance is ${humanize(status).toLowerCase()}. Credits become retirable once the admin issues them.`
    : 'The landowner has not submitted this listing for credit issuance yet.';
  return html`
    <div class="callout callout-info">
      <strong>Paid leases waiting for credits</strong>
      ${items.map(a => html`<div>${a.listing_title || `Listing #${a.listing_id}`}: ${reason(a.issuance_status)}</div>`)}
    </div>`;
}

async function loadRetirable() {
  setHTML('my-credits', loadingState());
  const data = await apiJson('/company/retirable');
  const awaiting = awaitingIssuanceList(data.awaiting_issuance || []);
  if (!data.count) {
    setHTML('my-credits', html`${emptyState('No credits available to retire',
      'You need a paid lease contract on a listing whose credits have been issued.')}${awaiting}`);
    return;
  }
  setHTML('my-credits', html`
    ${awaiting}
    <div class="kpis"><div class="kpi"><div class="kpi-label">Available to retire</div>
      <div class="kpi-value good">${fmtNum(data.total_remaining_tco2e)}</div><div class="kpi-hint">tCO₂e across ${data.count} project(s)</div></div></div>
    <div class="item-list">${data.retirable.map(r => html`
      <article class="listing-card" id="retirable-${r.listing_id}">
        <div class="item-head"><h3>${r.listing_title || `Listing #${r.listing_id}`}</h3>${r.remaining_tco2e > 0 ? pill('ISSUED') : pill('RETIRED', 'Fully retired')}</div>
        <div class="item-sub">${r.registry_label || r.registry || '—'} · ${r.methodology || '—'}<br>Serial ${copyable(r.registry_serial_number)}</div>
        <dl class="kv">
          <div><dt>Issued</dt><dd>${fmtNum(r.issued_total_tco2e)}</dd></div>
          <div><dt>Retired</dt><dd>${fmtNum(r.retired_tco2e)}</dd></div>
          <div><dt>Remaining</dt><dd class="good">${fmtNum(r.remaining_tco2e)} tCO₂e</dd></div>
        </dl>
        ${r.remaining_tco2e > 0 ? html`
          <form class="issuance-form" ${submitAct('retireCredits', r.listing_id)}>
            <div class="form-row">
              <div class="form-group">
                <label class="form-label" for="ret-amt-${r.listing_id}">Amount (tCO₂e) *</label>
                <input class="form-input" type="number" min="1" step="1" max="${r.remaining_tco2e}" id="ret-amt-${r.listing_id}" required placeholder="e.g. 100">
              </div>
              <div class="form-group">
                <label class="form-label" for="ret-ben-${r.listing_id}">Beneficiary *</label>
                <input class="form-input" id="ret-ben-${r.listing_id}" required minlength="2" value="${user.organization || user.full_name || ''}" placeholder="Who claims this offset">
              </div>
            </div>
            <div class="form-group">
              <label class="form-label" for="ret-why-${r.listing_id}">Claim / reason</label>
              <input class="form-input" id="ret-why-${r.listing_id}" placeholder="e.g. FY26 scope 1 offset">
            </div>
            <button class="btn btn-green" type="submit">Retire credits</button>
          </form>` : ''}
      </article>`)}</div>`);
}

window.retireCredits = async (listingId, form) => {
  if (!form.reportValidity()) return;
  const amount = parseFloat(document.getElementById(`ret-amt-${listingId}`).value);
  const beneficiary = document.getElementById(`ret-ben-${listingId}`).value.trim();
  const reason = document.getElementById(`ret-why-${listingId}`).value.trim();
  const selfCustody = window.walletStatus ? walletStatus().verified : false;
  const ok = await confirmDialog({
    title: 'Retire credits',
    description: selfCustody
      ? `Retire ${fmtNum(amount)} tCO₂e on behalf of ${beneficiary}. The CCT is sent to your linked wallet, then MetaMask asks you to confirm the burn.`
      : `Retire ${fmtNum(amount)} tCO₂e on behalf of ${beneficiary}. No MetaMask wallet is linked, so the platform burns these credits for you and MetaMask will not open. To retire from your own wallet, cancel and click Connect MetaMask first.`,
    warning: 'Retired credits are burned on-chain. This is permanent and cannot be undone.',
    confirmLabel: 'Retire permanently',
  });
  if (!ok) return;
  const btn = form.querySelector('button[type=submit]');
  await withBusy(btn, selfCustody ? 'Delivering CCT' : 'Retiring on-chain', async () => {
    try {
      const data = await apiJson('/company/retirements', {
        method: 'POST',
        body: JSON.stringify({
          listing_id: listingId,
          amount_tco2e: amount,
          beneficiary_name: beneficiary,
          reason: reason || undefined,
          self_custody: selfCustody,
        }),
      });
      if (selfCustody) {
        guarded('my-retirements', loadMyRetirements);
        btn.innerHTML = '<span class="spinner" aria-hidden="true"></span>Confirm in MetaMask';
        await signWalletRetirement(data);
      } else {
        toast(data.message, 'success');
      }
      guarded('my-credits', loadRetirable);
      guarded('my-retirements', loadMyRetirements);
    } catch (e) { toast(e.message, 'error'); }
  });
};

/** Burn a delivered retirement from the linked wallet, then have the backend verify it. */
async function signWalletRetirement(rec) {
  const txHash = await sendWalletAction(rec.wallet_action);
  toast('Burn submitted — verifying on-chain', 'info');
  await waitForWalletReceipt(txHash);
  const done = await apiJson(`/company/retirements/${rec.id}/confirm`, {
    method: 'POST',
    body: JSON.stringify({ tx_hash: txHash }),
  });
  toast(done.message, 'success');
  refreshWallet().catch(() => {});
  return done;
}

window.resumeWalletRetirement = async (retirementId, btn) => {
  await withBusy(btn, 'Confirm in MetaMask', async () => {
    try {
      const data = await apiJson('/company/retirements');
      const rec = data.retirements.find(r => r.id === retirementId);
      if (!rec?.wallet_action) throw new Error('This retirement no longer needs a wallet signature');
      await signWalletRetirement(rec);
    } catch (e) { toast(e.message, 'error'); }
    guarded('my-retirements', loadMyRetirements);
  });
};

async function loadMyRetirements() {
  setHTML('my-retirements', loadingState());
  const data = await apiJson('/company/retirements');
  if (!data.count) {
    setHTML('my-retirements', emptyState('No retirements yet'));
    return;
  }
  setHTML('my-retirements', html`
    <p class="section-lead">Total retired: <strong>${fmtNum(data.total_retired_tco2e)} tCO₂e</strong></p>
    <div class="item-list cols-2">${data.retirements.map(r => html`
      <article class="contract-card">
        <div class="pill-row">${pill(r.status)}</div>
        <h3>${fmtNum(r.amount_tco2e)} tCO₂e · ${r.beneficiary_name}</h3>
        <dl class="kv">
          <div><dt>Certificate</dt><dd>${copyable(r.certificate_id)}</dd></div>
          <div><dt>Retired</dt><dd>${fmtDate(r.retired_at)}</dd></div>
        </dl>
        <div class="item-body">
          Project: ${r.listing_title || `Listing #${r.listing_id}`}<br>
          Source serial: ${copyable(r.registry_serial_number)}
          ${r.reason ? html`<br>Claim: ${r.reason}` : ''}<br>
          ${r.custody_mode === 'WALLET' ? html`Burned from your wallet ${copyable(r.beneficiary_address, shortHash(r.beneficiary_address))}<br>` : ''}
          ${r.tx_hash ? html`Tx ${copyable(r.tx_hash, shortHash(r.tx_hash))} · block #${r.block_number}` : html`<span class="muted">Not yet on-chain</span>`}
        </div>
        ${r.status === 'PENDING' && r.wallet_action ? html`<div class="btn-row"><button class="btn btn-green btn-sm" type="button"
          ${act('resumeWalletRetirement', r.id)}>Sign burn in MetaMask</button></div>` : ''}
        ${r.has_certificate ? html`<div class="btn-row"><button class="btn btn-outline btn-sm" type="button"
          ${act('downloadAuthed', `/company/retirements/${r.id}/certificate`, `retirement-${r.certificate_id || r.id}.pdf`)}>Download certificate</button></div>` : ''}
      </article>`)}</div>`);
}

// ── Registry lookup ──
document.getElementById('serial-form').addEventListener('submit', async e => {
  e.preventDefault();
  const serial = document.getElementById('serial-lookup').value.trim();
  if (!serial) return;
  const btn = document.getElementById('btn-serial');
  await withBusy(btn, 'Looking up', async () => {
    try {
      const res = await fetch(`${API}/registry/credits/${encodeURIComponent(serial)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(apiErrorMessage(data, 'Serial not found'));
      setHTML('serial-result', html`
        <article class="listing-card">
          <div class="item-head"><h3>${data.listing_title || serial}</h3>${pill(data.status)}</div>
          <div class="item-sub">${data.registry} · ${data.methodology || '—'} · VVB ${data.verifier_name || '—'}</div>
          <dl class="kv">
            <div><dt>Verified</dt><dd>${fmtNum(data.verified_annual_tco2e)} tCO₂e/yr</dd></div>
            <div><dt>Issued total</dt><dd>${fmtNum(data.issued_total_tco2e)}</dd></div>
            ${data.retired_tco2e != null ? html`<div><dt>Retired</dt><dd>${fmtNum(data.retired_tco2e)}</dd></div>` : ''}
            ${data.remaining_tco2e != null ? html`<div><dt>Remaining</dt><dd class="good">${fmtNum(data.remaining_tco2e)}</dd></div>` : ''}
            <div><dt>Issued</dt><dd>${fmtDate(data.issued_at)}</dd></div>
          </dl>
          ${data.disclaimer ? html`<div class="analysis-note">${data.disclaimer}</div>` : ''}
        </article>`);
    } catch (err) {
      setHTML('serial-result', emptyState(err.message === 'Failed to fetch' ? backendUnreachableMessage() : err.message));
    }
  });
});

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
    const data = await apiJson(`/company/inquiries/${inquiryId}/messages`);
    const atBottom = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 40;
    setHTML(thread, data.messages.length
      ? data.messages.map(m => html`
        <div class="chat-msg ${m.sender_role} ${m.sender_role === 'company' ? 'mine' : ''}">
          <div class="chat-meta">${m.sender_role === 'company' ? 'You' : 'Landowner'} · ${fmtDate(m.created_at)}</div>${m.body}
        </div>`)
      : html`<span class="muted">No messages yet. Say hello.</span>`);
    if (atBottom) thread.scrollTop = thread.scrollHeight;
  } catch (e) { console.error(e); }
}

window.sendMsg = async inquiryId => {
  const input = document.getElementById(`msg-input-${inquiryId}`);
  const body = input?.value.trim();
  if (!body) return;
  const btn = input.form.querySelector('button');
  await withBusy(btn, 'Sending', async () => {
    try {
      await apiJson(`/company/inquiries/${inquiryId}/messages`, { method: 'POST', body: JSON.stringify({ body }) });
      input.value = '';
      await refreshMessages(inquiryId);
      const thread = document.querySelector(`#msgs-${inquiryId} .chat-thread`);
      if (thread) thread.scrollTop = thread.scrollHeight;
    } catch (e) { toast(e.message, 'error'); }
  });
};

guarded('listings', loadMarketplace);
guarded('my-inquiries', loadInquiries);
guarded('my-contracts', loadContracts);
guarded('retire-wallet', loadRetireWallet);
guarded('my-credits', loadRetirable);
guarded('my-retirements', loadMyRetirements);
