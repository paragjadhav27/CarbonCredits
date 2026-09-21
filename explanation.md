# CarbonChain Full Demonstration

## 1. What this project does

CarbonChain is a Mumbai/Thane carbon-credit marketplace demo built for three roles:

- Landowner: register a parcel, upload proof documents, run biomass/carbon analysis, complete KYC, and publish a listing.
- Company: browse verified listings, submit lease inquiries, sign contracts, and complete payments.
- Admin: review land/KYC documents, verify parcels, manage issuance workflow, and monitor lease activity.

The project combines:

- FastAPI + SQLAlchemy backend
- SQLite as the primary application database
- Leaflet + vanilla JavaScript frontend
- Local Hardhat blockchain for on-chain audit trails
- Solidity smart contracts accessed through `web3.py`

## 2. Core application flow

The typical end-to-end path looks like this:

1. Landowner draws a parcel boundary and uploads a land document.
2. Admin checks the proof and verifies the parcel.
3. Landowner runs carbon analysis and submits KYC.
4. Admin verifies KYC and the listing becomes eligible for the marketplace.
5. A company submits a lease inquiry.
6. Landowner accepts the inquiry and a lease contract is created.
7. Landowner and company sign the contract; the chain records milestone events.
8. Company pays to complete the lease.
9. The platform records the transaction hash and block number on SQLite rows.
10. The blockchain tab and contract audit timeline reflect the real chain events.

## 3. Local blockchain design

This project uses a local Hardhat testnet instead of a simulated frontend chain.

### `CarbonCreditToken`

- ERC-20 named `Carbon Credit Token`
- Symbol: `CCT`
- Owner-only minting
- Public retirement that burns caller tokens
- Events: `CreditMinted` and `CreditRetired`

### `CarbonRegistry`

The registry records append-only audit entries for:

- project verification events
- trade records
- lease milestones

Milestones include:

```text
DRAFT
LANDOWNER_SIGNED
COMPANY_SIGNED
PAID
```

The blockchain is the source of truth for events, while SQLite remains the query/index database.

## 4. Demo accounts

On first startup the app seeds demo accounts if none exist:

| Role | Email | Password |
|---|---|---|
| Admin | `admin@carbonchain.in` | `admin123` |
| Landowner | `landowner@example.com` | `user123` |
| Company | `company@example.com` | `company123` |

These are local demo accounts only and should never be used on a real network.

## 5. Demonstration: startup sequence

Use the commands in [start.md](./start.md) to bring up the full environment:

1. Start Hardhat node
2. Deploy contracts
3. Start backend
4. Start frontend
5. Open portal pages

The app is expected to run at:

- Backend: `http://127.0.0.1:8000`
- API docs: `http://127.0.0.1:8000/docs`
- Frontend: `http://127.0.0.1:5500/index.html`

## 6. Demonstration: public blockchain dashboard

Open the public frontend and go to the Blockchain tab.

You should see:

- real `NETWORK LIVE` status
- recent mint and trade events from the chain
- block numbers and transaction hashes
- event type, amount, and timestamp

Key checks:

```powershell
Invoke-RestMethod http://127.0.0.1:8000/api/blockchain/status
Invoke-RestMethod http://127.0.0.1:8000/api/blockchain/recent
```

If Hardhat is stopped, chain-backed operations fail fast with HTTP 502 instead of silently creating fake rows.

## 7. Demonstration: landowner registration and carbon analysis

1. Log in as the landowner.
2. Draw a polygon boundary on the map.
3. Upload the deed or land document.
4. Submit the parcel for admin verification.
5. Admin verifies the parcel offline.
6. Landowner runs carbon analysis.
7. The result remains visible on the parcel card because it is cached in the UI.
8. Once KYC and land verification pass, the listing can be published.

This flow is designed to show the real parcel-to-approval process without requiring external satellite APIs during every local demo run.

## 8. Demonstration: admin document review

1. Log in as admin.
2. Go to pending land and KYC reviews.
3. Open the uploaded document.
4. Verify or reject the parcel.
5. Approve KYC records as needed.

The document is served via a protected backend endpoint, not a public static path.

## 9. Demonstration: company lease workflow

1. Company browses verified listings.
2. Company submits a lease inquiry.
3. Landowner accepts the inquiry.
4. A lease contract is created with the `DRAFT` milestone on-chain.
5. Landowner signs the contract.
6. Chain records `LANDOWNER_SIGNED`.
7. Company signs the contract.
8. Chain records `COMPANY_SIGNED`.
9. Company pays.
10. Chain records `PAID`.

Each step stores the latest `tx_hash` against the lease record in SQLite, allowing the UI and API to show the exact blockchain audit trail.

## 10. Demonstration: trade flow

The backend trade endpoint records both the app-side trade and the blockchain event.

Example request:

```powershell
$body = @{
  trade_type = "BUY"
  amount_cct = 10
  price_inr = 2500
  wallet_address = "<Hardhat funded account address>"
} | ConvertTo-Json

Invoke-RestMethod -Uri http://127.0.0.1:8000/api/trades -Method Post -ContentType "application/json" -Body $body
```

The trade is recorded in the registry event log, and the SQLite row stores `tx_hash` and `block_number`.

## 11. API inspection

The interactive API docs are at:

```text
http://127.0.0.1:8000/docs
```

Useful endpoints include:

| Endpoint | Purpose |
|---|---|
| `GET /health/live` | verify app is running |
| `GET /health/ready` | verify DB and chain are reachable |
| `GET /api/blockchain/status` | check network status |
| `GET /api/blockchain/recent` | recent mint/trade events |
| `GET /api/blockchain/leases/{id}/events` | one contract's milestone timeline |
| `POST /api/credits/mint` | mint CCT and record chain event |
| `POST /api/trades` | record a trade on-chain |
| `GET /api/admin/land/pending` | pending land verification |
| `GET /api/registry/credits/{serial}` | look up issued credit serial |

## 12. Expected end-to-end result

A successful local demonstration shows all of the following:

- landowner can register a valid parcel and upload a document
- admin can review and verify it
- company can browse and express lease interest
- lease milestones are recorded on the local blockchain
- minted credits and trades create real chain events
- SQLite rows keep `tx_hash` and `block_number` for audit linkage

This is still a local demo, not a production deployment. Satellite calls and external data are optional, and some dashboard metrics remain intentionally simulated.

## 13. Current limitations and future work

### Implemented in this repo

- Smart contracts for token minting and registry audit
- Local blockchain status + recent event endpoints
- On-chain lease milestone flow
- Contract timeline UI in the portals
- persisted landowner analysis result fix
- boundary area preview and server confirmation fix

### Future work

- full credit retirement flow in the portal and backend
- stronger wallet ownership/signing model for real users
- additional live data wiring for the trading dashboard
- Docker, CI, and production hardening
- migration framework beyond manual schema checks

## 14. Testing

Run the project tests when working on the codebase:

```powershell
cd "C:\CarbonCredits - BlockChain"
.\.venv\Scripts\python.exe -m pytest -q backend\tests
```

Smart-contract tests:

```powershell
cd "C:\CarbonCredits - BlockChain\blockchain"
npx hardhat test
```

The local demo is intended to be a working, demonstrable system rather than a production-grade blockchain product.
