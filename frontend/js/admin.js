const user = requireRole('admin');
if (!user) throw new Error('unauthorized');

initPortalHeader(user, 'Administrator');
initTabs('overview');

// Counts gathered by each loader, rendered together on the overview.
const stats = {};

function renderKpis() {
  const tile = (label, value, hint, tab, tone) => html`
    <button class="kpi" type="button" ${act('showTab', tab)}>
      <div class="kpi-label">${label}</div>
      <div class="kpi-value ${tone || ''}">${value ?? '—'}</div>
      <div class="kpi-hint">${hint}</div>
    </button>`;
  const warn = n => (n ? 'warn' : '');
  setHTML('admin-kpis', [
    tile('Land to verify', stats.land, 'Parcels awaiting document check', 'verification', warn(stats.land)),
    tile('KYC to verify', stats.kyc, 'Landowners awaiting identity check', 'verification', warn(stats.kyc)),
    tile('Issuance queue', stats.issuance, 'Requests needing a VVB decision', 'issuance', warn(stats.issuance)),
    tile('Contracts', stats.contracts, `${stats.unpaid ?? 0} signed, awaiting payment`, 'leases'),
    tile('Retired', stats.retired != null ? fmtNum(stats.retired) : null, 'tCO₂e permanently retired', 'retirements', 'good'),
    tile('Users', stats.users, 'Registered accounts', 'users'),
  ]);
  setTabBadge('verification', (stats.land || 0) + (stats.kyc || 0));
  setTabBadge('issuance', stats.issuance || 0);
}

// ── Land verification ──
async function loadPendingLand() {
  setHTML('pending-land', loadingState());
  const data = await apiJson('/admin/land/pending');
  stats.land = data.count;
  renderKpis();
  if (!data.count) {
    setHTML('pending-land', emptyState('No land waiting for verification', 'New registrations will appear here.'));
    return;
  }
  setHTML('pending-land', html`<div class="item-list">${data.pending.map(p => html`
    <article class="listing-card" id="land-${p.id}">
      <div class="item-head">
        <h3>Survey ${p.survey_number} / Plot ${p.plot_number}</h3>
        ${p.area_mismatch_flag ? pill('PENDING', 'Area mismatch') : pill('PENDING')}
      </div>
      <div class="item-sub">${p.owner_name} · ${p.owner_email}<br>${p.village}, p.taluka, ${p.district}</div>
      <dl class="kv">
        <div><dt>Drawn area</dt><dd>${fmtNum(p.area_ha, 4)} ha</dd></div>
        <div><dt>Document area</dt><dd class="${p.area_mismatch_flag ? 'warn' : ''}">${fmtNum(p.declared_area_document_ha, 4)} ha</dd></div>
        <div><dt>Centroid</dt><dd class="mono">${p.centroid_lat}, ${p.centroid_lon}</dd></div>
        <div><dt>Document</dt><dd>${docTypeLabel(p.document_type)}</dd></div>
      </dl>
      ${p.area_mismatch_flag ? html`<div class="callout callout-warn">Drawn and documented areas differ by more than 15%. Check the boundary carefully.</div>` : ''}
      <div class="btn-row">
        <button class="btn btn-outline btn-sm" type="button" ${act('viewLandDocument', p.id)}>View document</button>
        <button class="btn btn-green btn-sm" type="button" ${act('reviewLand', p.id, 'VERIFIED')}>Verify</button>
        <button class="btn btn-red btn-sm" type="button" ${act('reviewLand', p.id, 'REJECTED')}>Reject</button>
      </div>
    </article>`)}</div>`);
}

window.viewLandDocument = async (parcelId, btn) => {
  // Open the tab synchronously so pop-up blockers allow it, then fill it.
  const preview = window.open('', '_blank');
  if (!preview) return toast('Allow pop-ups to view the uploaded document', 'error');
  preview.document.title = 'Loading document…';
  await withBusy(btn, 'Opening', async () => {
    try {
      const res = await apiFetch(`/admin/land/${parcelId}/document`);
      if (!res.ok) {
        let data = null;
        try { data = await res.json(); } catch { /* not JSON */ }
        throw new Error(apiErrorMessage(data, 'Unable to load uploaded document'));
      }
      const documentUrl = URL.createObjectURL(await res.blob());
      preview.location.href = documentUrl;
      setTimeout(() => URL.revokeObjectURL(documentUrl), 60_000);
    } catch (e) {
      preview.close();
      toast(e.message, 'error');
    }
  });
};

window.reviewLand = async (parcelId, status) => {
  const verify = status === 'VERIFIED';
  const values = await openDialog({
    title: verify ? 'Verify land parcel' : 'Reject land parcel',
    description: verify
      ? 'Confirm the document matches the drawn boundary and ownership was checked offline.'
      : 'The landowner will see this reason and can register again.',
    fields: [{
      name: 'notes', label: verify ? 'Verification notes' : 'Reason for rejection', type: 'textarea', required: true, minLength: 5,
      value: verify ? 'Offline verification: land document matches drawn boundary and ownership confirmed.' : '',
      placeholder: verify ? '' : 'e.g. Boundary extends beyond the survey number on the 7/12 extract',
    }],
    confirmLabel: verify ? 'Verify land' : 'Reject land',
    tone: verify ? 'green' : 'red',
  });
  if (!values) return;
  try {
    await apiJson(`/admin/land/${parcelId}`, {
      method: 'PATCH',
      body: JSON.stringify({ status, admin_notes: values.notes }),
    });
    toast(`Land parcel ${verify ? 'verified' : 'rejected'}`, 'success');
    guarded('pending-land', loadPendingLand);
  } catch (e) { toast(e.message, 'error'); }
};

// ── KYC ──
async function loadPendingKYC() {
  setHTML('pending-kyc', loadingState());
  const data = await apiJson('/admin/kyc/pending');
  stats.kyc = data.count;
  renderKpis();
  if (!data.count) {
    setHTML('pending-kyc', emptyState('No KYC waiting for review'));
    return;
  }
  setHTML('pending-kyc', html`<div class="item-list">${data.pending.map(k => html`
    <article class="listing-card" id="kyc-${k.user_id}">
      <div class="item-head"><h3>${k.full_name || 'Unnamed applicant'}</h3>${pill(k.status || 'SUBMITTED')}</div>
      <div class="item-sub">${k.user_email}</div>
      <dl class="kv">
        <div><dt>Phone</dt><dd>${k.phone || '—'}</dd></div>
        <div><dt>ID reference</dt><dd class="mono">${k.id_document_ref || '—'}</dd></div>
      </dl>
      <div class="item-body">${k.address || 'No address given'}</div>
      <div class="btn-row">
        <button class="btn btn-green btn-sm" type="button" ${act('reviewKYC', k.user_id, 'VERIFIED')}>Verify KYC</button>
        <button class="btn btn-red btn-sm" type="button" ${act('reviewKYC', k.user_id, 'REJECTED')}>Reject</button>
      </div>
    </article>`)}</div>`);
}

window.reviewKYC = async (userId, status) => {
  const verify = status === 'VERIFIED';
  const values = await openDialog({
    title: verify ? 'Verify KYC' : 'Reject KYC',
    fields: [{
      name: 'notes', label: verify ? 'Notes' : 'Reason for rejection', type: 'textarea', required: true, minLength: 3,
      value: verify ? 'Offline KYC completed.' : '',
      placeholder: verify ? '' : 'e.g. ID reference does not match the name on file',
    }],
    confirmLabel: verify ? 'Verify' : 'Reject',
    tone: verify ? 'green' : 'red',
  });
  if (!values) return;
  try {
    await apiJson(`/admin/kyc/${userId}`, {
      method: 'PATCH',
      body: JSON.stringify({ status, admin_notes: values.notes }),
    });
    toast(`KYC ${verify ? 'verified' : 'rejected'}`, 'success');
    guarded('pending-kyc', loadPendingKYC);
  } catch (e) { toast(e.message, 'error'); }
};

// ── Users ──
let allUsers = [];

async function loadUsers() {
  setHTML('all-users', loadingState(1));
  allUsers = await apiJson('/admin/users');
  stats.users = allUsers.length;
  renderKpis();
  renderUsers();
}

function renderUsers() {
  const q = document.getElementById('user-search').value.trim().toLowerCase();
  const role = document.getElementById('user-role').value;
  const rows = allUsers.filter(u =>
    (!role || u.role === role) &&
    (!q || [u.full_name, u.email, u.organization].some(v => v && v.toLowerCase().includes(q))));
  document.getElementById('user-count').textContent = `${rows.length} of ${allUsers.length}`;
  if (!rows.length) {
    setHTML('all-users', emptyState('No users match these filters'));
    return;
  }
  const roleTone = { admin: 'INFO', landowner: 'VERIFIED', company: 'PENDING' };
  setHTML('all-users', html`<div class="table-wrap"><table class="table">
    <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Organisation</th><th>Joined</th><th>Status</th></tr></thead>
    <tbody>${rows.map(u => html`<tr>
      <td><strong>${u.full_name}</strong></td>
      <td>${u.email}</td>
      <td>${pill(roleTone[u.role] || 'NEUTRAL', humanize(u.role))}</td>
      <td>${u.organization || '—'}</td>
      <td class="nowrap">${fmtDate(u.created_at)}</td>
      <td>${u.is_active === false ? pill('FAILED', 'Disabled') : pill('ACTIVE', 'Active')}</td>
    </tr>`)}</tbody></table></div>`);
}

document.getElementById('user-search').addEventListener('input', renderUsers);
document.getElementById('user-role').addEventListener('change', renderUsers);

// ── Inquiries ──
async function loadInquiries() {
  setHTML('all-inquiries', loadingState());
  const data = await apiJson('/admin/inquiries');
  if (!data.count) {
    setHTML('all-inquiries', emptyState('No lease inquiries yet'));
    return;
  }
  setHTML('all-inquiries', html`<div class="item-list">${data.inquiries.map(i => html`
    <article class="listing-card">
      <div class="item-head"><h3>${i.listing_title || `Listing #${i.listing_id}`}</h3>${pill(i.status)}</div>
      <div class="item-sub">${i.company}${i.company_organization ? ` · ${i.company_organization}` : ''} → ${i.landowner}</div>
      <div class="quote"><small>Company</small>${i.message}</div>
      ${i.landowner_response ? html`<div class="quote"><small>Landowner</small>${i.landowner_response}</div>` : ''}
      ${i.status === 'ACCEPTED' ? html`
        <div class="btn-row"><button class="btn btn-outline btn-sm" type="button" ${act('viewMessages', i.id)}>Messages</button></div>
        <div id="admin-msgs-${i.id}" class="chat-thread" hidden></div>` : ''}
    </article>`)}</div>`);
}

window.viewMessages = async inquiryId => {
  const el = document.getElementById(`admin-msgs-${inquiryId}`);
  if (!el) return;
  el.hidden = !el.hidden;
  if (el.hidden) return;
  el.textContent = 'Loading…';
  try {
    const data = await apiJson(`/admin/inquiries/${inquiryId}/messages`);
    setHTML(el, data.messages.length
      ? data.messages.map(m => html`
        <div class="chat-msg ${m.sender_role}">
          <div class="chat-meta">${m.sender_role} · ${fmtDate(m.created_at)}</div>${m.body}
        </div>`)
      : html`<span class="muted">No messages</span>`);
  } catch (e) { el.textContent = e.message; }
};

// ── Contracts ──
async function loadContracts() {
  setHTML('all-contracts', loadingState());
  const data = await apiJson('/admin/contracts');
  stats.contracts = data.count;
  stats.unpaid = data.contracts.filter(c => c.status === 'SIGNED' && c.payment_status === 'UNPAID').length;
  renderKpis();
  if (!data.count) {
    setHTML('all-contracts', emptyState('No contracts yet', 'Contracts are generated when a landowner accepts an inquiry.'));
    return;
  }
  setHTML('all-contracts', html`<div class="item-list cols-2">${data.contracts.map(c => html`
    <article class="contract-card">
      <div class="pill-row">${pill(c.status)} ${pill(c.payment_status)}</div>
      <h3>${c.listing_title || `Contract #${c.id}`}</h3>
      <div class="item-sub">${c.landowner_name} → ${c.company_name}${c.company_org ? ` · ${c.company_org}` : ''}</div>
      <dl class="kv">
        <div><dt>Area</dt><dd>${fmtNum(c.area_ha)} ha</dd></div>
        <div><dt>Term</dt><dd>${c.lease_years} yrs</dd></div>
        <div><dt>Total</dt><dd>${fmtINR(c.total_lease_inr)}</dd></div>
      </dl>
      <div class="item-body">
        Landowner ${c.landowner_signed ? 'signed' : 'not signed'} · Company ${c.company_signed ? 'signed' : 'not signed'}
        ${c.payment_reference ? html`<br>Payment ref <span class="mono">${c.payment_reference}</span>` : ''}
      </div>
      <div class="btn-row">
        <button class="btn btn-outline btn-sm" type="button" ${act('loadLeaseTimeline', c.id, `lease-timeline-${c.id}`)}>Blockchain audit</button>
      </div>
      <div id="lease-timeline-${c.id}"></div>
    </article>`)}</div>`);
}

// ── Retirements (read-only) ──
async function loadRetirements() {
  setHTML('all-retirements', loadingState());
  const data = await apiJson('/admin/retirements');
  stats.retired = data.total_retired_tco2e || 0;
  renderKpis();
  if (!data.count) {
    setHTML('all-retirements', emptyState('No credits retired yet'));
    return;
  }
  setHTML('all-retirements', html`
    <div class="kpis">
      <div class="kpi"><div class="kpi-label">Total retired</div><div class="kpi-value good">${fmtNum(data.total_retired_tco2e)}</div><div class="kpi-hint">tCO₂e</div></div>
      <div class="kpi"><div class="kpi-label">Certificates</div><div class="kpi-value">${data.count}</div></div>
    </div>
    <div class="table-wrap"><table class="table">
      <thead><tr><th>Certificate</th><th>Amount</th><th>Beneficiary</th><th>Retired by</th><th>Project</th><th>Retired</th><th>Chain tx</th><th>Status</th></tr></thead>
      <tbody>${data.retirements.map(r => html`<tr>
        <td>${copyable(r.certificate_id)}</td>
        <td class="nowrap"><strong>${fmtNum(r.amount_tco2e)}</strong> tCO₂e</td>
        <td>${r.beneficiary_name}${r.reason ? html`<br><span class="muted">${r.reason}</span>` : ''}</td>
        <td>${r.company_organization || r.company_name || '—'}</td>
        <td>${r.listing_title || `Listing #${r.listing_id}`}<br><span class="muted mono">${r.registry_serial_number || ''}</span></td>
        <td class="nowrap">${fmtDate(r.retired_at)}</td>
        <td>${r.tx_hash ? html`${copyable(r.tx_hash, shortHash(r.tx_hash))}<br><span class="muted">block #${r.block_number}</span>` : html`<span class="muted">Not on-chain</span>`}</td>
        <td>${pill(r.status)}</td>
      </tr>`)}</tbody></table></div>`);
}

// ── Issuance ──
async function loadPendingIssuance() {
  setHTML('pending-issuance', loadingState());
  const data = await apiJson('/admin/verification/pending');
  stats.issuance = data.count;
  renderKpis();
  if (!data.count) {
    setHTML('pending-issuance', emptyState('No issuance requests awaiting action'));
    return;
  }
  const NEXT = {
    SUBMITTED: ['UNDER_VERIFICATION', 'Start verification', 'amber'],
    UNDER_VERIFICATION: ['VERIFIED', 'Mark verified', 'green'],
    VERIFIED: ['ISSUED', 'Issue credits', 'green'],
  };
  setHTML('pending-issuance', html`<div class="item-list">${data.issuances.map(r => {
    const next = NEXT[r.status];
    return html`
    <article class="listing-card" id="iss-${r.id}">
      <div class="item-head"><h3>${r.listing_title || `Listing #${r.listing_id}`}</h3>${pill(r.status)}</div>
      <div class="item-sub">${r.owner_name || ''} · ${r.owner_email || ''}<br>${r.registry_label || r.registry} · ${r.methodology || '—'}</div>
      <dl class="kv">
        <div><dt>Preliminary</dt><dd>${fmtNum(r.preliminary_annual_tco2e)} tCO₂e/yr</dd></div>
        <div><dt>Verified</dt><dd class="${r.verified_annual_tco2e != null ? 'good' : ''}">${fmtNum(r.verified_annual_tco2e)} tCO₂e/yr</dd></div>
        ${r.registry_serial_number ? html`<div><dt>Serial</dt><dd>${copyable(r.registry_serial_number)}</dd></div>` : ''}
      </dl>
      ${r.evidence_notes ? html`<div class="quote"><small>Evidence from landowner</small>${r.evidence_notes}</div>` : ''}
      <div class="form-row" style="margin-top:16px;">
        <div class="form-group">
          <label class="form-label" for="vvb-${r.id}">Third-party VVB</label>
          <input class="form-input" id="vvb-${r.id}" value="${r.verifier_name || ''}" placeholder="e.g. SCS Global Services">
        </div>
        <div class="form-group">
          <label class="form-label" for="vt-${r.id}">Verified annual tCO₂e</label>
          <input class="form-input" id="vt-${r.id}" type="number" min="0" step="0.01" value="${r.verified_annual_tco2e ?? r.preliminary_annual_tco2e ?? ''}">
        </div>
        <div class="form-group">
          <label class="form-label" for="it-${r.id}">Issued total tCO₂e</label>
          <input class="form-input" id="it-${r.id}" type="number" min="0" step="0.01" value="${r.issued_total_tco2e ?? ''}">
          <div class="form-help">Required to issue. This amount is minted as CCT.</div>
        </div>
        <div class="form-group">
          <label class="form-label" for="ser-${r.id}">Registry serial</label>
          <input class="form-input" id="ser-${r.id}" value="${r.registry_serial_number || ''}" placeholder="VCS-… or GS-…">
          <div class="form-help">Optional. Leave blank to generate a tracking serial.</div>
        </div>
      </div>
      <div class="form-group">
        <label class="form-label" for="vn-${r.id}">Verifier notes</label>
        <input class="form-input" id="vn-${r.id}" value="${r.verifier_notes || ''}" placeholder="Site visit, sample plots, findings…">
      </div>
      <div class="btn-row">
        ${next ? html`<button class="btn btn-${next[2]}" type="button" ${act('reviewIssuance', r.id, next[0])}>${next[1]}</button>` : ''}
        ${['SUBMITTED', 'UNDER_VERIFICATION', 'VERIFIED'].includes(r.status) ? html`<button class="btn btn-red" type="button" ${act('reviewIssuance', r.id, 'REJECTED')}>Reject</button>` : ''}
        ${r.has_certificate ? html`<button class="btn btn-outline" type="button" ${act('downloadAuthed', `/admin/verification/${r.id}/certificate`, `issuance-certificate-${r.id}.pdf`)}>Download certificate</button>` : ''}
      </div>
    </article>`;
  })}</div>`);
}

window.reviewIssuance = async (id, status, btn) => {
  const val = sel => document.getElementById(`${sel}-${id}`)?.value.trim();
  const body = {
    status,
    verifier_name: val('vvb') || undefined,
    verifier_notes: val('vn') || undefined,
    verified_annual_tco2e: parseFloat(val('vt')) || undefined,
    issued_total_tco2e: parseFloat(val('it')) || undefined,
    registry_serial_number: val('ser') || undefined,
  };
  if (status === 'UNDER_VERIFICATION' && !body.verifier_name) return toast('Name the third-party VVB first', 'error');
  if (status === 'ISSUED') {
    if (!body.issued_total_tco2e) return toast('Enter the issued total tCO₂e', 'error');
    const ok = await confirmDialog({
      title: 'Issue credits',
      description: `This mints ${fmtNum(body.issued_total_tco2e)} CCT into issuer custody and marks the listing as verified.`,
      warning: 'Issuance is recorded on-chain and cannot be reversed.',
      confirmLabel: 'Issue credits',
    });
    if (!ok) return;
  }
  if (status === 'REJECTED') {
    const values = await openDialog({
      title: 'Reject issuance request',
      fields: [{ name: 'notes', label: 'Reason', type: 'textarea', required: true, minLength: 5, value: body.verifier_notes || '' }],
      confirmLabel: 'Reject request',
      tone: 'red',
    });
    if (!values) return;
    body.verifier_notes = values.notes;
  }
  await withBusy(btn, 'Saving', async () => {
    try {
      const data = await apiJson(`/admin/verification/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
      toast(data.message, 'success');
      guarded('pending-issuance', loadPendingIssuance);
    } catch (e) { toast(e.message, 'error'); }
  });
};

guarded('pending-land', loadPendingLand);
guarded('pending-kyc', loadPendingKYC);
guarded('pending-issuance', loadPendingIssuance);
guarded('all-contracts', loadContracts);
guarded('all-inquiries', loadInquiries);
guarded('all-retirements', loadRetirements);
guarded('all-users', loadUsers);
