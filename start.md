# CarbonChain Startup Guide

This guide starts the complete local CarbonChain demo on Windows:

- FastAPI backend at `http://127.0.0.1:8000`
- Hardhat local blockchain at `http://127.0.0.1:8545`
- Frontend at `http://127.0.0.1:5500`

For the narrative walkthrough and demo flow, see [explanation.md](./explanation.md).

The blockchain is a local demo network. Never use the sample Hardhat private key
or the seeded passwords on a real network.

## 1. Open three PowerShell terminals

Keep the terminals open while using the application:

1. Blockchain node
2. Backend API
3. Frontend web server

## 2. Install blockchain dependencies

Run once from the repository root:

```powershell
cd "C:\CarbonCredits - BlockChain\blockchain"
npm install
```

## 3. Start the Hardhat node

In terminal 1:

```powershell
cd "C:\CarbonCredits - BlockChain\blockchain"
npx hardhat node
```

Leave this terminal running. The node prints funded demo accounts and private
keys. The issuer account used by the backend is account 0.

## 4. Deploy the smart contracts

In a separate terminal, after the Hardhat node is running:

```powershell
cd "C:\CarbonCredits - BlockChain\blockchain"
npx hardhat run scripts\deploy.js --network localhost
```

This deploys:

- `CarbonCreditToken`
- `CarbonRegistry`

It also exports the current contract addresses and ABIs into:

```text
backend\services\contracts\
```

If the Hardhat node is restarted, deploy again because its chain state and
contract addresses are reset.

## 5. Install Python dependencies

The repository includes a project virtual environment. Activate it from the
repository root:

```powershell
cd "C:\CarbonCredits - BlockChain"
.\.venv\Scripts\Activate.ps1
```

If the environment does not exist, create it first:

```powershell
cd "C:\CarbonCredits - BlockChain"
py -m venv .venv
.\.venv\Scripts\Activate.ps1
```

Install backend packages:

```powershell
cd "C:\CarbonCredits - BlockChain\backend"
python -m pip install -r requirements.txt
```

Install the test dependencies when running the backend test suite:

```powershell
python -m pip install -r requirements-dev.txt
```

## 6. Configure the backend

Create the local environment file from the example:

```powershell
cd "C:\CarbonCredits - BlockChain\backend"
Copy-Item .env.example .env
```

The example already contains the local Hardhat RPC URL and account-0 issuer
key. These values are for the local Hardhat network only.

For a normal local run, the important settings are:

```dotenv
CARBONCHAIN_ENV=development
DATABASE_URL=sqlite:///./carbonchain_mumbai.db
CHAIN_RPC_URL=http://127.0.0.1:8545
CHAIN_ISSUER_PRIVATE_KEY=0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80
```

Do not commit `backend\.env`.

## 7. Start the backend API

In terminal 2:

```powershell
cd "C:\CarbonCredits - BlockChain\backend"
& "..\.venv\Scripts\Activate.ps1"
python main.py
```

The equivalent command from the repository root is:

```powershell
cd "C:\CarbonCredits - BlockChain"
.\.venv\Scripts\Activate.ps1
cd backend
python main.py
```

The API documentation is available at:

```text
http://127.0.0.1:8000/docs
```

Check that the backend and chain are connected:

```powershell
Invoke-RestMethod http://127.0.0.1:8000/
Invoke-RestMethod http://127.0.0.1:8000/api/blockchain/status
```

The blockchain status should contain `"connected": true`.

Check application readiness:

```powershell
Invoke-RestMethod http://127.0.0.1:8000/health/live
Invoke-RestMethod http://127.0.0.1:8000/health/ready
```

Readiness requires both SQLite and the Hardhat node. If the node is stopped,
`/health/ready` returns HTTP 503 until the node is started and contracts are
deployed again.

## 8. Start the frontend

In terminal 3:

```powershell
cd "C:\CarbonCredits - BlockChain\frontend"
py -m http.server 5500
```

Open:

```text
http://127.0.0.1:5500/index.html
```

Use the portal pages from the same server:

```text
http://127.0.0.1:5500/landowner.html
http://127.0.0.1:5500/company.html
http://127.0.0.1:5500/admin.html
```

Do not open the HTML files directly with `file://`; the frontend expects the
HTTP API and browser origin configuration.

## 9. Run tests

Backend tests:

```powershell
cd "C:\CarbonCredits - BlockChain"
.\.venv\Scripts\python.exe -m pytest -q backend\tests
```

Smart contract tests:

```powershell
cd "C:\CarbonCredits - BlockChain\blockchain"
npx hardhat test
```

Frontend JavaScript syntax checks:

```powershell
node --check "C:\CarbonCredits - BlockChain\frontend\js\app.js"
node --check "C:\CarbonCredits - BlockChain\frontend\js\admin.js"
node --check "C:\CarbonCredits - BlockChain\frontend\js\landowner.js"
node --check "C:\CarbonCredits - BlockChain\frontend\js\company.js"
node --check "C:\CarbonCredits - BlockChain\frontend\js\auth.js"
```

Expected current results:

```text
Backend: 9 passed
Hardhat: 7 passing
```

## 10. Reset local demo state

Restarting Hardhat resets the local chain. After every node restart:

1. Run the deploy command again.
2. Restart the backend if it was already running.
3. Refresh the frontend.

The SQLite database is separate from the chain. For a clean database demo,
stop the backend and remove only the local file:

```powershell
Remove-Item "C:\CarbonCredits - BlockChain\backend\carbonchain_mumbai.db"
```

Do not delete uploaded documents unless you intentionally want to remove them.

## 11. Stop the project

In each running terminal, press:

```text
Ctrl+C
```

The SQLite database is stored in `backend\carbonchain_mumbai.db`. Uploaded land
documents are stored in `backend\data\documents\`.
