# CarbonChain — Project Context

> **Purpose:** Mumbai / Thane carbon credit marketplace demo with real satellite data where available, role-based portals, and a landowner → verification → listing → company workflow.

**Repo:** https://github.com/FinalYearProject-CarbonCredits/CarbonCredits  
**Last major update:** Full carbon credit retirement workflow — on-chain burn with beneficiary attribution, retirement certificates, and public verification

## Current status snapshot

✅ Implemented
- Real local Hardhat chain with `CarbonCreditToken` and `CarbonRegistry`
- Web3-backed mint, trade, and lease milestone recording through `backend/services/blockchain.py`
- SQLite + chain tx metadata (`tx_hash`, `block_number`) for chain-backed row creation
- Landowner document upload, admin verification, KYC flow, lease inquiry, and contract signing/payment
- Blockchain status, token supply, and recent-event APIs for the frontend
- Full credit retirement workflow: entitlement, on-chain burn, certificate, public lookup
- UI fixes for persistent carbon analysis results and boundary area display

🔜 Planned / future work
- Stronger wallet ownership flow beyond demo issuer fallback (companies can record a
  wallet address, but credits remain in issuer custody — no user-held keys)
- Monitoring / alerting and a proper migration tool (Alembic) for PostgreSQL deployments
- Redis-backed rate limits for multi-worker deployments

---

## How to Run

| Option | Command | URL |
|--------|---------|-----|
| **Docker (everything)** | `docker compose up --build` | http://localhost:8000 |
| **Local** | `cd backend && python main.py` (Hardhat node + deploy per `start.md`) | http://127.0.0.1:8000 |

The backend serves the frontend itself (same origin), which the cookie sessions, CSRF
check and CSP rely on. `PORT=8001 python main.py` / `APP_PORT=8010 docker compose up`
if port 8000 is taken. A separate static server on 5500/8080 still works in dev.

**Demo logins:**

| Role | Email | Password | Portal |
|------|-------|----------|--------|
| Admin | admin@carbonchain.in | admin123 | `/admin.html` |
| Landowner | landowner@example.com | user123 | `/landowner.html` |
| Company | company@example.com | company123 | `/company.html` |

---

## What Is Added (Implemented)

### 1. Public demo (`frontend/index.html`)

- Dashboard with project map (Mumbai / Thane forests from OSM seed)
- Live weather ticker (Open-Meteo)
- MODIS NDVI refresh endpoint
- Forest Map tab with parcel draw + biomass analysis (`POST /api/parcels`)
- Calculator and trading tabs (**partially simulated UI**)
- Blockchain tab reads local Hardhat events; trade execute records SQLite + registry events

### 2. Authentication & roles

| File / area | What |
|-------------|------|
| `backend/routes/auth.py` | Register, login, JWT token, `/me`, refresh, logout |
| `backend/services/auth.py` | bcrypt passwords, JWT, env-based secret, refresh tokens, role guards |
| `backend/models/user.py` | Users: admin, landowner, company |
| `backend/models/refresh_token.py` | Refresh token storage (hashed, revocable) |
| `frontend/login.html` | Portal login |
| `frontend/js/auth.js`, `config.js` | Session, API base URL, role routing, auto-refresh on 401 |

### 3. Landowner portal

| Feature | Backend | Frontend |
|---------|---------|----------|
| Draw boundary + upload deed | `POST /api/landowner/land/register` | `landowner.html` + map draw |
| Server-computed area/centroid | `services/geometry.py` | No manual lat/lon entry |
| My parcels | `GET /api/landowner/land` | Parcel list + analyze button |
| Carbon analysis | `POST /api/landowner/land/{id}/analyze` | NDVI, AGBD-Lite RF, credit potential |
| KYC submit | `POST /api/landowner/kyc/submit` | KYC form |
| Publish listing | `POST /api/landowner/listings` | Requires verified land + KYC |
| Submit for issuance | `POST /api/landowner/listings/{id}/verification/submit` | Verra / Gold Standard workflow |
| Issuance status | `GET /api/landowner/verification` | Timeline + certificate download |
| Lease inquiry inbox | `GET/PATCH /api/landowner/inquiries` | Accept / decline companies |
| Threaded messaging | `GET/POST /api/landowner/inquiries/{id}/messages` | Chat UI with auto-refresh polling |
| Lease contracts | `GET /api/landowner/contracts`, `POST .../sign` | Sign + download PDF |

### 4. Company portal

| Feature | Backend | Frontend |
|---------|---------|----------|
| Browse verified landowners | `GET /api/company/available-landowners` | Cards + map + issuance badge |
| Listing detail | `GET /api/company/listings/{id}` | Includes issuance summary |
| Express lease interest | `POST /api/company/inquiries` | Inquiry button + history |
| Registry serial lookup | `GET /api/registry/credits/{serial}` | Public issued-credit lookup |
| Threaded messaging | `GET/POST /api/company/inquiries/{id}/messages` | Chat UI with auto-refresh polling |
| Lease contracts | `GET /api/company/contracts`, `POST .../sign`, `POST .../pay` | Sign + pay + download PDF |
| Retirable credits | `GET /api/company/retirable` | Remaining tCO₂e per leased listing |
| Retire credits | `POST /api/company/retirements` | Burns CCT on-chain, issues certificate |
| Retirement history | `GET /api/company/retirements`, `GET .../certificate` | Certificate cards + PDF download |
| Beneficiary wallet | `GET/PATCH /api/company/wallet` | Names the company in the on-chain event |

### 5. Admin portal

| Feature | Backend | Frontend |
|---------|---------|----------|
| Pending land verification | `GET/PATCH /api/admin/land/*` | Document download + verify/reject |
| Pending KYC | `GET/PATCH /api/admin/kyc/*` | Verify / reject |
| Credit issuance queue | `GET/PATCH /api/admin/verification/*` | Assign VVB → verify → issue serial |
| All users | `GET /api/admin/users` | User list |
| Lease inquiries monitor | `GET /api/admin/inquiries` | Inquiry queue |
| Credit retirement log | `GET /api/admin/retirements` | Read-only platform-wide retirement log |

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

**Public parcel API** (Forest Map tab): `backend/routes/parcels.py`  
**Deprecated:** `POST /api/estimate/point` → 410 Gone (free lat/lon entry removed)

### 7. Database models

| Model | Table | Purpose |
|-------|-------|---------|
| `User` | users | Auth + roles |
| `KYCRecord` | kyc_records | Offline KYC workflow |
| `LandParcel` | land_parcels | Drawn boundary + document metadata |
| `CarbonAssessment` | carbon_assessments | Analysis results per parcel |
| `LandListing` | land_listings | Published land for companies |
| `LeaseInquiry` | lease_inquiries | Company ↔ landowner interest |
| `LeaseContract` | lease_contracts | Contract PDF, e-sign, payment tracking |
| `InquiryMessage` | inquiry_messages | Threaded chat messages |
| `RefreshToken` | refresh_tokens | JWT refresh token rotation |
| `CreditIssuance` | credit_issuances | Verra/GS verification & issuance trail (+ mint `tx_hash`, `minted_cct`) |
| `CreditRetirement` | credit_retirements | Permanent offset claims, burn tx + certificate |
| Legacy | projects, credits, trades, ndvi_records | Public demo dashboard |

**Storage:** SQLite (default) or PostgreSQL via `DATABASE_URL` env var  
**Database file:** `backend/carbonchain_mumbai.db` (gitignored, SQLite only)  
**Documents:** `backend/data/documents/` (gitignored)  
**Contracts:** `backend/data/contracts/` (gitignored)  
**NDVI rasters:** `backend/data/rasters/` (gitignored)  
**Backups:** `backend/data/backups/` (gitignored, PostgreSQL only)
**Issuance certificates:** `backend/data/certificates/` (gitignored)

### 8. Seed & migration

- `seed_users.py` — demo admin, landowner, company + sample KYC/listings
- `migrate.py` — lightweight SQLite/PG column migrations
- `scripts/validate_gedi.py` — GEDI coverage sanity check
- `scripts/train_agbd_lite.py` — retrain AGBD-Lite RF → `services/agbd_lite_model.json`
- `scripts/backup_db.py` — PostgreSQL backup with pg_dump + retention

### 9. Data honesty labels

All portal carbon figures start labelled **PRELIMINARY**. After admin records third-party verification and issuance, the listing is marked verified (`preliminary_only=false`) and shows a registry / tracking serial. Disclaimers are returned in API responses.

### 10. Digital lease signing

| Component | Details |
|-----------|--------|
| Contract creation | Auto-generated `DRAFT` when landowner accepts inquiry (`services/contract_service.py`) |
| PDF generation | Full contract PDF via `reportlab` (parties, land, terms, signatures, payment status) |
| E-sign | Both parties type full name to digitally sign (`POST .../contracts/{id}/sign`) |
| Status flow | `DRAFT` → `PARTIALLY_SIGNED` → `SIGNED` → `COMPLETED` |
| Payment recording | Company records UPI/NEFT/cheque ref (`POST .../contracts/{id}/pay`) |
| PDF download | Updated after each sign/pay action (`GET .../contracts/{id}/pdf`) |
| UI | Contract cards in both portals with sign button, payment button, PDF download link |

### 11. Company ↔ landowner messaging

| Component | Details |
|-----------|--------|
| Model | `InquiryMessage` — linked to inquiry, tracks sender role |
| API | `GET/POST /api/{landowner,company}/inquiries/{id}/messages` |
| Chat UI | Threaded chat panel (toggle on inquiry card), auto-refresh every 10 seconds |
| Access control | Both parties can message on `SUBMITTED` or `ACCEPTED` inquiries |

### 12. Production auth

| Component | Details |
|-----------|--------|
| Secret | `CARBONCHAIN_SECRET` from env; crashes on startup if weak/missing in production |
| Refresh tokens | SHA-256 hashed, stored in DB, 7-day expiry, automatic rotation on use |
| Frontend auto-refresh | `apiFetch()` intercepts 401, transparently refreshes token, retries request |
| Logout | Revokes refresh token server-side; `revoke_all_user_tokens()` available |
| HTTPS redirect | Middleware activates when `CARBONCHAIN_ENV=production` (checks `X-Forwarded-Proto`) |
| CORS | `ALLOWED_ORIGINS` env var for production origin whitelist |

### 13. Production database

| Component | Details |
|-----------|--------|
| Dual support | `database.py` reads `DATABASE_URL` — defaults to SQLite, supports PostgreSQL |
| Pool settings | PostgreSQL: `pool_size=10`, `max_overflow=20`, `pool_recycle=1800`, `pool_pre_ping=True` |
| Migrations | `migrate.py` handles PG-specific types (`TIMESTAMP` vs `DATETIME`) |
| Backup | `scripts/backup_db.py` — `pg_dump` with timestamped files and configurable retention |
| Dependencies | `psycopg2-binary` in `requirements.txt` |
| Unified engine | All models (including legacy demo) now share the canonical `database.py` engine |

### 14. Verified carbon credit issuance (Verra / Gold Standard style)

| Component | Details |
|-----------|--------|
| Workflow | `SUBMITTED` → `UNDER_VERIFICATION` (assign VVB) → `VERIFIED` → `ISSUED` (or `REJECTED`) |
| Registries | Verra VCS, Gold Standard — methodology codes validated per registry |
| Third-party VVB | Admin must name the Validation & Verification Body before verification starts |
| Serial | Paste real VCS/GS ID, or auto-generate `CC-TRACK-{VCS\|GS}-IN-MH-{id}-{year}` |
| Listing update | On `ISSUED`, `preliminary_only=false` and credit figures become verified amounts |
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
| On-chain burn | `CarbonCreditToken.retireFor(beneficiary, amount)` (`onlyOwner`) burns from issuer custody but emits `CreditRetired(beneficiary, amount)`, mirroring how `recordTrade` / `recordLeaseMilestone` pass the real actor in |
| Custody model | Credits stay custodial at the issuer address. A company records a wallet via `PATCH /api/company/wallet` purely to be **named** in the event — it never holds or signs anything. With no wallet set, attribution falls back to the issuer |
| Unit convention | 1 CCT base unit = 1 tCO₂e, matching the existing mint path (no 1e18 scaling) |
| Failure handling | DB row is written first, then the chain call; `db.rollback()` + 502 on `ChainUnavailableError`, so a burn never happens without a record |
| Certificate | `retirement_certificate_{id}.pdf` via reportlab → `backend/data/certificates/` |
| Public verification | `GET /api/registry/retirements/{certificate_id}` (unauthenticated); `GET /api/registry/credits/{serial}` now also reports `retired_tco2e` / `remaining_tco2e` |
| Honesty | A CarbonChain tracking record, not a Verra/Gold Standard registry retirement. `certificate_id` is a CarbonChain identifier; real retirement still happens in the registry's own system |
| Status flow | `PENDING` → `RETIRED` (or `FAILED`) |

### 17. Portal UI/UX & frontend hardening

| Component | Details |
|-----------|--------|
| Shared UI kit | `frontend/js/ui.js` + `frontend/css/portal.css`: tabs (URL-hash state), status pills, modal dialogs, loading/empty/error states with Retry, copy-to-clipboard |
| XSS protection | All server data rendered through the `html` tagged template, which escapes every interpolated value |
| Downloads | Contract PDFs and certificates fetched with the bearer token (`downloadAuthed`). Plain links used to return 401 |
| Irreversible actions | Retire, issue, sign and reject use confirmation dialogs; buttons lock while requests run so double-clicks can't double-submit |
| Portals | Tabbed layout. Landowner onboarding stepper, admin KPI overview, company marketplace search/filter/sort + map focus |
| Login | Sign-in and self-service registration (landowner/company), password visibility toggle, one-click demo accounts |
| Backend | Registration requires 8+ char passwords (organisation required for companies); security headers middleware; login throttle (5 failures / 15 min → 429) |
| Sessions | httpOnly `SameSite=Strict` cookies (`cc_access`, `cc_refresh` scoped to `/api/auth`); Bearer tokens still accepted for API clients |
| CSRF | `CSRFMiddleware`: cookie-authenticated writes need `X-Requested-With: CarbonChain` |
| CSP | Sent on every page the backend serves; no inline scripts or handlers remain (`data-action` dispatch in `ui.js`) |
| Endpoint auth | `/api/credits/mint`, project create/update/delete and `/api/ndvi/refresh` need admin; `/api/trades` POST needs company or admin (all were previously open) |
| NDVI | Unmeasured zones are `NULL` (was a 0.0 placeholder shown as bare ground); refresh populates real MODIS values |
| Calculator | `POST /api/calculator/recommend` (`services/recommendations.py`) replaced a browser-side Anthropic call; Claude via the SDK with structured outputs, 10 calls/IP/hour, rule-based fallback |

---

## What Is Real vs Static (Demo)

### Real (live API or server-computed)

- Weather → Open-Meteo
- Regional NDVI refresh → NASA MODIS
- Sentinel-2 NDVI/EVI → real L2A COG bands
- GEDI AGBD → when footprints exist in parcel (often sparse in urban Mumbai)
- AGBD-Lite RF → trained GEDI-calibrated Sentinel NDVI/EVI model (screening)
- Land area / centroid → geodesic from drawn polygon
- Auth, KYC, listings, inquiries → SQLite
- Dashboard project counts → aggregated from DB

### Static / indicative (clearly labelled in the UI)

- CCT price ₹1,240 → fixed indicative reference price (no live market feed); labelled everywhere it appears
- Project `claimed_co2` → `area × 3.2` heuristic in seed
- PACT evaluation on some projects → demo scores
- Calculator offset plan → Claude when `ANTHROPIC_API_KEY` is set, otherwise rule-based; the UI says which

Removed (previously invented): hero stats, random-number charts, rotating activity feed,
satellite pass/scan counts, order book, liquidity pools, "24h volume" and price-change figures.
The public dashboard now reads everything from `GET /api/dashboard`.

---

## What Is Yet to Be Added (Not Implemented)

### High priority (product gaps)

> **Completed (moved to Implemented):** Digital lease signing, company ↔ landowner messaging, production auth, production database, verified carbon credit issuance workflow, AGBD-Lite Random Forest (GEDI + Sentinel features).

*(No remaining high-priority product gaps in this list.)*

### MRV & methodology (carbon science)

| Item | Status |
|------|--------|
| Historical carbon stock change (biomass time series) | NDVI trend only (~12 mo) |
| Formal baseline scenario modelling | Heuristic BAU rates in `baseline.py` |
| Additionality proof (documented) | Screening score only |
| Leakage quantification | Fixed 10% deduction |
| Buffer pool | Fixed 15% deduction |
| Methodology selection workflow | Mentioned in API `next_steps` only |
| Field plot validation | Not built |

### Frontend / UX gaps

| Item | Status |
|------|--------|
| Wire all trading UI to backend | Done — trades, volume and recent-trades table are live; no simulated order book |
| Real blockchain integration | Local Hardhat/Web3 integration complete for mint, trade, and lease milestones |
| Mobile-responsive portal polish | Done — tabbed portals, tested at 390px and 1366px |
| Email alerts (KYC approved, inquiry received) | Not built |
| Admin dashboard analytics | KPI overview of work queues + totals; no time-series charts yet |

### Backend / DevOps gaps

| Item | Status |
|------|--------|
| Automated tests | pytest suite (41 tests): auth roles + hardening, cookie sessions/CSRF/CSP, land registration, issuance, lease rollback, retirement, calculator |
| CI/CD pipeline | GitHub Actions (`.github/workflows/ci.yml`): pytest, Hardhat tests, frontend JS syntax check. No deploy stage |
| Docker / deployment config | `Dockerfile`, `blockchain/Dockerfile`, `docker-compose.yml` (chain → deploy → app), verified end to end |
| Rate limiting & API keys | Failed-login throttle per IP + email (`services/rate_limit.py`, in-memory). No general API rate limit |
| File storage (S3) for documents | Local filesystem only |
| GEDI HDF5 direct parse | CMR/vector fallback only; often 0 footprints |

### Removed / intentionally blocked

| Item | Reason |
|------|--------|
| `POST /api/estimate/point` | Returns 410 — prevents manual lat/lon bypass of map draw |
| Manual land area entry for analysis | Server computes from polygon only |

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
    ├─ Submit for issuance ────►│ Assign VVB → verify → issue│
    │                          │  (mints CCT to issuer)    │
    │                          ├─ Monitor inquiries         │
    │                          │                           ├─ Retire credits
    │                          │                           │  (burns CCT on-chain,
    │                          │                           │   issues certificate)
    │                          └─ Retirement log            │
```

**Blockers for retirement:** company holds a PAID lease contract on a listing
whose issuance is `ISSUED`, and the requested amount fits the remaining pool.

**Blockers for listing:** land `VERIFIED` + KYC `VERIFIED`  
**Blockers for company view:** owner KYC `VERIFIED` + listing `active`

---

## Key File Map

```
CarbonCredits/
├── PROJECT_CONTEXT.md          ← this file
├── README.md                   ← run instructions
├── backend/
│   ├── main.py                 ← legacy APIs + app entry
│   ├── database.py             ← SQLAlchemy engine
│   ├── migrate.py              ← schema migrations
│   ├── seed_users.py           ← demo accounts
│   ├── models/                 ← DB models (incl. credit_issuance, credit_retirement)
│   ├── routes/                 ← API routers (incl. registry.py)
│   ├── services/               ← business + satellite logic + agbd_lite_model.json
│   ├── tests/                  ← pytest suite (incl. test_retirement.py)
│   └── scripts/
│       ├── validate_gedi.py
│       ├── train_agbd_lite.py
│       └── backup_db.py
├── blockchain/
│   ├── contracts/               ← CarbonCreditToken.sol (mint/retire/retireFor), CarbonRegistry.sol
│   ├── scripts/deploy.js        ← deploys + exports ABI/addresses into backend/services/contracts/
│   └── test/                    ← hardhat contract tests
└── frontend/
    ├── index.html              ← public demo
    ├── login.html              ← portal entry
    ├── landowner.html
    ├── company.html
    ├── admin.html
    └── js/
        ├── config.js           ← API URL (window.API)
        ├── auth.js             ← JWT session helpers
        ├── app.js              ← public demo logic
        ├── landowner.js
        ├── company.js
        └── admin.js
```

---

## Suggested Next Steps (for final-year delivery)

1. **Document methodology choice** (e.g. AR-ACM0003) and map pipeline outputs to MRV requirements — issuance UI now collects registry + methodology.
2. **Add email notification stub** when admin verifies KYC or landowner accepts inquiry.
3. **Add pytest** for auth, land registration geometry, credit_potential math, and issuance status transitions.
4. **Clean public demo UI** — label simulated tabs clearly or wire trading to full backend.
5. **Deploy to PostgreSQL** — set `DATABASE_URL` in `.env`, run `scripts/backup_db.py` on cron.

---

## GitHub Notes

- Pushed to `main` on https://github.com/FinalYearProject-CarbonCredits/CarbonCredits
- **Not committed** (`.gitignore`): `*.db`, `__pycache__/`, `backend/data/`, `.env`
- After clone: `pip install -r backend/requirements.txt`, run both servers, DB seeds on first `python main.py`
