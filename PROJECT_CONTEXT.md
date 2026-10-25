# CarbonChain — Project Context

> **Purpose:** Mumbai / Thane carbon credit marketplace with real satellite data where available, role-based portals, and a landowner → verification → listing → company → retirement workflow recorded on a blockchain.

**Repo:** https://github.com/FinalYearProject-CarbonCredits/CarbonCredits  
**Last update (2026-10-24):** Feature work complete. Self-custody retirement verified end to end on a live Hardhat chain, calculator default model moved to `claude-opus-5-5`, docs synced with the code.  
**Previous major update (2026-10-16):** MetaMask wallet linking (signed-nonce ownership proof) and self-custody credit retirement, CCT made indivisible (0 decimals), "paid leases waiting for credits" notice for companies, portal session/role check.  
**Earlier (2026-09-28):** Production hardening — cookie sessions + CSRF, strict CSP, auth on previously open write endpoints, redesigned tabbed portals, public dashboard on live data only, server-side calculator AI, Docker stack, CI.  
**Branch:** `feature/production-hardening`. Production hardening is pushed (`d6c9da5`). As of 2026-10-24 the MetaMask / self-custody work is not committed yet, and no PR to `main` is open

## Current status snapshot

✅ Implemented
- Real local Hardhat chain with `CarbonCreditToken` and `CarbonRegistry`
- Web3-backed mint, trade, lease milestone and retirement recording through `backend/services/blockchain.py`
- SQLite / PostgreSQL + chain tx metadata (`tx_hash`, `block_number`) for chain-backed rows
- Landowner document upload, admin verification, KYC flow, lease inquiry, contract signing/payment
- Verra / Gold Standard-style issuance workflow; full retirement workflow (on-chain burn, certificate, public lookup)
- MetaMask wallet linking for any portal user (signed one-time nonce), and self-custody retirement: CCT is delivered to the company's wallet, which burns it itself
- Tabbed, mobile-friendly portals with dialogs, loading/empty/error states and self-service sign-up
- httpOnly cookie sessions, CSRF protection, strict Content-Security-Policy, login throttling
- Public dashboard driven entirely by live data (`GET /api/dashboard`)
- One-command Docker stack and GitHub Actions CI

🔜 Planned / future work
- Wallet custody beyond retirement: issued credits still sit in issuer custody until a
  company retires them; trades and leases do not move CCT between user wallets
- Monitoring / alerting and a proper migration tool (Alembic) for PostgreSQL deployments
- Redis-backed rate limits for multi-worker deployments
- Email notifications (KYC approved, inquiry received, contract signed)

---

## How to Run

The backend serves both the API and the frontend from **one origin**. Cookie sessions,
the CSRF check and the CSP rely on that, so open the site through the backend.

### Option A — Docker (everything in one command)

```bash
docker compose up --build              # http://localhost:8000
APP_PORT=8010 docker compose up --build   # if port 8000 is taken
```

Starts `chain` (Hardhat node) → `deploy` (deploys contracts, exports ABIs/addresses to a
shared volume) → `app` (migrates, seeds demo data, serves the site). Reset all data with
`docker compose down -v`.

### Option B — Local (uses `backend/carbonchain_mumbai.db`)

Two terminals:

| Step | Folder | Command |
|------|--------|---------|
| 1. Blockchain | `blockchain/` | `npx hardhat node` |
| 2. Deploy contracts | `blockchain/` | `npx hardhat run scripts/deploy.js --network localhost` |
| 3. App | `backend/` | `python main.py` (or `PORT=8001 python main.py`) |

| URL | Page |
|-----|------|
| http://127.0.0.1:8000/ | Public dashboard |
| http://127.0.0.1:8000/login.html | Sign in / create account |
| http://127.0.0.1:8000/docs | API docs (Swagger) |
| http://127.0.0.1:8000/health/ready | DB + blockchain health |

**Notes**
- On this development machine another project (`facelens-api`) holds `127.0.0.1:8000`, so run with `PORT=8001`.
- The Hardhat chain is in memory: every restart starts an empty chain. Tx hashes stored in the DB from earlier runs point at a chain that no longer exists; new actions are recorded normally.
- Step 2 rewrites `backend/services/contracts/addresses.json` with the new chain's addresses. That is a local artifact — don't commit it unless you want new defaults.
- A separate static server (`python -m http.server 5500` in `frontend/`) still works in dev; pages then call the API on port 8000.
- Optional: set `ANTHROPIC_API_KEY` in `backend/.env` so the calculator's offset plan is written by Claude.
- Optional: MetaMask. **Connect MetaMask** in a portal adds the network (**CarbonChain Hardhat**, RPC `http://127.0.0.1:8545`, chain ID `31337`); set `CHAIN_PUBLIC_RPC_URL` if the browser reaches the chain at another address. After every Hardhat restart clear MetaMask's activity data (Settings → Advanced → Clear activity tab data) or its transactions fail with a nonce error.

**Demo logins** (also one-click buttons under "Demo accounts" on the sign-in page):

| Role | Email | Password | Portal |
|------|-------|----------|--------|
| Admin | admin@carbonchain.in | admin123 | `/admin.html` |
| Landowner | landowner@example.com | user123 | `/landowner.html` |
| Company | company@example.com | company123 | `/company.html` |

---

## What Is Added (Implemented)

### 1. Public dashboard (`frontend/index.html`, `js/app.js`)

Every figure comes from the backend; if it is unreachable the page shows "—" and says so.

| Tab | Content | Source |
|-----|---------|--------|
| Dashboard | Projects tracked, tCO₂e issued / retired, avg NDVI, CCT minted, trades + volume, open listings, recent activity, issuance pipeline, project mix | `GET /api/dashboard` |
| Satellite Data | NDVI per zone (measured / total), last MODIS date, data sources; admin-only MODIS refresh | `GET /api/ndvi/mumbai`, `POST /api/ndvi/refresh` |
| Blockchain | Chain height, network, CCT circulating, chain explorer, recent on-chain tx, admin-only mint form | `/api/blockchain/*`, `POST /api/credits/mint` |
| Trading | Indicative price, total volume, trade count, recent trades; recording a trade needs company/admin sign-in | `GET/POST /api/trades` |
| Projects | Project registry; admin-only registration | `GET/POST /api/projects` |
| Calculator | Scope 1–3 footprint, offset plan (Claude or rule-based, labelled) | `POST /api/calculator/recommend` |
| Forest Map | OSM projects, weather, NDVI summary, parcel draw + biomass analysis | `/api/projects`, `/api/weather/mumbai`, `/api/parcels` |

### 2. Authentication & roles

| File / area | What |
|-------------|------|
| `backend/routes/auth.py` | Register, login, `/token`, `/me`, refresh, logout. Browser clients (header `X-Requested-With: CarbonChain`) get httpOnly cookies; API clients get tokens in the body. Wallet linking: `GET /wallet/nonce`, `POST /wallet/verify`, `DELETE /wallet`, `GET /wallet/balance` |
| `backend/services/auth.py` | bcrypt passwords, JWT, env-based secret, refresh tokens, cookie helpers, role guards (Bearer header **or** `cc_access` cookie) |
| `backend/services/rate_limit.py` | Sliding-window limiter: failed logins (5 / 15 min per IP + email → 429) and calculator AI calls (10 / hour per IP) |
| `backend/models/user.py` | Users: admin, landowner, company; `wallet_address` plus `wallet_verified_at` (set only by a signed nonce) and the pending `wallet_nonce` |
| `backend/models/refresh_token.py` | Refresh token storage (SHA-256 hashed, revocable, rotated) |
| `frontend/login.html`, `js/login.js` | Sign in, self-service registration (landowner / company), password toggle, demo buttons |
| `frontend/js/auth.js`, `config.js` | Cookie session (`apiFetch` with credentials + CSRF header, silent refresh on 401), cached display profile, role routing, API base URL. Each portal asks `/api/auth/me` who the session really belongs to and redirects if the cached role is stale |
| `frontend/js/wallet.js` | MetaMask link via `window.ethereum` only (no Ethereum library, CSP stays `connect-src 'self'`): add/switch network, sign nonce, header wallet chip with CCT balance, add CCT token, send backend-built transactions |

### 3. Landowner portal (`landowner.html`, tabs: Overview · My land · KYC · Listings & issuance · Leases)

| Feature | Backend | Frontend |
|---------|---------|----------|
| Onboarding stepper | — (derived from data below) | Register → land verified → KYC → publish → credits issued, with next-step link |
| Draw boundary + upload deed | `POST /api/landowner/land/register` | Map draw + validated form |
| Server-computed area/centroid | `services/geometry.py` | No manual lat/lon entry |
| My parcels | `GET /api/landowner/land` | Parcel cards + admin notes |
| Carbon analysis | `POST /api/landowner/land/{id}/analyze` | Structured result (potential, net creditable, NDVI, AGBD, additionality, trend) |
| KYC submit | `POST /api/landowner/kyc/submit` | Status, admin notes, resubmit; locked once verified |
| Publish listing | `POST /api/landowner/listings` | Requires verified land + KYC |
| Submit for issuance | `POST /api/landowner/listings/{id}/verification/submit` | Registry + methodology dialog |
| Issuance status | listing `issuance` field | Status pill, serial, VVB, certificate download |
| Lease inquiry inbox | `GET/PATCH /api/landowner/inquiries` | Accept / decline dialog |
| Threaded messaging | `GET/POST /api/landowner/inquiries/{id}/messages` | Chat, polls every 10 s while open |
| Lease contracts | `GET /api/landowner/contracts`, `POST .../sign` | E-sign dialog with consent checkbox, PDF, blockchain audit |

### 4. Company portal (`company.html`, tabs: Marketplace · Inquiries · Contracts · Credits & retirement · Registry lookup)

| Feature | Backend | Frontend |
|---------|---------|----------|
| Browse verified landowners | `GET /api/company/available-landowners` | Search, filter (issued / not inquired), sort, map with focus |
| Express lease interest | `POST /api/company/inquiries` | Dialog; listing shows existing inquiry status |
| Registry serial lookup | `GET /api/registry/credits/{serial}` | Result card incl. retired / remaining |
| Threaded messaging | `GET/POST /api/company/inquiries/{id}/messages` | Chat, polls every 10 s while open |
| Lease contracts | `GET /api/company/contracts`, `POST .../sign`, `POST .../pay` | Sign + record payment dialogs, PDF, blockchain audit |
| Retirable credits | `GET /api/company/retirable` | Remaining tCO₂e per leased listing, plus `awaiting_issuance`: paid leases whose credits are not issued yet, with the reason |
| Retire credits | `POST /api/company/retirements` (`self_custody` when a MetaMask wallet is linked) | Form + irreversible-action confirmation; button locked during burn |
| Confirm wallet burn | `POST /api/company/retirements/{id}/confirm` | MetaMask signs `retire()`; backend verifies the receipt. Pending rows show **Sign burn in MetaMask** |
| Retirement history | `GET /api/company/retirements`, `GET .../certificate` | Certificate cards + PDF download |
| Wallet | `GET/PATCH /api/company/wallet`, `/api/auth/wallet/*` | **Connect MetaMask** (verified, self-custody) or **Enter address manually** (unverified, only named as beneficiary) |

### 5. Admin portal (`admin.html`, tabs: Overview · Land & KYC · Issuance · Leases · Retirements · Users)

| Feature | Backend | Frontend |
|---------|---------|----------|
| KPI overview | aggregated from the endpoints below | Queue sizes + totals, click-through to tabs |
| Pending land verification | `GET/PATCH /api/admin/land/*` | Document viewer, mismatch warning, verify / reject with notes |
| Pending KYC | `GET/PATCH /api/admin/kyc/*` | Verify / reject with notes |
| Credit issuance queue | `GET/PATCH /api/admin/verification/*` | Assign VVB → verify → issue (confirmation: mints on-chain) |
| All users | `GET /api/admin/users` | Searchable, role-filterable table |
| Lease inquiries + contracts | `GET /api/admin/inquiries`, `/api/admin/contracts` | Read-only monitors, messages, blockchain audit |
| Credit retirement log | `GET /api/admin/retirements` | Table with certificate, beneficiary, tx |

### 6. Carbon / biomass pipeline

| Service | Role |
|---------|------|
| `services/sentinel.py` | Sentinel-2 L2A via Element84 STAC |
| `services/gedi.py` | GEDI L4A footprint queries |
| `services/biomass.py` | Orchestrates NDVI + GEDI + AGBD-Lite RF |
| `services/agbd_lite.py` | Trained RF on GEDI + Sentinel features when in-parcel GEDI missing |
| `services/agbd_lite_model.json` | Serialized 40-tree forest (hold-out R² ≈ 0.83) |
| `services/carbon.py` | Biomass → carbon stock → CO₂e |
| `services/credit_potential.py` | Preliminary credit range by land type |
| `services/baseline.py` | Baseline, additionality, leakage, buffer |
| `services/historical.py` | ~12-month NDVI change screening |
| `services/land_registration.py` | GeoJSON validation, document upload |
| `utils/fetch_ndvi.py` | NASA MODIS MOD13Q1 point NDVI (ORNL DAAC) for the regional zones |

**Public parcel API** (Forest Map tab): `backend/routes/parcels.py`  
**Deprecated:** `POST /api/estimate/point` → 410 Gone (free lat/lon entry removed)

### 7. Database models

| Model | Table | Purpose |
|-------|-------|---------|
| `User` | users | Auth + roles + linked wallet (`wallet_verified_at`, nonce) |
| `KYCRecord` | kyc_records | Offline KYC workflow |
| `LandParcel` | land_parcels | Drawn boundary + document metadata |
| `CarbonAssessment` | carbon_assessments | Analysis results per parcel |
| `LandListing` | land_listings | Published land for companies |
| `LeaseInquiry` | lease_inquiries | Company ↔ landowner interest |
| `LeaseContract` | lease_contracts | Contract PDF, e-sign, payment tracking |
| `InquiryMessage` | inquiry_messages | Threaded chat messages |
| `RefreshToken` | refresh_tokens | JWT refresh token rotation |
| `CreditIssuance` | credit_issuances | Verra/GS verification & issuance trail (+ mint `tx_hash`, `minted_cct`) |
| `CreditRetirement` | credit_retirements | Permanent offset claims, burn tx + certificate; `custody_mode` (`ISSUER` / `WALLET`) and delivery tx for wallet retirements |
| Legacy | projects, credits, trades, ndvi_records | Public dashboard (`ndvi_value` is `NULL` until measured) |

**Storage:** SQLite (default) or PostgreSQL via `DATABASE_URL` env var  
**Database file:** `backend/carbonchain_mumbai.db` (gitignored, SQLite only; Docker uses `/data/carbonchain.db` on a volume)  
**Documents:** `backend/data/documents/` (gitignored)  
**Contracts:** `backend/data/contracts/` (gitignored)  
**NDVI rasters:** `backend/data/rasters/` (gitignored)  
**Backups:** `backend/data/backups/` (gitignored, PostgreSQL only)  
**Issuance / retirement certificates:** `backend/data/certificates/` (gitignored)

### 8. Seed & migration

- `seed_users.py` — demo admin, landowner, company + sample KYC/listings
- `main.py: seed_database()` — OSM projects, demo credits/trades, NDVI zones (unmeasured until refresh)
- `migrate.py` — lightweight SQLite/PG column migrations (incl. the wallet and `custody_mode` / `delivery_*` columns); clears legacy `0.0` NDVI placeholders to `NULL`
- `docker-entrypoint.sh` — migrate, seed when `SEED_DEMO=1`, start uvicorn
- `scripts/validate_gedi.py` — GEDI coverage sanity check
- `scripts/train_agbd_lite.py` — retrain AGBD-Lite RF → `services/agbd_lite_model.json`
- `scripts/backup_db.py` — PostgreSQL backup with pg_dump + retention

### 9. Data honesty labels

All portal carbon figures start labelled **PRELIMINARY**. After admin records third-party verification and issuance, the listing is marked verified (`preliminary_only=false`) and shows a registry / tracking serial. Disclaimers are returned in API responses. The CCT price is labelled indicative everywhere, and the calculator states whether Claude or the rule-based planner produced the plan.

### 10. Digital lease signing

| Component | Details |
|-----------|--------|
| Contract creation | Auto-generated `DRAFT` when landowner accepts inquiry (`services/contract_service.py`) |
| PDF generation | Full contract PDF via `reportlab` (parties, land, terms, signatures, payment status) |
| E-sign | Both parties type full name and tick an e-signature consent box (`POST .../contracts/{id}/sign`) |
| Status flow | `DRAFT` → `PARTIALLY_SIGNED` → `SIGNED` → `COMPLETED` |
| Payment recording | Company records UPI/NEFT/cheque ref (`POST .../contracts/{id}/pay`) |
| PDF download | Fetched with the session (`downloadAuthed`), updated after each sign/pay action |
| On-chain milestones | `DRAFT`, `LANDOWNER_SIGNED`, `COMPANY_SIGNED`, `PAID` recorded via `CarbonRegistry` |

### 11. Company ↔ landowner messaging

| Component | Details |
|-----------|--------|
| Model | `InquiryMessage` — linked to inquiry, tracks sender role |
| API | `GET/POST /api/{landowner,company}/inquiries/{id}/messages` |
| Chat UI | Threaded panel on accepted inquiries, own messages on the right, polls every 10 s while open |
| Access control | Both parties can message on `SUBMITTED` or `ACCEPTED` inquiries |

### 12. Production auth & security

| Component | Details |
|-----------|--------|
| Secret | `CARBONCHAIN_SECRET` from env; crashes on startup if weak/missing in production |
| Sessions | `cc_access` (path `/`) and `cc_refresh` (path `/api/auth`) cookies: httpOnly, `SameSite=Strict`, `Secure` in production (`COOKIE_SECURE`) |
| Refresh tokens | SHA-256 hashed, stored in DB, 7-day expiry, rotated on every refresh |
| Frontend refresh | `apiFetch()` sends cookies; on 401 calls `/api/auth/refresh` once, retries, else redirects to sign-in |
| Logout | Revokes the refresh token and clears both cookies |
| CSRF | `CSRFMiddleware` (`main.py`): cookie-authenticated POST/PUT/PATCH/DELETE need `X-Requested-With: CarbonChain` |
| CSP | Sent on every page the backend serves: `script-src 'self' https://cdnjs.cloudflare.com`, `connect-src 'self'`, `frame-ancestors 'none'` |
| Security headers | `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, HSTS in production |
| XSS | All rendered server data goes through the escaping `html` template in `ui.js`; no inline handlers (`data-action` dispatch) |
| Endpoint auth | Admin: `/api/credits/mint`, project create/update/delete, `/api/ndvi/refresh`. Company or admin: `POST /api/trades` |
| Passwords | 8+ characters at registration; organisation required for company accounts |
| HTTPS redirect | Middleware activates when `CARBONCHAIN_ENV=production` (checks `X-Forwarded-Proto`) |
| CORS | Credentialed; production uses `ALLOWED_ORIGINS`, development also allows localhost / 127.x origins |

### 13. Production database

| Component | Details |
|-----------|--------|
| Dual support | `database.py` reads `DATABASE_URL` — defaults to SQLite, supports PostgreSQL |
| Pool settings | PostgreSQL: `pool_size=10`, `max_overflow=20`, `pool_recycle=1800`, `pool_pre_ping=True` |
| Migrations | `migrate.py` handles PG-specific types (`TIMESTAMP` vs `DATETIME`) |
| Backup | `scripts/backup_db.py` — `pg_dump` with timestamped files and configurable retention |
| Dependencies | `psycopg2-binary` in `requirements.txt` |
| Unified engine | All models (including legacy demo) share the canonical `database.py` engine |

### 14. Verified carbon credit issuance (Verra / Gold Standard style)

| Component | Details |
|-----------|--------|
| Workflow | `SUBMITTED` → `UNDER_VERIFICATION` (assign VVB) → `VERIFIED` → `ISSUED` (or `REJECTED`) |
| Registries | Verra VCS, Gold Standard — methodology codes validated per registry |
| Third-party VVB | Admin must name the Validation & Verification Body before verification starts |
| Serial | Paste real VCS/GS ID, or auto-generate `CC-TRACK-{VCS\|GS}-IN-MH-{id}-{year}` |
| Listing update | On `ISSUED`, `preliminary_only=false` and credit figures become verified amounts |
| Minting | On `ISSUED`, `issued_total_tco2e` CCT is minted into issuer custody |
| Certificate PDF | Generated on VERIFIED/ISSUED via reportlab |
| Public lookup | `GET /api/registry/credits/{serial}` |
| Honesty | No live Verra/Gold Standard API exists for issuance — this is an audit-trail workflow |

### 15. AGBD-Lite ML model (GEDI + Sentinel)

| Component | Details |
|-----------|--------|
| Algorithm | Random Forest regressor, 40 trees, depth 6 |
| Features | NDVI, EVI, NDVI², EVI², NDVI×EVI, NDVI std, nearby GEDI mean, has-nearby flag |
| Labels | GEDI L4A-style AGBD (Mg/ha) with 20–30% relative uncertainty |
| Hold-out | R² ≈ 0.83, RMSE ≈ 20 Mg/ha (`scripts/train_agbd_lite.py`) |
| Inference | Pure Python tree walk — `services/agbd_lite_model.json` (no sklearn at runtime) |
| Fallback | Original NDVI power-law if the model file is missing |
| Pipeline | In-parcel GEDI used when present; otherwise AGBD-Lite RF (+ nearby GEDI prior) |

### 16. Carbon credit retirement

Retirement is what turns an issued credit into a claimed offset: the units are
permanently removed from circulation so they cannot be resold or double-counted.

| Component | Details |
|-----------|--------|
| Entitlement | Company holds a **PAID** `LeaseContract` on a listing whose `CreditIssuance` is **ISSUED**. Pool per listing = `issued_total_tco2e` minus everything already retired against it |
| Minting | When admin marks an issuance `ISSUED`, matching CCT is minted into issuer custody (`minted_cct`, `tx_hash`) — without this there would be no tokens to burn |
| Custodial burn (`custody_mode=ISSUER`, default) | `CarbonCreditToken.retireFor(beneficiary, amount)` (`onlyOwner`) burns from issuer custody but emits `CreditRetired(beneficiary, amount)`. Beneficiary = the company's wallet address (typed-in or verified), else the issuer. `RETIRED` when the call returns |
| Self-custody burn (`custody_mode=WALLET`, `self_custody: true`) | Needs a MetaMask-verified wallet. The platform transfers the CCT to that wallet (`delivery_tx_hash`) and the row stays `PENDING`; the response's `wallet_action` is the `retire(amount)` call for MetaMask to sign. `POST .../{id}/confirm {tx_hash}` checks the receipt (succeeded, sent to the CCT contract, `CreditRetired` for this wallet and amount, hash not already used) before marking `RETIRED` |
| Wallet linking | `GET /api/auth/wallet/nonce` → MetaMask `personal_sign` → `POST /api/auth/wallet/verify`. The backend recovers the signer; nonces expire after 10 min and are single-use; one wallet per account. A typed-in address (`PATCH /api/company/wallet`) clears verification |
| Gas (development only) | Outside production, the backend sends a wallet 0.05 test ETH when it holds less than 0.005 ETH so a fresh MetaMask account can pay for `retire()` |
| Unit convention | 1 CCT = 1 tCO₂e. The token has 0 decimals, so MetaMask shows whole tonnes |
| Failure handling | DB row is written first, then the chain call; `db.rollback()` + 502 on `ChainUnavailableError`, so a burn never happens without a record |
| Certificate | `retirement_certificate_{id}.pdf` via reportlab → `backend/data/certificates/` |
| Public verification | `GET /api/registry/retirements/{certificate_id}` (unauthenticated); `GET /api/registry/credits/{serial}` also reports `retired_tco2e` / `remaining_tco2e` |
| Honesty | A CarbonChain tracking record, not a Verra/Gold Standard registry retirement. `certificate_id` is a CarbonChain identifier; real retirement still happens in the registry's own system |
| Status flow | `PENDING` → `RETIRED` (or `FAILED`); wallet retirements stay `PENDING` until the burn is confirmed |
| Verified end to end (custodial) | Docker run on a live chain: issue 400 → 4 lease milestones → retire 150 → supply 400 minted / 150 retired / 250 circulating, certificate PDF + public lookup |
| Verified end to end (self-custody) | Live Hardhat chain, real backend chain code (no stubs), a fresh key standing in for MetaMask, 2026-10-24: link rejected for another key's signature and for a reused nonce, linked with the real signature; retirement delivered 40 CCT and topped up gas for a 0-ETH wallet; confirm rejected the delivery tx, a 5-CCT burn, another company, and a burn already used by a second retirement; the wallet's `retire(40)` confirmed to `RETIRED`, wallet back to 0 CCT, certificate PDF + public lookup. The MetaMask extension UI itself (`wallet.js`) was not part of this run |

### 17. Portal UI kit & frontend architecture

| Component | Details |
|-----------|--------|
| `js/ui.js` | `html` escaping template, `act()` / `submitAct()` declarative actions, `openDialog` / `confirmDialog` (native `<dialog>`), `initTabs` (URL-hash state, arrow keys), `guarded` loaders with Retry, `withBusy`, `downloadAuthed`, `copyable`, formatters |
| `css/portal.css` | Portal header, tabs, pills, KPI tiles, stepper, dialogs, tables, states, mobile rules, reduced-motion |
| `css/public.css` | Public dashboard additions (pipeline, project mix, NDVI zones, trade form) |
| Irreversible actions | Retire, issue, sign and reject use confirmation dialogs; buttons lock while requests run |
| Accessibility | Labelled inputs, focus rings, `aria-live` toasts, keyboard tabs, Esc-closable dialogs |
| Tested | Chrome (Playwright) at 1366 px and 390 px: all portal tabs and public pages load with no JS errors, CSP violations or horizontal overflow |

### 18. Footprint calculator AI

| Component | Details |
|-----------|--------|
| Endpoint | `POST /api/calculator/recommend` (public) → `services/recommendations.py` |
| With `ANTHROPIC_API_KEY` | Claude (`claude-opus-5-5`, override via `CLAUDE_MODEL`) through the `anthropic` SDK, structured JSON output, server-side refusal fallback; limited to 10 calls / hour / IP |
| Without a key / on failure / over the limit | Deterministic rule-based plan from active projects |
| Trust boundary | Model only picks projects (exact names from the live list) and writes text; CCT quantities and costs are computed server-side |
| Replaced | A browser-side call to the Anthropic API that had no key and always failed |

### 19. Docker & CI

| Component | Details |
|-----------|--------|
| `Dockerfile` | Python 3.11 slim, non-root user, backend + frontend, healthcheck on `/health/live` |
| `blockchain/Dockerfile` | Node 20, `npm ci`, compiled contracts; runs `hardhat node` |
| `docker-compose.yml` | `chain` (healthchecked) → `deploy` (`HARDHAT_RPC_URL`, `CONTRACTS_OUTPUT_DIR`) → `app`; volumes for contracts, uploads, DB. `CHAIN_PUBLIC_RPC_URL` (default `http://127.0.0.1:8545`) is the RPC MetaMask in the host browser uses |
| CI (`.github/workflows/ci.yml`) | pytest, Hardhat tests, frontend JS syntax check, `docker compose build` |

---

## What Is Real vs Static (Demo)

### Real (live API or server-computed)

- Weather → Open-Meteo
- Regional NDVI → NASA MODIS MOD13Q1 (real values after an admin refresh; last refresh used the 2026-08-13 composite)
- Sentinel-2 NDVI/EVI → real L2A COG bands
- GEDI AGBD → when footprints exist in parcel (often sparse in urban Mumbai)
- AGBD-Lite RF → trained GEDI-calibrated Sentinel NDVI/EVI model (screening)
- Land area / centroid → geodesic from drawn polygon
- Auth, KYC, listings, inquiries, contracts, issuances, retirements → database
- Public dashboard stats, activity feed, issuance pipeline, project mix, trades → aggregated from the database
- Token supply and chain events → local Hardhat chain
- Wallet ownership → recovered from a MetaMask signature; wallet CCT balances read from the chain

### Static / indicative (clearly labelled in the UI)

- CCT price ₹1,240 → fixed indicative reference price (no live market feed)
- Project `claimed_co2` → `area × 3.2` heuristic in seed
- PACT evaluation on some projects → demo scores
- Seeded demo trades and credits in the legacy tables
- Calculator offset plan → Claude when `ANTHROPIC_API_KEY` is set, otherwise rule-based; the UI says which

Removed (previously invented): hero stats, random-number charts, rotating activity feeds,
satellite pass/scan counts, order book, liquidity pools, "24h volume" and price-change figures,
and hard-coded "cached" fallbacks shown when the backend was offline.

---

## What Is Yet to Be Added (Not Implemented)

### High priority (product gaps)

> **Completed (moved to Implemented):** Digital lease signing, company ↔ landowner messaging, production auth, production database, verified carbon credit issuance workflow, AGBD-Lite Random Forest, credit retirement, portal redesign, secure sessions / CSRF / CSP, Docker, CI, MetaMask wallet linking + self-custody retirement.

- Full user-held custody (CCT is delivered to a company wallet only at retirement; trades and leases do not transfer tokens)
- Email notifications

### MRV & methodology (carbon science)

| Item | Status |
|------|--------|
| Historical carbon stock change (biomass time series) | NDVI trend only (~12 mo) |
| Formal baseline scenario modelling | Heuristic BAU rates in `baseline.py` |
| Additionality proof (documented) | Screening score only |
| Leakage quantification | Fixed 10% deduction |
| Buffer pool | Fixed 15% deduction |
| Methodology selection workflow | Registry + methodology collected at issuance submit; not yet mapped to MRV requirements |
| Field plot validation | Not built |

### Frontend / UX gaps

| Item | Status |
|------|--------|
| Wire all trading UI to backend | Done — trades, volume and recent-trades table are live; no simulated order book |
| Real blockchain integration | Done for mint, trade, lease milestones and retirement (local Hardhat) |
| Browser wallet | Done — MetaMask link, header wallet chip, add CCT token, self-custody retirement |
| Mobile-responsive portal polish | Done — tabbed portals, tested at 390 px and 1366 px |
| Email alerts (KYC approved, inquiry received) | Not built |
| Admin dashboard analytics | KPI overview of work queues + totals; no time-series charts yet |
| Light theme | Not built (dark only) |

### Backend / DevOps gaps

| Item | Status |
|------|--------|
| Automated tests | pytest suite (59 tests): auth roles + hardening, cookie sessions / CSRF / CSP, land registration, issuance, lease rollback, retirement (custodial + self-custody), wallet linking, calculator; 12 Hardhat contract tests |
| CI/CD pipeline | GitHub Actions: pytest, Hardhat tests, JS syntax check, Docker build. No deploy stage |
| Docker / deployment config | Done — `Dockerfile`, `blockchain/Dockerfile`, `docker-compose.yml`, verified end to end |
| Rate limiting | Failed-login and calculator-AI limits (in-memory, per process). No general API rate limit; needs Redis for multiple workers |
| Schema migrations | Hand-written `migrate.py`; Alembic recommended before a PostgreSQL production deploy |
| File storage (S3) for documents | Local filesystem / Docker volume only |
| Monitoring / structured logging | Not built |
| GEDI HDF5 direct parse | CMR/vector fallback only; often 0 footprints |

### Removed / intentionally blocked

| Item | Reason |
|------|--------|
| `POST /api/estimate/point` | Returns 410 — prevents manual lat/lon bypass of map draw |
| Manual land area entry for analysis | Server computes from polygon only |
| Browser-side Anthropic API call | Moved server-side (`/api/calculator/recommend`) |
| Tokens in `localStorage` | Replaced by httpOnly cookies; old keys are deleted on page load |

---

## End-to-End Workflow (Current)

```
Landowner                    Admin                      Company
    │                          │                           │
    ├─ Draw boundary + doc ──►│ Verify land offline       │
    ├─ Analyze carbon ─────────┤                           │
    ├─ Submit KYC ────────────►│ Verify KYC offline        │
    ├─ Publish listing ────────┤                           │
    │                          │                           ├─ Browse listings
    │◄──── Lease inquiry ──────┼───────────────────────────┤
    ├─ Accept / decline ───────┤                           │
    ├─ Sign contract ──────────┼──────────── Sign + pay ───┤  (milestones on-chain)
    ├─ Submit for issuance ────►│ Assign VVB → verify → issue│
    │                          │  (mints CCT to issuer)    │
    │                          │                           ├─ Retire credits
    │                          │                           │  (platform burns CCT, or
    │                          │                           │   CCT sent to MetaMask and
    │                          │                           │   company signs the burn;
    │                          │                           │   issues certificate)
    │                          └─ Retirement log            │
```

**Blockers for retirement:** company holds a PAID lease contract on a listing
whose issuance is `ISSUED`, and the requested amount fits the remaining pool.
Self-custody also needs a MetaMask-verified wallet. Paid leases whose credits are
not issued yet are listed to the company as "waiting for credits".

**Blockers for issuance:** listing's land is admin-`VERIFIED`  
**Blockers for listing:** land `VERIFIED` + KYC `VERIFIED`  
**Blockers for company view:** owner KYC `VERIFIED` + listing `active`

---

## Key File Map

```
CarbonCredits/
├── PROJECT_CONTEXT.md          ← this file
├── README.md                   ← run instructions + security model
├── Dockerfile                  ← app image (backend + frontend)
├── docker-compose.yml          ← chain → deploy → app
├── .github/workflows/ci.yml    ← tests, contract tests, JS check, Docker build
├── backend/
│   ├── main.py                 ← app entry, middleware (security headers, CSRF, CORS), legacy + dashboard APIs, static site
│   ├── database.py             ← SQLAlchemy engine
│   ├── migrate.py              ← schema migrations
│   ├── seed_users.py           ← demo accounts
│   ├── docker-entrypoint.sh    ← migrate → optional seed → uvicorn
│   ├── models/                 ← DB models (incl. credit_issuance, credit_retirement)
│   ├── routes/                 ← API routers (auth, landowner, company, admin, registry, parcels)
│   ├── services/
│   │   ├── auth.py             ← JWT, cookies, role guards
│   │   ├── rate_limit.py       ← login + AI limiters
│   │   ├── recommendations.py  ← calculator plan (Claude / rule-based)
│   │   ├── blockchain.py       ← Web3 mint / trade / lease / retire, wallet config, CCT transfer, retire-tx verification
│   │   └── …                   ← satellite, biomass, issuance, retirement, contracts
│   ├── tests/                  ← pytest (incl. test_web_security.py, test_auth_hardening.py, test_retirement.py, test_wallet_auth.py)
│   └── scripts/                ← validate_gedi, train_agbd_lite, backup_db
├── blockchain/
│   ├── Dockerfile
│   ├── contracts/               ← CarbonCreditToken.sol (mint/retire/retireFor, 0 decimals), CarbonRegistry.sol
│   ├── scripts/deploy.js        ← deploys + exports ABI/addresses (CONTRACTS_OUTPUT_DIR overridable)
│   └── test/                    ← Hardhat contract tests
├── demo/
│   ├── sample_7_12_extract_gat112_yeoor.pdf  ← sample land document for the landowner upload demo
│   └── screenshots/             ← every public page and portal tab (taken 2026-10-12, before the MetaMask UI)
└── frontend/
    ├── index.html              ← public dashboard
    ├── login.html              ← sign in / create account
    ├── landowner.html, company.html, admin.html
    ├── css/
    │   ├── styles.css          ← base theme
    │   ├── auth.css            ← portal base styles
    │   ├── portal.css          ← portal UI kit
    │   ├── public.css          ← public dashboard additions
    │   ├── calculator.css, map.css
    └── js/
        ├── config.js           ← API base URL
        ├── auth.js             ← cookie session, apiFetch, toast, session role check
        ├── wallet.js           ← MetaMask link, wallet chip, wallet transactions
        ├── ui.js               ← escaping template, actions, dialogs, tabs
        ├── login.js            ← sign-in / registration page
        ├── app.js              ← public dashboard
        ├── landowner.js, company.js, admin.js
```

---

## Suggested Next Steps (for final-year delivery)

1. **Commit the MetaMask / self-custody work**, push `feature/production-hardening`, open the PR to `main` and merge once CI passes.
2. **Document the methodology choice** (e.g. AR-ACM0003) and map pipeline outputs to MRV requirements.
3. **Add email notifications** when admin verifies KYC / land or a landowner accepts an inquiry.
4. **Deploy to PostgreSQL** behind HTTPS: set `CARBONCHAIN_ENV=production`, `CARBONCHAIN_SECRET`, `DATABASE_URL`, `ALLOWED_ORIGINS`; adopt Alembic; schedule `scripts/backup_db.py`.
5. **Persist the chain** (Hardhat `--fork` / a testnet) so stored tx hashes stay resolvable across restarts, and so MetaMask nonces do not need resetting.
6. **Extend self-custody** to trades and lease payments, so CCT moves between user wallets instead of staying with the issuer.

---

## GitHub Notes

- Work is on branch `feature/production-hardening`; open the PR to `main` at https://github.com/FinalYearProject-CarbonCredits/CarbonCredits/pull/new/feature/production-hardening
- `backend/services/contracts/addresses.json` holds the addresses a fresh `npx hardhat node` + deploy produces (`0x5FbDB…` token, `0xe7f17…` registry), so a clean local run needs no edit to it
- **Not committed** (`.gitignore`): `*.db`, `__pycache__/`, `backend/data/`, `.env`
- After clone: `docker compose up --build`, or `pip install -r backend/requirements.txt`, start the Hardhat node + deploy, then `python backend/main.py` (seeds the DB on first run)
