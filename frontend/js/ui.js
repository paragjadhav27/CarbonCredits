/**
 * Shared portal UI kit: safe HTML templating, dialogs, tabs, busy buttons,
 * authenticated downloads and formatting. Loaded after config.js and auth.js.
 */

// ── Safe HTML ──
// Every server value goes through html`` so user-supplied text (messages, notes,
// names) can never inject markup. Nested html`` fragments pass through unescaped.
class SafeHtml {
  constructor(s) { this.s = s; }
  toString() { return this.s; }
}

function esc(v) {
  return String(v)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function _render(v) {
  if (v == null || v === false) return '';
  if (v instanceof SafeHtml) return v.s;
  if (Array.isArray(v)) return v.map(_render).join('');
  return esc(v);
}

function html(strings, ...vals) {
  let out = strings[0];
  vals.forEach((v, i) => { out += _render(v) + strings[i + 1]; });
  return new SafeHtml(out);
}

function setHTML(elOrId, content) {
  const el = typeof elOrId === 'string' ? document.getElementById(elOrId) : elOrId;
  if (el) el.innerHTML = _render(content);
  return el;
}

// ── Formatting ──
function fmtNum(v, digits = 2) {
  if (v == null || v === '' || Number.isNaN(Number(v))) return '—';
  return Number(v).toLocaleString('en-IN', { maximumFractionDigits: digits });
}

function fmtINR(v) {
  if (v == null) return '—';
  return '₹' + Number(v).toLocaleString('en-IN', { maximumFractionDigits: 0 });
}

function fmtDate(v) {
  if (!v) return '—';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return String(v);
  return d.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

function humanize(s) {
  return s ? String(s).replace(/_/g, ' ').toLowerCase().replace(/^\w/, c => c.toUpperCase()) : '—';
}

const DOC_TYPES = {
  '7_12_extract': '7/12 extract',
  sale_deed: 'Sale deed',
  mutation_entry: 'Mutation entry',
  survey_settlement: 'Survey settlement record',
  property_card: 'Property card',
  other: 'Other official record',
};

function docTypeLabel(t) {
  return DOC_TYPES[t] || humanize(t);
}

function shortHash(h) {
  return h && h.length > 18 ? `${h.slice(0, 10)}…${h.slice(-6)}` : (h || '');
}

// ── Status pills ──
const STATUS_TONE = {
  VERIFIED: 'ok', ISSUED: 'ok', RETIRED: 'ok', SIGNED: 'ok', COMPLETED: 'ok', PAID: 'ok', ACCEPTED: 'ok', ACTIVE: 'ok',
  PENDING: 'warn', UNDER_VERIFICATION: 'warn', PARTIALLY_SIGNED: 'warn', UNDER_REVIEW: 'warn', UNPAID: 'warn',
  SUBMITTED: 'info', INFO: 'info',
  REJECTED: 'bad', DECLINED: 'bad', FAILED: 'bad',
  DRAFT: 'neutral', NOT_STARTED: 'neutral', NOT_SUBMITTED: 'neutral', PRELIMINARY: 'neutral',
};

function pill(status, label) {
  const key = String(status || '').toUpperCase();
  return html`<span class="pill pill-${STATUS_TONE[key] || 'neutral'}">${label || humanize(key)}</span>`;
}

// ── Page states ──
function emptyState(title, hint) {
  return html`<div class="state state-empty"><div class="state-title">${title}</div>${hint ? html`<div class="state-hint">${hint}</div>` : ''}</div>`;
}

function loadingState(rows = 2) {
  return html`<div class="state-loading" aria-busy="true" aria-label="Loading">${Array.from({ length: rows }, () => html`<div class="skeleton"></div>`)}</div>`;
}

const _retry = {};
window.__retryRun = elId => _retry[elId]?.();

/** Run a section loader; on failure show an inline error with a Retry button. */
async function guarded(elId, fn) {
  _retry[elId] = () => guarded(elId, fn);
  try {
    await fn();
  } catch (e) {
    if (e.message === 'Session expired') return;
    setHTML(elId, html`<div class="state state-error" role="alert">
      <div class="state-title">Couldn't load this section</div>
      <div class="state-hint">${e.message}</div>
      <button class="btn btn-outline btn-sm" type="button" ${act('__retryRun', elId)}>Retry</button>
    </div>`);
  }
}

// ── Declarative actions ──
// Markup never carries inline handlers (a strict CSP forbids them). Instead:
//   <button ${act('fn', 1, 'x')}>        click  → window.fn(1, 'x', button)
//   <form ${submitAct('fn', 1)}>          submit → window.fn(1, form)   (default prevented)
// Arguments travel as escaped JSON in data-args.
function act(name, ...args) {
  return html`data-action="${name}"${args.length ? html` data-args="${JSON.stringify(args)}"` : ''}`;
}

function submitAct(name, ...args) {
  return html`data-submit="${name}"${args.length ? html` data-args="${JSON.stringify(args)}"` : ''}`;
}

function _invoke(el, name, target) {
  const fn = window[name];
  if (typeof fn !== 'function') {
    console.error(`Unknown action: ${name}`);
    return;
  }
  const args = el.dataset.args ? JSON.parse(el.dataset.args) : [];
  fn(...args, target);
}

document.addEventListener('click', e => {
  const el = e.target.closest('[data-action]');
  if (!el || el.disabled) return;
  e.preventDefault();
  _invoke(el, el.dataset.action, el);
});

// Non-button elements acting as buttons (role="button") respond to Enter and Space.
document.addEventListener('keydown', e => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  const el = e.target.closest('[data-action][role="button"]');
  if (!el || el !== e.target) return;
  e.preventDefault();
  el.click();
});

document.addEventListener('submit', e => {
  const form = e.target.closest('form[data-submit]');
  if (!form) return;
  e.preventDefault();
  _invoke(form, form.dataset.submit, form);
});

// ── API ──
/** apiFetch + JSON parse + throw a readable error on non-2xx. */
async function apiJson(path, options = {}) {
  let res;
  try {
    res = await apiFetch(path, options);
  } catch (e) {
    throw new Error(e.message === 'Failed to fetch' ? backendUnreachableMessage() : e.message);
  }
  let data = null;
  try { data = await res.json(); } catch { /* empty or non-JSON body */ }
  if (!res.ok) throw new Error(apiErrorMessage(data, `Request failed (${res.status})`));
  return data;
}

/** Download a protected file (PDF, certificate) with the bearer token attached. */
async function downloadAuthed(path, filename) {
  try {
    const res = await apiFetch(path);
    if (!res.ok) {
      let data = null;
      try { data = await res.json(); } catch { /* not JSON */ }
      throw new Error(apiErrorMessage(data, `Download failed (${res.status})`));
    }
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  } catch (e) {
    toast(e.message, 'error');
  }
}
window.downloadAuthed = downloadAuthed;

/** Disable a button while an async action runs; prevents double submits. */
async function withBusy(btn, busyLabel, fn) {
  if (!btn || btn.disabled) return;
  const original = btn.innerHTML;
  btn.disabled = true;
  btn.setAttribute('aria-busy', 'true');
  btn.innerHTML = `<span class="spinner" aria-hidden="true"></span>${esc(busyLabel)}`;
  try {
    return await fn();
  } finally {
    btn.disabled = false;
    btn.removeAttribute('aria-busy');
    btn.innerHTML = original;
  }
}

// ── Dialog ──
/**
 * Modal form dialog built on native <dialog> (focus trap + Esc for free).
 * fields: [{ name, label, type: text|textarea|number|select|checkbox, value, required,
 *            minLength, min, max, step, placeholder, help, options: [{value,label}] }]
 * Resolves to an object of values, or null when cancelled.
 */
function openDialog({ title, description, fields = [], confirmLabel = 'Confirm', tone = 'green', warning }) {
  return new Promise(resolve => {
    const dlg = document.createElement('dialog');
    dlg.className = 'dialog';
    const fieldHtml = fields.map(f => {
      const id = `dlg-${f.name}`;
      const req = f.required ? new SafeHtml(' required') : '';
      const common = html`id="${id}" name="${f.name}"${req}`;
      let control;
      if (f.type === 'textarea') {
        control = html`<textarea class="form-textarea" ${common} rows="4" ${f.minLength ? html`minlength="${f.minLength}"` : ''} placeholder="${f.placeholder || ''}">${f.value || ''}</textarea>`;
      } else if (f.type === 'select') {
        control = html`<select class="form-select" ${common}>${f.options.map(o => html`<option value="${o.value}" ${o.value === f.value ? new SafeHtml('selected') : ''}>${o.label}</option>`)}</select>`;
      } else if (f.type === 'checkbox') {
        return html`<label class="check-row"><input type="checkbox" ${common}> <span>${f.label}</span></label>`;
      } else {
        control = html`<input class="form-input" type="${f.type || 'text'}" ${common} value="${f.value ?? ''}"
          ${f.minLength ? html`minlength="${f.minLength}"` : ''} ${f.min != null ? html`min="${f.min}"` : ''}
          ${f.max != null ? html`max="${f.max}"` : ''} ${f.step != null ? html`step="${f.step}"` : ''} placeholder="${f.placeholder || ''}">`;
      }
      return html`<div class="form-group"><label class="form-label" for="${id}">${f.label}${f.required ? ' *' : ''}</label>${control}${f.help ? html`<div class="form-help">${f.help}</div>` : ''}</div>`;
    });
    dlg.innerHTML = String(html`
      <form method="dialog" class="dialog-form" novalidate>
        <div class="dialog-head">
          <h2 class="dialog-title">${title}</h2>
          <button type="button" class="icon-btn" data-cancel aria-label="Close">✕</button>
        </div>
        ${description ? html`<p class="dialog-desc">${description}</p>` : ''}
        ${warning ? html`<div class="callout callout-warn">${warning}</div>` : ''}
        ${fieldHtml}
        <div class="dialog-error" role="alert"></div>
        <div class="dialog-actions">
          <button type="button" class="btn btn-outline" data-cancel>Cancel</button>
          <button type="submit" class="btn btn-${tone}">${confirmLabel}</button>
        </div>
      </form>`);
    document.body.appendChild(dlg);
    const form = dlg.querySelector('form');
    let result = null;

    const close = () => { dlg.close(); };
    dlg.querySelectorAll('[data-cancel]').forEach(b => b.addEventListener('click', close));
    dlg.addEventListener('close', () => { dlg.remove(); resolve(result); });
    form.addEventListener('submit', e => {
      e.preventDefault();
      if (!form.checkValidity()) {
        const bad = form.querySelector(':invalid');
        dlg.querySelector('.dialog-error').textContent = bad.validationMessage;
        bad.focus();
        return;
      }
      result = {};
      fields.forEach(f => {
        const el = form.elements[f.name];
        result[f.name] = f.type === 'checkbox' ? el.checked : el.value.trim();
      });
      close();
    });
    dlg.showModal();
    const first = dlg.querySelector('input:not([type=checkbox]),textarea,select');
    if (first) first.focus();
  });
}

function confirmDialog({ title, description, confirmLabel = 'Confirm', tone = 'green', warning }) {
  return openDialog({ title, description, confirmLabel, tone, warning }).then(r => r !== null);
}

// ── Tabs ──
// Buttons: .portal-tab[data-tab]; panels: .tab-panel[data-panel]. State lives in the URL hash.
function initTabs(defaultTab) {
  const tabs = [...document.querySelectorAll('.portal-tab')];
  const panels = [...document.querySelectorAll('.tab-panel')];
  const names = tabs.map(t => t.dataset.tab);

  function show(name, push) {
    if (!names.includes(name)) name = defaultTab;
    tabs.forEach(t => {
      const on = t.dataset.tab === name;
      t.classList.toggle('active', on);
      t.setAttribute('aria-selected', on);
      t.tabIndex = on ? 0 : -1;
    });
    panels.forEach(p => { p.hidden = p.dataset.panel !== name; });
    if (push) history.replaceState(null, '', `#${name}`);
    document.dispatchEvent(new CustomEvent('tabshown', { detail: name }));
  }

  tabs.forEach((t, i) => {
    t.addEventListener('click', () => show(t.dataset.tab, true));
    t.addEventListener('keydown', e => {
      const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (!d) return;
      const next = tabs[(i + d + tabs.length) % tabs.length];
      next.focus();
      show(next.dataset.tab, true);
    });
  });
  window.addEventListener('hashchange', () => show(location.hash.slice(1), false));
  show(location.hash.slice(1) || defaultTab, false);
  window.showTab = name => { show(name, true); window.scrollTo({ top: 0, behavior: 'smooth' }); };
}

function setTabBadge(name, count) {
  const tab = document.querySelector(`.portal-tab[data-tab="${name}"]`);
  if (!tab) return;
  let b = tab.querySelector('.tab-badge');
  if (!count) { if (b) b.remove(); return; }
  if (!b) { b = document.createElement('span'); b.className = 'tab-badge'; tab.appendChild(b); }
  b.textContent = count;
}

// ── Copy-to-clipboard for hashes / serials ──
function copyable(text, display) {
  if (!text) return '—';
  return html`<button type="button" class="copy" data-copy="${text}" title="Copy ${text}">${display || text}</button>`;
}

document.addEventListener('click', async e => {
  const b = e.target.closest('[data-copy]');
  if (!b) return;
  try {
    await navigator.clipboard.writeText(b.dataset.copy);
    toast('Copied to clipboard', 'success');
  } catch {
    toast('Copy failed — select the text manually', 'error');
  }
});

// ── Portal header ──
function initPortalHeader(user, roleLabel) {
  const el = document.getElementById('nav-user');
  if (!el) return;
  const initials = (user.full_name || '?').split(/\s+/).map(p => p[0]).slice(0, 2).join('').toUpperCase();
  setHTML(el, html`<span class="avatar" aria-hidden="true">${initials}</span>
    <span class="nav-user-text"><strong>${user.full_name}</strong><small>${roleLabel}</small></span>`);
}
