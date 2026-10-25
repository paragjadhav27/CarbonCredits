# CarbonChain Startup Guide

This guide starts the complete local CarbonChain demo on Windows:

- Hardhat local blockchain at `http://127.0.0.1:8545`
- FastAPI backend at `http://127.0.0.1:8000`, which also serves the frontend

For the narrative walkthrough and demo flow, see [explanation.md](./explanation.md).
For a one-command alternative, run `docker compose up --build` (see [README.md](./README.md)).

The blockchain is a local demo network. Never use the sample Hardhat private key
or the seeded passwords on a real network.

All commands below start from the repository root (the folder that contains
`backend\`, `blockchain\` and `frontend\`).

## 1. Open two PowerShell terminals

Keep the terminals open while using the application:

1. Blockchain node
2. Backend API + frontend

## 2. Install blockchain dependencies

Run once:

```powershell
cd blockchain
npm install
```

## 3. Start the Hardhat node

In terminal 1:

```powershell
cd blockchain
npx hardhat node
```

Leave this terminal running. The node prints funded demo accounts and private
keys. The issuer account used by the backend is account 0.

## 4. Deploy the smart contracts

In terminal 2, after the Hardhat node is running:

```powershell
cd blockchain
npx hardhat run scripts\deploy.js --network localhost
cd ..
```

This deploys:

- `CarbonCreditToken` (CCT, 0 decimals: 1 CCT = 1 tCO2e)
- `CarbonRegistry`

It also exports the current contract addresses and ABIs into:

```text
backend\services\contracts\
```

If the Hardhat node is restarted, deploy again because its chain state and
contract addresses are reset.

## 5. Install Python dependencies

Activate the project virtual environment:

```powershell
.\.venv\Scripts\Activate.ps1
```

If the environment does not exist, create it first:

```powershell
py -m venv .venv
.\.venv\Scripts\Activate.ps1
```

Install backend packages:

```powershell
python -m pip install -r backend\requirements.txt
```

Install the test dependencies when running the backend test suite:

```powershell
python -m pip install -r backend\requirements-dev.txt
```

## 6. Configure the backend

Create the local environment file from the example:

```powershell
Copy-Item backend\.env.example backend\.env
```

The example already contains the local Hardhat RPC URL and account-0 issuer
key. These values are for the local Hardhat network only.

For a normal local run, the important settings are:

```dotenv
CARBONCHAIN_ENV=development
DATABASE_URL=sqlite:///./carbonchain_mumbai.db
CHAIN_RPC_URL=http://127.0.0.1:8545
# RPC URL MetaMask is told to use (the browser's view of the chain)
CHAIN_PUBLIC_RPC_URL=http://127.0.0.1:8545
CHAIN_ISSUER_PRIVATE_KEY=0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80
```

Optional: set `ANTHROPIC_API_KEY` so the calculator's offset plan is written by
Claude instead of the rule-based planner.

Do not commit `backend\.env`.

## 7. Start the backend

In terminal 2:

```powershell
cd backend
python main.py
```

If port 8000 is taken, start it on another port:

```powershell
$env:PORT = "8001"; python main.py
```

The backend serves the API and the frontend from one origin. Open:

```text
http://127.0.0.1:8000/                 public dashboard
http://127.0.0.1:8000/login.html       sign in (demo account buttons included)
http://127.0.0.1:8000/landowner.html
http://127.0.0.1:8000/company.html
http://127.0.0.1:8000/admin.html
http://127.0.0.1:8000/docs             API documentation
```

Check that the backend and chain are connected:

```powershell
Invoke-RestMethod http://127.0.0.1:8000/api/blockchain/status
Invoke-RestMethod http://127.0.0.1:8000/api/blockchain/config
```

The blockchain status should contain `"connected": true`. The config shows the
chain ID, RPC URL and CCT token address that MetaMask will be given.

Check application readiness:

```powershell
Invoke-RestMethod http://127.0.0.1:8000/health/live
Invoke-RestMethod http://127.0.0.1:8000/health/ready
```

Readiness requires both the database and the Hardhat node. If the node is
stopped, `/health/ready` returns HTTP 503 until the node is started and
contracts are deployed again.

Do not open the HTML files directly with `file://`. A separate static server
(`py -m http.server 5500` in `frontend\`) still works in development; the pages
then call the API on port 8000.

## 8. Optional: MetaMask

Install the MetaMask browser extension, sign in to a portal and click
**Connect MetaMask** in the header. The portal adds the local network
(**CarbonChain Hardhat**, chain ID 31337) and asks you to sign a message
linking the wallet. Signing costs no gas.

With a linked wallet, a company retires credits from its own wallet: the CCT is
delivered to MetaMask, then MetaMask asks to confirm the burn. Outside
production the backend tops up the wallet with test ETH for gas. Use
**Add CCT to MetaMask** on the company Credits tab to see the token balance.
See the README "MetaMask" section for the full flow.

After every Hardhat restart, clear MetaMask's activity data (Settings →
Advanced → **Clear activity tab data**). Otherwise its transactions fail with a
nonce error. Never point a wallet holding real funds at this demo.

## 9. Run tests

Backend tests:

```powershell
.\.venv\Scripts\python.exe -m pytest -q backend\tests
```

Smart contract tests:

```powershell
cd blockchain
npx hardhat test
cd ..
```

Frontend JavaScript syntax checks:

```powershell
Get-ChildItem frontend\js\*.js | ForEach-Object { node --check $_.FullName }
```

Expected current results:

```text
Backend: 59 passed
Hardhat: 12 passing
```

## 10. Reset local demo state

Restarting Hardhat resets the local chain. After every node restart:

1. Run the deploy command again.
2. Restart the backend if it was already running.
3. Refresh the browser, and clear MetaMask's activity data if you use it.

The SQLite database is separate from the chain. For a clean database demo,
stop the backend and remove only the local file:

```powershell
Remove-Item backend\carbonchain_mumbai.db
```

Do not delete uploaded documents unless you intentionally want to remove them.

## 11. Stop the project

In each running terminal, press:

```text
Ctrl+C
```

The SQLite database is stored in `backend\carbonchain_mumbai.db`. Uploaded land
documents are stored in `backend\data\documents\`.
