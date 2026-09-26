/** Sign-in and registration page. */
// Already signed in? Confirm the session cookie is still valid before redirecting.
const existing = getUser();
if (existing) {
  fetch(`${window.API}/auth/me`, { credentials: 'include' })
    .then(res => (res.ok ? res.json() : null))
    .then(me => {
      if (me) window.location.replace(portalForRole(me.role));
      else clearSession();
    })
    .catch(() => {});
}

// ── Tabs ──
function showAuth(name) {
  document.querySelectorAll('[data-auth]').forEach(t => {
    const on = t.dataset.auth === name;
    t.classList.toggle('active', on);
    t.setAttribute('aria-selected', on);
  });
  document.querySelectorAll('[data-auth-panel]').forEach(p => { p.hidden = p.dataset.authPanel !== name; });
  const first = document.querySelector(`[data-auth-panel="${name}"] input:not([type=radio])`);
  if (first) first.focus();
}
document.querySelectorAll('[data-auth]').forEach(t => t.addEventListener('click', () => showAuth(t.dataset.auth)));
if (location.hash === '#register') showAuth('register');

// ── Password visibility ──
document.querySelectorAll('[data-pw]').forEach(b => b.addEventListener('click', () => {
  const input = document.getElementById(b.dataset.pw);
  const show = input.type === 'password';
  input.type = show ? 'text' : 'password';
  b.textContent = show ? 'HIDE' : 'SHOW';
  b.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
}));

// ── Demo accounts ──
document.querySelectorAll('[data-demo]').forEach(b => b.addEventListener('click', () => {
  const [email, pw] = b.dataset.demo.split('|');
  document.getElementById('login-email').value = email;
  document.getElementById('login-password').value = pw;
  document.getElementById('login-form').requestSubmit();
}));

function setStatus(id, msg, isError) {
  const el = document.getElementById(id);
  el.textContent = msg;
  el.classList.toggle('error', !!isError);
}

async function signIn(email, password) {
  const res = await fetch(`${window.API}/auth/login`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...CSRF_HEADERS },
    body: JSON.stringify({ email, password }),
  });
  let data = null;
  try { data = await res.json(); } catch { throw new Error(`Invalid response from server (${res.status})`); }
  if (!res.ok) throw new Error(apiErrorMessage(data, 'Sign-in failed'));
  // The session itself is in httpOnly cookies; cache only the display profile.
  let profile = { role: data.role, full_name: data.full_name, user_id: data.user_id, email };
  try {
    const me = await apiJson('/auth/me');
    profile = { ...profile, organization: me.organization };
  } catch { /* non-essential */ }
  saveUser(profile);
  window.location.replace(portalForRole(data.role));
}

const friendly = e => (e.message === 'Failed to fetch' ? backendUnreachableMessage() : e.message);

document.getElementById('login-form').addEventListener('submit', async e => {
  e.preventDefault();
  if (!e.target.reportValidity()) return;
  const email = document.getElementById('login-email').value.trim();
  const password = document.getElementById('login-password').value;
  setStatus('login-status', '');
  await withBusy(document.getElementById('btn-login'), 'Signing in', async () => {
    try {
      await signIn(email, password);
      setStatus('login-status', 'Signed in. Redirecting…');
    } catch (err) {
      setStatus('login-status', friendly(err), true);
    }
  });
});

// ── Register ──
function syncRole() {
  const company = document.querySelector('input[name=role]:checked').value === 'company';
  const org = document.getElementById('reg-org');
  org.required = company;
  document.getElementById('reg-org-req').textContent = company ? '*' : '(optional)';
  org.placeholder = company ? 'Registered company name' : 'Farm, trust or cooperative';
}
document.querySelectorAll('input[name=role]').forEach(r => r.addEventListener('change', syncRole));
syncRole();

document.getElementById('register-form').addEventListener('submit', async e => {
  e.preventDefault();
  if (!e.target.reportValidity()) return;
  const val = id => document.getElementById(id).value.trim();
  const email = val('reg-email');
  const password = document.getElementById('reg-password').value;
  setStatus('register-status', '');
  await withBusy(document.getElementById('btn-register'), 'Creating account', async () => {
    try {
      const res = await fetch(`${window.API}/auth/register`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...CSRF_HEADERS },
        body: JSON.stringify({
          email,
          password,
          full_name: val('reg-name'),
          role: document.querySelector('input[name=role]:checked').value,
          organization: val('reg-org') || null,
          phone: val('reg-phone') || null,
        }),
      });
      let data = null;
      try { data = await res.json(); } catch { /* handled below */ }
      if (!res.ok) throw new Error(apiErrorMessage(data, 'Registration failed'));
      setStatus('register-status', 'Account created. Signing you in…');
      await signIn(email, password);
    } catch (err) {
      setStatus('register-status', friendly(err), true);
    }
  });
});
