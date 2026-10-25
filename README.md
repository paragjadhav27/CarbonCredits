# CarbonChain

CarbonChain is a Mumbai/Thane carbon-credit marketplace demonstration with
landowner, company, and admin portals. It combines server-computed land and
carbon analysis with a local Hardhat blockchain audit layer.

## Requirements
- Python 3.11+ (or a compatible Python version)
- Node.js and npm
- PowerShell on Windows (commands in [start.md](start.md))

## Install dependencies
From the project root:

```bash
pip install -r backend/requirements.txt
```

For local tests:

```bash
pip install -r backend/requirements-dev.txt
```

## Quick start (Docker, one command)

```bash
docker compose up --build
```

Then open http://localhost:8000. This starts a local Hardhat chain, deploys the
contracts, seeds demo data and serves the whole site from the backend. Use
`APP_PORT=8010 docker compose up --build` if port 8000 is taken. The Hardhat
chain keeps its state in memory, so it resets when the `chain` container restarts.

## Quick start (local)

For the complete local startup sequence, including Hardhat deployment, use
[start.md](start.md). For a role-by-role demonstration, use
[explanation.md](explanation.md).

Start the backend from the repository root:

```bash
python backend/main.py            # or: PORT=8001 python backend/main.py
```

The backend serves both the API and the frontend from one origin:

- App: http://127.0.0.1:8000/
- Sign in: http://127.0.0.1:8000/login.html
- API docs: http://127.0.0.1:8000/docs

Serving the pages from the backend is what makes the session cookies, CSRF check
and Content-Security-Policy work without extra configuration. A separate static
server (`python -m http.server 5500` in `frontend/`) still works in development:
the pages then call the API on port 8000.

Do not open the HTML files with `file://`.

## Security model

| Area | How it works |
|------|--------------|
| Sessions | Access and refresh tokens live in `httpOnly`, `SameSite=Strict` cookies (`Secure` in production). Page scripts never see them. API clients can still use `Authorization: Bearer` |
| CSRF | Cookie-authenticated writes must send `X-Requested-With: CarbonChain`; cross-site requests can't add it without a CORS preflight, which only trusted origins pass |
| XSS | All server data is rendered through an escaping template; a strict CSP (`script-src 'self'` + cdnjs) blocks inline scripts and handlers |
| Sign-in | 5 failed attempts per IP + email in 15 minutes returns 429. Passwords need 8+ characters |
| Roles | Minting, project changes and NDVI refresh require admin; recording trades requires company or admin |
| Wallets | A wallet counts as linked only after it signs a single-use nonce (10-minute expiry); one wallet per account. Wallet burns are accepted only after the backend verifies the transaction receipt |
| Calculator AI | Claude is called server-side only when `ANTHROPIC_API_KEY` is set, capped at 10 calls per IP per hour; otherwise a rule-based plan is returned |

For production set `CARBONCHAIN_ENV=production`, a strong `CARBONCHAIN_SECRET`,
`ALLOWED_ORIGINS`, and serve behind HTTPS (see `backend/.env.example`).

## Health checks

```text
GET /health/live
GET /health/ready
GET /api/blockchain/status
```

`/health/live` checks only that FastAPI is running. `/health/ready` checks both
the database and the configured Hardhat RPC and returns HTTP 503 if a required
dependency is unavailable.

## Portal Login (Landowner / Company / Admin)

Open http://127.0.0.1:8000/login.html after starting the backend. The sign-in
page also has one-click demo account buttons.

| Role | Email | Password | Portal |
|------|-------|----------|--------|
| Admin | admin@carbonchain.in | admin123 | `/admin.html` |
| Landowner | landowner@example.com | user123 | `/landowner.html` |
| Company | company@example.com | company123 | `/company.html` |

### Landowner flow
1. Login → draw exact land boundary on map + upload land document (7/12, deed, etc.)
2. Admin verifies land offline → run carbon analysis (Sentinel-2 + GEDI or AGBD-Lite fallback)
3. Submit KYC (offline verification by admin)
4. After KYC + land verified → publish listing with lease duration
5. Respond to company lease inquiries (accept/decline)
6. Submit listing for Verra / Gold Standard-style verification → admin assigns a VVB → issue serial

### Company flow
1. Login → browse KYC-verified landowners with verified land
2. View lease duration, area, net creditable carbon potential (PRELIMINARY vs ISSUED)
3. Submit lease inquiry → track landowner response
4. Sign the lease contract and record payment
5. Retire issued credits (custodial, or from a linked MetaMask wallet) → download
   the retirement certificate. Paid leases whose credits are not issued yet are
   listed under "Paid leases waiting for credits"
6. Look up issued credits by registry / tracking serial

### Lease blockchain audit

When a company and landowner progress a lease, CarbonRegistry records the
following local Hardhat milestones:

```text
DRAFT → LANDOWNER_SIGNED → COMPANY_SIGNED → PAID
```

The timeline can be read with:

```text
GET /api/blockchain/leases/{contract_id}/events
```

The landowner, company, and admin contract cards expose this audit timeline
alongside the SQLite contract status.

### Admin flow
1. Login → review pending land documents and KYC submissions
2. Verify/reject after offline document check
3. Monitor company ↔ landowner lease inquiries
4. Credit issuance queue: assign third-party VVB → record verified tCO₂e → issue serial
   (issuing mints the matching CCT into issuer custody)
5. Review the credit retirement log (certificate, beneficiary, burn transaction)

## Blockchain audit

The local contracts are:

- `CarbonCreditToken`: owner-only CCT minting and public retirement. It has
  0 decimals, so 1 CCT = 1 tCO2e in MetaMask too
- `CarbonRegistry`: project, trade, and lease audit records

Chain-backed application actions store `tx_hash` and `block_number` in SQLite.
Lease contracts record this lifecycle:

```text
DRAFT → LANDOWNER_SIGNED → COMPANY_SIGNED → PAID
```

Recent events:

```text
GET /api/blockchain/recent
GET /api/blockchain/leases/{contract_id}/events
```

Wallet addresses are validated and the zero address is rejected. Users without
a linked wallet use the issuer account as the actor.

## MetaMask

Any portal user can link a MetaMask wallet with **Connect MetaMask** in the
portal header. MetaMask asks them to sign a one-time message. This costs no gas,
and it proves they control the address. A typed-in address, the old
"Enter address manually" option, is never treated as verified.

A company with a linked wallet retires credits in **self-custody**:

1. The platform transfers the CCT being retired from issuer custody to the
   company's wallet, and the retirement is recorded as `PENDING`.
2. MetaMask asks the company to confirm `CarbonCreditToken.retire(amount)`,
   which burns the CCT from its own wallet.
3. The backend reads that transaction's receipt. It must be a successful call to
   the CCT contract with a `CreditRetired` event for this wallet and amount.
   Only then is the retirement marked `RETIRED` and a certificate issued.

If the company closes MetaMask before signing, the retirement stays `PENDING`
with a **Sign burn in MetaMask** button. Companies without a linked wallet keep
the custodial path: the platform burns the CCT with `retireFor`.

```text
GET    /api/blockchain/config                 chain id, RPC URL, CCT token address
GET    /api/auth/wallet/nonce                 message to sign
POST   /api/auth/wallet/verify                {address, signature}
DELETE /api/auth/wallet
GET    /api/auth/wallet/balance
POST   /api/company/retirements               {..., "self_custody": true}
POST   /api/company/retirements/{id}/confirm  {tx_hash}
```

### Local MetaMask setup

- On first connect the portal offers to add the network: **CarbonChain Hardhat**,
  RPC `http://127.0.0.1:8545`, chain ID `31337`. Set `CHAIN_PUBLIC_RPC_URL` if
  the browser reaches the chain at a different address.
- Outside production, the backend sends a wallet 0.05 test ETH when it has
  less than 0.005 ETH, so a new MetaMask account can pay gas for `retire()`.
- **Add CCT to MetaMask** on the company Credits tab shows the token balance.
- After restarting Hardhat, reset MetaMask's cached nonces: Settings →
  Advanced → **Clear activity tab data**. Otherwise its transactions fail with
  a nonce error.
- The Hardhat accounts and keys are public. Never send real funds to them, and
  never point a wallet holding real funds at this demo.

## Parcel / AGBD Biomass API

New endpoints for land-parcel biomass analysis (Mumbai/Thane region):

| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/api/parcels` | Register a parcel (GeoJSON polygon) |
| GET | `/api/parcels` | List all parcels |
| GET | `/api/parcels/{id}` | Get parcel + latest assessment |
| POST | `/api/parcels/{id}/analyze` | Run Sentinel-2 + GEDI biomass analysis |
| GET | `/api/parcels/{id}/biomass` | Latest AGBD stats |
| GET | `/api/parcels/{id}/carbon` | Carbon stock estimate (not credits) |
| GET | `/api/parcels/{id}/satellite` | Sentinel-2 scene metadata |
| GET | `/api/parcels/rasters/{filename}` | NDVI raster PNG from analysis |

### Example: register a parcel

```bash
curl -X POST http://localhost:8000/api/parcels \
  -H "Content-Type: application/json" \
  -d '{
    "name": "SGNP Test Block",
    "location_label": "Borivali, Mumbai",
    "geometry": {
      "type": "Polygon",
      "coordinates": [[
        [72.905, 19.210], [72.915, 19.210],
        [72.915, 19.218], [72.905, 19.218], [72.905, 19.210]
      ]]
    }
  }'
```

### Example: run analysis

```bash
curl -X POST http://localhost:8000/api/parcels/1/analyze \
  -H "Content-Type: application/json" \
  -d '{"carbon_fraction": 0.47}'
```

> **Note:** AGBD values come from real GEDI L4A footprints when available, or **AGBD-Lite v2** (Random Forest trained on GEDI-calibrated Sentinel-2 NDVI/EVI features) as fallback.
> Analysis includes baseline/additionality screening, historical NDVI change, and net creditable estimates.
> Results are **preliminary estimates** until a listing completes the verification & issuance workflow.

Retrain the AGBD-Lite model:

```bash
cd backend
python scripts/train_agbd_lite.py
```

### GEDI validation script

```bash
cd backend
python scripts/validate_gedi.py
python scripts/validate_gedi.py --bbox 72.9 19.2 73.0 19.25
```

### New portal API endpoints

| Method | Endpoint | Role | Description |
|--------|----------|------|-------------|
| POST | `/api/company/inquiries` | company | Express lease interest |
| GET | `/api/company/inquiries` | company | My inquiries |
| GET | `/api/landowner/inquiries` | landowner | Inquiries on my listings |
| PATCH | `/api/landowner/inquiries/{id}` | landowner | Accept/decline inquiry |
| GET | `/api/admin/inquiries` | admin | All lease inquiries |
| POST | `/api/landowner/listings/{id}/verification/submit` | landowner | Submit for Verra/GS verification |
| GET | `/api/landowner/verification` | landowner | My issuance records |
| GET | `/api/admin/verification/pending` | admin | Issuance queue |
| PATCH | `/api/admin/verification/{id}` | admin | Assign VVB / verify / issue |
| GET | `/api/registry/credits/{serial}` | public | Look up issued serial, incl. retired / remaining tCO₂e |
| GET | `/api/company/retirable` | company | Credits the company can retire, plus paid leases awaiting issuance |
| POST | `/api/company/retirements` | company | Retire credits (`self_custody: true` with a linked MetaMask wallet) |
| POST | `/api/company/retirements/{id}/confirm` | company | Verify the wallet's burn transaction |
| GET | `/api/company/retirements` | company | My retirements |
| GET | `/api/company/retirements/{id}/certificate` | company | Retirement certificate PDF |
| GET | `/api/admin/retirements` | admin | Retirement log |
| GET | `/api/registry/retirements/{certificate_id}` | public | Verify a retirement certificate |

## Testing

Run backend tests:

```powershell
.\.venv\Scripts\python.exe -m pytest -q backend\tests
```

Run smart-contract tests:

```powershell
cd blockchain
npx hardhat test
```

Expected results: `59 passed` (backend) and `12 passing` (contracts). CI also
runs `node --check` on every `frontend/js/*.js` file and builds the Docker images.

The backend suite covers authentication, role protection, land/document
validation and access, lease transitions, blockchain rollback, issuance
rules, MetaMask wallet linking and self-custody retirement. It stubs the chain;
the self-custody path has also been run against a live Hardhat node (see
`PROJECT_CONTEXT.md`, section 16).

## Demo limitations

The public dashboard shows live database and chain figures only (`GET
/api/dashboard`); the CCT price is a fixed, labelled indicative reference, not
a market feed. The trade endpoint records an audit event, but it does not yet
implement token escrow, wallet-to-wallet CCT transfer or atomic INR
settlement. CCT reaches a company wallet only when that company retires credits
in self-custody. Verra/Gold Standard
issuance remains a manual workflow model; no live registry API is called.

### Additional dependencies

These packages are already included in `backend/requirements.txt`:

```bash
shapely pyproj numpy rasterio Pillow web3
```
