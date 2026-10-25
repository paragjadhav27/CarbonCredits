# CarbonChain Full Demonstration

## 1. What this project does

CarbonChain is a Mumbai/Thane carbon-credit marketplace demo built for three roles:

- Landowner: register a parcel, upload proof documents, run biomass/carbon analysis, complete KYC, and publish a listing.
- Company: browse verified listings, submit lease inquiries, sign contracts, complete payments, and retire issued credits (optionally from its own MetaMask wallet).
- Admin: review land/KYC documents, verify parcels, manage issuance workflow, and monitor lease and retirement activity.

The project combines:

- FastAPI + SQLAlchemy backend
- SQLite as the primary application database (PostgreSQL via `DATABASE_URL`)
- Leaflet + vanilla JavaScript frontend
- Local Hardhat blockchain for on-chain audit trails
- Solidity smart contracts accessed through `web3.py`
- Optional MetaMask wallet in the browser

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
9. Landowner submits the listing for issuance; admin assigns a VVB, verifies and issues, which mints CCT.
10. Company retires credits: the CCT is burned on-chain and a retirement certificate is issued.
11. The platform records the transaction hash and block number on SQLite rows.
12. The blockchain tab and contract audit timeline reflect the real chain events.

## 3. Local blockchain design

This project uses a local Hardhat testnet instead of a simulated frontend chain.

### `CarbonCreditToken`

- ERC-20 named `Carbon Credit Token`
- Symbol: `CCT`, 0 decimals (1 CCT = 1 tCO2e, also in MetaMask)
- Owner-only minting
- Public `retire(amount)` that burns the caller's tokens
- Owner-only `retireFor(beneficiary, amount)` that burns issuer-custodied tokens and names the beneficiary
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

### Demo story used in the examples

The example inputs in sections 6–13 follow one fictional parcel. It matches the
sample land document in [demo/sample_7_12_extract_gat112_yeoor.pdf](./demo/sample_7_12_extract_gat112_yeoor.pdf):

| | |
|---|---|
| Landowner | Ramesh Patil (a new account, created in section 7) |
| Land | Gat 112, plot 4/B, Yeoor, Taluka Thane, District Thane: 5.00 ha of degraded scrub replanted with native trees in 2024-25 |
| Company | `company@example.com` (Tata Steel Sustainability, Tata Steel Ltd) |
| Admin | `admin@carbonchain.in` |

Create a new landowner account instead of using `landowner@example.com`. The
seeded landowner is **Rajesh** Patil, whose KYC is already verified, so their KYC
form is locked and their name does not match the **Ramesh** Patil on the sample
document.

IDs such as `00001` in the examples assume a fresh database. On a database that
already has issuances, contracts or retirements, the numbers are higher.

## 5. Demonstration: startup sequence

Use the commands in [start.md](./start.md) to bring up the full environment:

1. Start Hardhat node
2. Deploy contracts
3. Start backend (it also serves the frontend)
4. Open portal pages

Or run everything with `docker compose up --build`.

The app is expected to run at:

- App: `http://127.0.0.1:8000/`
- Sign in: `http://127.0.0.1:8000/login.html`
- API docs: `http://127.0.0.1:8000/docs`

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

### Example inputs: other public tabs

Mint and Register project need an admin session. Sign in as admin on
`login.html` first, then come back to the public page.

| Tab | Field | Example input |
|---|---|---|
| Blockchain → Mint | Project | Thane Creek Mangrove Restoration |
| | Verified tCO₂e | `500` |
| | PACT score | `84.1` |
| | Recipient wallet | `0x70997970C51812dc3A010C7d01b50e0d17dc79C8` (Hardhat account #1) |
| Projects → Register project | Project name | `Ulhas Creek Mangroves` |
| | Project type | Mangrove |
| | Location | `Kalyan, Thane` |
| | Area (ha) | `120` |
| | Claimed tCO₂e/yr | `380` |
| Satellite → Land Parcel Analysis | Parcel name | `Yeoor Gat 112 (preview)` |
| | Boundary | The same square as section 7, then **Analyze Biomass** |
| Calculator | Company name | `Thane Precision Castings Pvt Ltd` (fictional) |
| | Industry sector | Manufacturing |
| | Scope 1 / 2 / 3 | `4800` / `3600` / `9600` |
| | Internal reduction target | `25%` |
| | Target year | 2030 (Net Zero pathway) |
| | Preferred project type | Reforestation |

Expected: the mint appears in the chain feed with its block number, and the
calculator shows a total footprint of 18,000, 13,500 tCO₂ left after reduction,
13,500 CCT needed and about ₹1.7Cr at the indicative ₹1,240 per CCT. Click
**Get offset plan** for the recommended project mix. Changing the sector loads
that sector's preset Scope figures, so set the sector before typing the numbers.

## 7. Demonstration: landowner registration and carbon analysis

1. Create the landowner account and sign in.
2. Draw a polygon boundary on the map.
3. Upload the deed or land document.
4. Submit the parcel for admin verification.
5. Admin verifies the parcel offline (section 8).
6. Landowner runs carbon analysis.
7. The result remains visible on the parcel card because it is cached in the UI.
8. Landowner submits KYC, and the admin verifies it (section 8).
9. Once KYC and land verification pass, the listing can be published.

This flow is designed to show the real parcel-to-approval process without requiring external satellite APIs during every local demo run.

### Example inputs

**Step 1: create account** (`login.html` → **Create account**)

| Field | Example input |
|---|---|
| Role | Landowner |
| Full name | `Ramesh Patil` |
| Organisation | leave blank (optional for landowners) |
| Email | `ramesh.patil@example.com` |
| Phone | `+91 98200 11223` |
| Password | `Yeoor@2026` (at least 8 characters) |

**Steps 2–4: register land** (My land tab)

| Field | Example input |
|---|---|
| Survey / Gat no. | `112` |
| Plot / Khasra no. | `4/B` |
| Village | `Yeoor` |
| Taluka | `Thane` |
| District | `Thane` (prefilled) |
| Area on document (ha) | `5.00` |
| Document type | 7/12 Extract (Saat Baara Utara) |
| Land document | `demo/sample_7_12_extract_gat112_yeoor.pdf` |

Click **Draw boundary**. Zoom to Yeoor Hills, west of Thane city, and click
these four corners, a square about 220 m a side. Click the first corner again
to close it.

| Corner | Latitude | Longitude |
|---|---|---|
| South-west | 19.2200 | 72.9500 |
| South-east | 19.2200 | 72.9521 |
| North-east | 19.2220 | 72.9521 |
| North-west | 19.2220 | 72.9500 |

Expected: the preview shows about 4.89 ha with a centroid near 19.2210,
72.9511. A hand-drawn shape doesn't need to be exact. Any area between 4.25 and
5.75 ha stays within the 15% check against the 5.00 ha on the document. Then
click **Submit land for verification**.

To register the same boundary through the API at `/docs`
(`POST /api/landowner/land/register`), the `geometry` form field is:

```json
{"type":"Polygon","coordinates":[[[72.9500,19.2200],[72.9521,19.2200],[72.9521,19.2220],[72.9500,19.2220],[72.9500,19.2200]]]}
```

**Step 6: carbon analysis.** After the admin verifies the parcel, click
**Analyze carbon potential** on the parcel card. It needs no input. For this
parcel the net creditable figure is roughly 4–20 tCO₂e/yr, depending on the NDVI
the satellite step returns.

**Step 8: KYC** (KYC tab)

| Field | Example input |
|---|---|
| Full legal name | `Ramesh Patil` |
| Phone | `+91 98200 11223` |
| Address | `Gat 112, Yeoor village, Thane West, Thane, Maharashtra` |
| ID document reference | `Aadhaar ending 4821` (never a full Aadhaar number) |

**Step 9: publish listing** (Listings & issuance tab)

| Field | Example input |
|---|---|
| Verified land parcel | Survey 112 · 4.89 ha (Yeoor) |
| Listing title | `Yeoor Gat 112 — Native Reforestation (5 ha)` |
| Lease duration (years) | `20` |
| Notes for companies | `Road access from Yeoor Hills road. Degraded scrub until 2023-24; teak, jamun, karanj and ain planted in 2024-25. No encumbrances on the 7/12.` |

## 8. Demonstration: admin document review

1. Log in as admin.
2. Go to pending land and KYC reviews.
3. Open the uploaded document.
4. Verify or reject the parcel.
5. Approve KYC records as needed.

The document is served via a protected backend endpoint, not a public static path.

### Example inputs

All of these are on the admin **Land & KYC** tab.

| Action | Field | Example input |
|---|---|---|
| View document | — | Check that the PDF shows Ramesh Patil, Gat 112, plot 4/B, 5.00 ha and no encumbrances |
| Verify land | Verification notes | `7/12 checked: Gat 112, plot 4/B, occupant Ramesh Patil (Class 1), 5.00 ha, no encumbrances. Drawn boundary 4.89 ha is within 3% of the document.` |
| Verify KYC (Ramesh Patil) | Notes | `Aadhaar ending 4821 checked in person; name matches the 7/12 occupant.` |

To show the rejection path without breaking the main story, reject the seeded
pending KYC of Sunita Deshmukh:

| Action | Field | Example input |
|---|---|---|
| Reject KYC (Sunita Deshmukh) | Reason for rejection | `ID reference AADHAAR-XXXX-5678 could not be matched to the applicant. Please resubmit with a PAN reference.` |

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

### Example inputs

| Step | Who | Field | Example input |
|---|---|---|---|
| 1 | Company | Marketplace search | `Yeoor`, then pick **Yeoor Gat 112 — Native Reforestation (5 ha)** |
| 2 | Company | Message to landowner | `Tata Steel Ltd would like to lease Gat 112 for a 20-year native reforestation project under Verra AR-ACM0003. We will fund fencing, watering and sapling replacement from January 2027.` |
| 2 | Company | Proposed lease duration | `20` |
| 3 | Landowner | Your response (Accept) | `Accepted. I can show you the boundary stones any Saturday in November.` |
| 3 | Company | Message (Inquiries → Messages) | `Could we visit on Saturday 7 November at 10 am?` |
| 3 | Landowner | Message reply | `Yes, I will meet you at the Yeoor Hills entry gate.` |
| 5 | Landowner | Full name (signature) | `Ramesh Patil`, then tick the agreement box |
| 7 | Company | Full name (signature) | `Tata Steel Sustainability` (prefilled), then tick the agreement box |
| 9 | Company | Payment reference | `NEFT UTR HDFC000123456789` |

The contract amount is not typed. It is the parcel area × ₹5,000 per hectare per
year × the lease years. For the 4.89 ha boundary that is about ₹24,444 a year and
₹4,88,870 for 20 years. A hand-drawn boundary changes these figures slightly.

Click **Blockchain audit** on the contract after each step to show the new
milestone. On a fresh database the same timeline is at
`GET /api/blockchain/leases/1/events`.

## 10. Demonstration: issuance and credit retirement

1. Landowner submits the listing for Verra / Gold Standard-style verification.
2. Admin assigns a VVB, records the verified tCO2e and issues a serial. Issuing mints the matching CCT into issuer custody.
3. Company opens the Credits tab. Listings with a paid lease and issued credits show the tCO2e still available to retire. Paid leases whose credits are not issued yet appear under "Paid leases waiting for credits" with the reason.
4. Company retires an amount for a named beneficiary and confirms the irreversible action.
5. The CCT is burned on-chain, the retirement is marked `RETIRED`, and a certificate PDF is issued. Anyone can check it at `GET /api/registry/retirements/{certificate_id}`.

Without a linked wallet the platform burns the custodied CCT with `retireFor`.

### Example inputs

**Step 1: landowner submits for verification** (Listings & issuance →
**Submit for verification**)

| Field | Example input |
|---|---|
| Registry | Verra VCS |
| Methodology | AR-ACM0003 · Afforestation / Reforestation |
| Evidence notes | `7/12 Form XII shows degraded scrub in 2023-24 and native planting from 2024-25 (teak, jamun, karanj, ain). 3 sample plots of 0.1 ha measured in October 2026. No tree cover before planting, so the baseline is near zero.` |

**Step 2: admin verifies and issues** (Issuance tab). Fill the fields, then
click the button for each stage in turn.

| Stage button | Field | Example input |
|---|---|---|
| Start verification | Third-party VVB | `Sahyadri Carbon Assurance` (a fictional VVB) |
| | Verifier notes | `Desk review of the 7/12 extract and sample-plot data started.` |
| Mark verified | Verified annual tCO₂e | `10` (keep it at or below the preliminary figure on the card) |
| | Verifier notes | `Site visit 7 Nov 2026: 3 plots, about 1,100 live saplings/ha, 88% survival. Boundary matches Gat 112.` |
| Issue credits | Issued total tCO₂e | `10` (first-year vintage; mints 10 CCT) |
| | Registry serial | leave blank |

Expected: a blank serial generates `CC-TRACK-VCS-IN-MH-00001-2026`. Use a
fictional VVB name, because the field's placeholder (SCS Global Services) is a
real auditor that has not verified this demo project.

**Steps 3–5: company retires credits** (Credits & retirement tab, no wallet
linked)

| Field | Example input |
|---|---|
| Amount (tCO₂e) | `6` |
| Beneficiary | `Tata Steel Ltd` (prefilled) |
| Claim / reason | `FY 2026-27 Scope 1 offset (demo)` |

Expected: certificate `RET-IN-MH-00001-2026`, status `RETIRED`, a transaction
hash and block number, and 4 tCO₂e left for section 11. To check it:

```powershell
Invoke-RestMethod http://127.0.0.1:8000/api/registry/retirements/RET-IN-MH-00001-2026
```

Or enter `CC-TRACK-VCS-IN-MH-00001-2026` on the company **Registry lookup** tab.

## 11. Demonstration: MetaMask self-custody

1. Install MetaMask, sign in as the company and click **Connect MetaMask** in the portal header.
2. MetaMask adds the **CarbonChain Hardhat** network (chain ID 31337) and asks you to sign a one-time message. The backend recovers the signer, so only a wallet you control can be linked. Signing costs no gas.
3. Retire credits as above. The platform transfers the CCT to your wallet, then MetaMask asks you to confirm `retire(amount)`.
4. The backend verifies the transaction receipt (sent to the CCT contract, `CreditRetired` for your wallet and amount) before marking the retirement `RETIRED`.
5. If you close MetaMask before signing, the retirement stays `PENDING` with a **Sign burn in MetaMask** button.

Outside production the backend tops up the wallet with test ETH for gas. After a Hardhat restart, clear MetaMask's activity data (Settings → Advanced → Clear activity tab data).

### Example inputs

Use a new, empty MetaMask account. You don't need to import a Hardhat key,
because the backend sends it 0.05 test ETH for gas.

If MetaMask asks you to add the network by hand, use:

| Field | Value |
|---|---|
| Network name | `CarbonChain Hardhat` |
| RPC URL | `http://127.0.0.1:8545` |
| Chain ID | `31337` |
| Currency symbol | `ETH` |

Then retire the 4 tCO₂e left from section 10:

| Field | Example input |
|---|---|
| Amount (tCO₂e) | `4` |
| Beneficiary | `Tata Steel Ltd` (prefilled) |
| Claim / reason | `FY 2026-27 Scope 2 offset (demo)` |

Expected: MetaMask opens and you click **Confirm**. The retirement becomes
`RETIRED` as `RET-IN-MH-00002-2026`, with "Burned from your wallet 0x…", and the
listing shows **Fully retired**.

To show the unverified path instead, choose **Enter address manually** and type
`0x70997970C51812dc3A010C7d01b50e0d17dc79C8`. The CCT stays in platform
custody, and this address is only named as the beneficiary.

## 12. Demonstration: trade flow

The backend trade endpoint records both the app-side trade and the blockchain event.

In the browser, sign in as the company and open the public **Trading** tab:

| Field | Example input |
|---|---|
| Side | Buy CCT |
| Amount (CCT) | `100` |
| Price per CCT (₹) | `1240` |

Expected: subtotal ₹1,24,000, platform fee (0.3%) ₹372, total ₹1,24,372.

Example API request:

```powershell
$login = Invoke-RestMethod -Uri http://127.0.0.1:8000/api/auth/login -Method Post -ContentType "application/json" -Body (@{
  email = "company@example.com"
  password = "company123"
} | ConvertTo-Json)

$body = @{
  trade_type = "BUY"
  amount_cct = 10
  price_inr = 2500
  wallet_address = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8"
} | ConvertTo-Json

Invoke-RestMethod -Uri http://127.0.0.1:8000/api/trades -Method Post -ContentType "application/json" -Body $body -Headers @{ Authorization = "Bearer $($login.access_token)" }
```

A login from PowerShell returns `access_token` in the response body. The browser
gets session cookies instead.

Recording a trade needs a company or admin sign-in. The trade is recorded in the registry event log, and the SQLite row stores `tx_hash` and `block_number`. It does not move CCT between wallets.

## 13. API inspection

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
| `GET /api/blockchain/config` | chain ID, RPC URL and CCT address for MetaMask |
| `POST /api/credits/mint` | mint CCT and record chain event (admin) |
| `POST /api/trades` | record a trade on-chain (company or admin) |
| `GET /api/admin/land/pending` | pending land verification |
| `GET /api/registry/credits/{serial}` | look up issued credit serial |
| `GET /api/company/retirable` | credits a company can retire, and paid leases awaiting issuance |
| `POST /api/company/retirements` | retire credits (`self_custody: true` for a linked wallet) |
| `POST /api/company/retirements/{id}/confirm` | verify the wallet's burn transaction |
| `GET /api/auth/wallet/nonce`, `POST /api/auth/wallet/verify` | link a MetaMask wallet |
| `GET /api/registry/retirements/{certificate_id}` | public retirement lookup |

Example path values after the demo story on a fresh database:

| Placeholder | Example |
|---|---|
| `{id}` (lease contract) | `1` |
| `{serial}` | `CC-TRACK-VCS-IN-MH-00001-2026` |
| `{certificate_id}` | `RET-IN-MH-00001-2026` (custodial) or `RET-IN-MH-00002-2026` (MetaMask) |

## 14. Expected end-to-end result

A successful local demonstration shows all of the following:

- landowner can register a valid parcel and upload a document
- admin can review and verify it
- company can browse and express lease interest
- lease milestones are recorded on the local blockchain
- minted credits and trades create real chain events
- issued credits can be retired, burning CCT and producing a certificate
- a MetaMask wallet can be linked and used to burn retired credits itself
- SQLite rows keep `tx_hash` and `block_number` for audit linkage

This is still a local demo, not a production deployment. Satellite calls and external data are optional. The public dashboard shows live database and chain data only; the CCT price is a labelled indicative reference.

### Example inputs: validation checks

These inputs show the platform refusing bad data. None of them affects the
demo story.

| Where | Input | Expected result |
|---|---|---|
| Register land | A boundary near Pune (18.52 °N, 73.85 °E) | `Land boundary must be within Mumbai/Thane region (18.85–19.35°N, 72.75–73.10°E)` |
| Register land | A square about 20 m a side | `Drawn boundary too small (minimum ~0.05 ha / 500 m²)` |
| Register land | Gat `113`, Area on document `2.50`, the section 7 square | Saved with the warning that drawn and document areas differ by more than 15%. The admin sees **Area mismatch** and can reject it with `Document says 2.50 ha but the drawn boundary is 4.89 ha. Please redraw along the 7/12 limits.` |
| Publish listing | Publish after land is verified but before KYC is verified | `KYC verification required before publishing` |
| Submit for verification | Registry Gold Standard, methodology VM0007 | `methodology VM0007 is not valid for GOLD_STANDARD. Allowed: ['AR-ACM0003', 'GS4GG-LR', 'OTHER']` |
| Retire credits | An amount above the remaining balance, e.g. `12` when 10 remain | The form refuses it. The amount field's maximum is the remaining balance. |
| Any chain step | Stop the Hardhat node, then sign a contract | An error toast with HTTP 502. Nothing is saved. Do this last, because restarting Hardhat resets the chain (see [start.md](./start.md) section 10). |

## 15. Current limitations and future work

### Implemented in this repo

- Smart contracts for token minting, retirement and registry audit
- Local blockchain status, config and recent event endpoints
- On-chain lease milestone flow and contract timeline UI in the portals
- Verra / Gold Standard-style issuance workflow that mints CCT
- Credit retirement with certificates and public lookup
- MetaMask wallet linking and self-custody retirement
- Cookie sessions, CSRF protection, strict CSP, login throttling
- Docker stack and GitHub Actions CI

### Future work

- self-custody for trades and lease payments (CCT stays with the issuer until retirement)
- email notifications
- Alembic migrations and a persistent chain or testnet
- monitoring and Redis-backed rate limits for multiple workers
- a live registry API (issuance is currently a manual workflow model)

## 16. Testing

Run the project tests from the repository root when working on the codebase:

```powershell
.\.venv\Scripts\python.exe -m pytest -q backend\tests
```

Smart-contract tests:

```powershell
cd blockchain
npx hardhat test
cd ..
```

Expected: `59 passed` and `12 passing`.

The local demo is intended to be a working, demonstrable system rather than a production-grade blockchain product.
