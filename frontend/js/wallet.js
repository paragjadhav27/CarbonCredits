/* CarbonChain — MetaMask wallet link (portal pages).
 *
 * Talks to the wallet only through window.ethereum (EIP-1193), so no Ethereum
 * library is loaded and the CSP stays `connect-src 'self'`: MetaMask reaches
 * the chain's RPC itself. The backend builds any contract call data.
 *
 * Linking a wallet = signing a one-time nonce message (personal_sign). The
 * backend recovers the signer, so a linked wallet is one the user controls.
 */

const WALLET_STATE = { config: null, me: null, balance: null };

function walletProvider() {
  return window.ethereum || null;
}

function walletErrorMessage(e) {
  if (e?.code === 4001) return 'Request rejected in MetaMask';
  if (e?.code === -32002) return 'MetaMask already has a pending request — open the extension';
  return e?.message || 'MetaMask request failed';
}

async function walletConfig() {
  if (!WALLET_STATE.config) WALLET_STATE.config = await apiJson('/blockchain/config');
  return WALLET_STATE.config;
}

/** Switch MetaMask to the CarbonChain network, adding it first when unknown. */
async function ensureWalletChain() {
  const eth = walletProvider();
  const cfg = await walletConfig();
  const current = await eth.request({ method: 'eth_chainId' });
  if (current?.toLowerCase() === cfg.chain_id_hex.toLowerCase()) return cfg;
  try {
    await eth.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: cfg.chain_id_hex }] });
  } catch (e) {
    if (e?.code !== 4902) throw e;
    await eth.request({
      method: 'wallet_addEthereumChain',
      params: [{
        chainId: cfg.chain_id_hex,
        chainName: cfg.chain_name,
        rpcUrls: [cfg.rpc_url],
        nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
      }],
    });
  }
  return cfg;
}

window.connectWallet = async btn => {
  const eth = walletProvider();
  if (!eth) {
    toast('MetaMask is not installed in this browser', 'error');
    return;
  }
  const run = async () => {
    try {
      const [address] = await eth.request({ method: 'eth_requestAccounts' });
      await ensureWalletChain();
      const { message } = await apiJson('/auth/wallet/nonce');
      const signature = await eth.request({ method: 'personal_sign', params: [message, address] });
      const data = await apiJson('/auth/wallet/verify', {
        method: 'POST',
        body: JSON.stringify({ address, signature }),
      });
      toast(`Wallet ${shortHash(data.wallet_address)} linked`, 'success');
      await refreshWallet();
    } catch (e) { toast(walletErrorMessage(e), 'error'); }
  };
  if (btn) await withBusy(btn, 'Check MetaMask', run);
  else await run();
};

window.unlinkWallet = async () => {
  const ok = await confirmDialog({
    title: 'Unlink wallet',
    description: 'On-chain records will name the platform issuer instead until you link a wallet again. CCT already in the wallet stays there.',
    confirmLabel: 'Unlink',
    tone: 'red',
  });
  if (!ok) return;
  try {
    await apiJson('/auth/wallet', { method: 'DELETE' });
    toast('Wallet unlinked', 'success');
    await refreshWallet();
  } catch (e) { toast(e.message, 'error'); }
};

window.addTokenToWallet = async () => {
  const eth = walletProvider();
  if (!eth) return toast('MetaMask is not installed in this browser', 'error');
  try {
    const cfg = await ensureWalletChain();
    await eth.request({
      method: 'wallet_watchAsset',
      params: { type: 'ERC20', options: { address: cfg.token_address, symbol: cfg.symbol, decimals: cfg.decimals } },
    });
  } catch (e) { toast(walletErrorMessage(e), 'error'); }
};

/**
 * Send a backend-prepared transaction ({from, to, data}) from the linked wallet.
 * Returns the transaction hash.
 */
async function sendWalletAction(action) {
  const eth = walletProvider();
  if (!eth) throw new Error('MetaMask is not installed in this browser');
  if (!action) throw new Error('Wallet transaction unavailable — check the chain deployment');
  const accounts = await eth.request({ method: 'eth_requestAccounts' });
  const selected = (accounts[0] || '').toLowerCase();
  if (selected !== action.from.toLowerCase()) {
    throw new Error(`Switch MetaMask to your linked wallet ${shortHash(action.from)} and try again`);
  }
  await ensureWalletChain();
  try {
    return await eth.request({
      method: 'eth_sendTransaction',
      params: [{ from: action.from, to: action.to, data: action.data }],
    });
  } catch (e) {
    throw new Error(walletErrorMessage(e));
  }
}
window.sendWalletAction = sendWalletAction;

/** Wait for a transaction to be mined, polling through MetaMask's own RPC. */
async function waitForWalletReceipt(txHash, timeoutMs = 60000) {
  const eth = walletProvider();
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const receipt = await eth.request({ method: 'eth_getTransactionReceipt', params: [txHash] });
    if (receipt) return receipt;
    await new Promise(r => setTimeout(r, 1000));
  }
  throw new Error('Transaction not mined yet — retry the confirmation shortly');
}
window.waitForWalletReceipt = waitForWalletReceipt;

/** Current wallet link from the backend, plus the CCT balance when linked. */
async function refreshWallet() {
  WALLET_STATE.me = await apiJson('/auth/me');
  WALLET_STATE.balance = null;
  if (WALLET_STATE.me.wallet_verified) {
    try {
      WALLET_STATE.balance = (await apiJson('/auth/wallet/balance')).balance_cct;
    } catch { /* chain offline: show the link without a balance */ }
  }
  renderWalletChip();
  document.dispatchEvent(new CustomEvent('walletchanged', { detail: walletStatus() }));
  return walletStatus();
}
window.refreshWallet = refreshWallet;

function walletStatus() {
  const me = WALLET_STATE.me || {};
  return {
    address: me.wallet_address || null,
    verified: !!me.wallet_verified,
    balance: WALLET_STATE.balance,
    installed: !!walletProvider(),
  };
}
window.walletStatus = walletStatus;

function renderWalletChip() {
  const actions = document.querySelector('.portal-nav-actions');
  if (!actions) return;
  let chip = document.getElementById('wallet-chip');
  if (!chip) {
    chip = document.createElement('div');
    chip.id = 'wallet-chip';
    chip.className = 'wallet-chip';
    actions.insertBefore(chip, document.getElementById('nav-user'));
  }
  const s = walletStatus();
  if (s.verified) {
    setHTML(chip, html`<button type="button" class="btn btn-outline btn-sm wallet-chip-btn" title="Linked wallet ${s.address} — click to unlink"
        ${act('unlinkWallet')}><span class="wallet-dot" aria-hidden="true"></span>${shortHash(s.address)}${s.balance != null ? html` · ${fmtNum(s.balance, 0)} CCT` : ''}</button>`);
  } else if (!s.installed) {
    setHTML(chip, html`<a class="btn btn-outline btn-sm" href="https://metamask.io/download/" target="_blank" rel="noopener">Install MetaMask</a>`);
  } else {
    setHTML(chip, html`<button type="button" class="btn btn-green btn-sm" ${act('connectWallet')}>Connect MetaMask</button>`);
  }
}

(function initWallet() {
  if (!document.querySelector('.portal-nav-actions')) return;
  refreshWallet().catch(() => renderWalletChip());
  const eth = walletProvider();
  if (eth?.on) {
    eth.on('accountsChanged', () => refreshWallet().catch(() => {}));
    eth.on('chainChanged', () => { WALLET_STATE.config = null; });
  }
})();
