"""Local Hardhat blockchain client for CarbonChain audit records.

This module targets the local Hardhat testnet only. It is not a production
deployment and must not be configured with real-network funds or credentials.
"""

from __future__ import annotations

import json
import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from eth_account import Account
from web3 import Web3
from web3.exceptions import TransactionNotFound, Web3Exception
from web3.logs import DISCARD


CONTRACTS_DIR = Path(__file__).resolve().parent / "contracts"
CHAIN_RPC_URL = os.getenv("CHAIN_RPC_URL", "http://127.0.0.1:8545")
# The RPC URL a browser wallet should use. It differs from CHAIN_RPC_URL under
# Docker, where the backend reaches the node as http://chain:8545.
CHAIN_PUBLIC_RPC_URL = os.getenv("CHAIN_PUBLIC_RPC_URL", "http://127.0.0.1:8545")
CHAIN_NAME = os.getenv("CHAIN_NAME", "CarbonChain Hardhat")
# Development only: top up a wallet's gas so a fresh MetaMask account can sign.
GAS_TOPUP_THRESHOLD_WEI = Web3.to_wei(0.005, "ether")
GAS_TOPUP_AMOUNT_WEI = Web3.to_wei(0.05, "ether")
LEASE_MILESTONES = frozenset(
    {"DRAFT", "LANDOWNER_SIGNED", "COMPANY_SIGNED", "PAID"}
)


class ChainUnavailableError(RuntimeError):
    """Raised when the configured blockchain RPC cannot be reached."""


class ChainConfigurationError(RuntimeError):
    """Raised when contract exports or issuer configuration is invalid."""


class ChainVerificationError(RuntimeError):
    """Raised when a wallet-submitted transaction does not prove what it claims."""


def _validate_wallet_address(address: str, field_name: str = "wallet address") -> str:
    """Return a checksum address or raise a configuration error."""
    if not isinstance(address, str) or not Web3.is_address(address):
        raise ChainConfigurationError(f"Invalid {field_name}")
    try:
        checksum_address = Web3.to_checksum_address(address)
    except (TypeError, ValueError) as exc:
        raise ChainConfigurationError(f"Invalid {field_name}") from exc
    if checksum_address == "0x0000000000000000000000000000000000000000":
        raise ChainConfigurationError(f"Invalid {field_name}: zero address")
    return checksum_address


def validate_wallet_address(address: str) -> str:
    """Public wrapper: return a checksum address or raise ChainConfigurationError."""
    return _validate_wallet_address(address)


def _load_json(filename: str) -> dict[str, Any]:
    path = CONTRACTS_DIR / filename
    try:
        with path.open(encoding="utf-8") as file:
            return json.load(file)
    except (OSError, json.JSONDecodeError) as exc:
        raise ChainConfigurationError(
            f"Unable to load blockchain contract export '{path}': {exc}"
        ) from exc


def _build_web3() -> Web3:
    return Web3(Web3.HTTPProvider(CHAIN_RPC_URL))


def _require_connection(w3: Web3) -> None:
    try:
        connected = w3.is_connected()
    except Exception as exc:
        raise ChainUnavailableError(
            f"Blockchain RPC unavailable at {CHAIN_RPC_URL}: {exc}"
        ) from exc
    if not connected:
        raise ChainUnavailableError(
            f"Blockchain RPC unavailable at {CHAIN_RPC_URL}. "
            "Start the local Hardhat node with 'npx hardhat node'."
        )


def _contract(w3: Web3, filename: str, address_key: str):
    export = _load_json(filename)
    addresses = _load_json("addresses.json")
    address = addresses.get(address_key)
    if not address:
        raise ChainConfigurationError(
            f"Missing '{address_key}' address in {CONTRACTS_DIR / 'addresses.json'}"
        )
    try:
        return w3.eth.contract(
            address=Web3.to_checksum_address(address),
            abi=export["abi"],
        )
    except (KeyError, ValueError) as exc:
        raise ChainConfigurationError(
            f"Invalid blockchain export for {address_key}: {exc}"
        ) from exc


def _issuer(w3: Web3) -> tuple[Any, str]:
    private_key = os.getenv("CHAIN_ISSUER_PRIVATE_KEY", "").strip()
    if not private_key:
        raise ChainConfigurationError(
            "CHAIN_ISSUER_PRIVATE_KEY is not configured. "
            "Use a funded Hardhat local-testnet account key."
        )
    try:
        account = Account.from_key(private_key)
    except ValueError as exc:
        raise ChainConfigurationError(
            f"CHAIN_ISSUER_PRIVATE_KEY is invalid: {exc}"
        ) from exc
    return account, account.address


def get_issuer_address() -> str:
    """Return the configured issuer address without requiring an RPC call."""
    private_key = os.getenv("CHAIN_ISSUER_PRIVATE_KEY", "").strip()
    if not private_key:
        raise ChainConfigurationError(
            "CHAIN_ISSUER_PRIVATE_KEY is not configured. "
            "Use a funded Hardhat local-testnet account key."
        )
    try:
        return Account.from_key(private_key).address
    except ValueError as exc:
        raise ChainConfigurationError(
            f"CHAIN_ISSUER_PRIVATE_KEY is invalid: {exc}"
        ) from exc


def _send_transaction(w3: Web3, transaction: dict[str, Any], account: Any) -> dict[str, Any]:
    try:
        signed = account.sign_transaction(transaction)
        tx_hash = w3.eth.send_raw_transaction(signed.rawTransaction)
        receipt = w3.eth.wait_for_transaction_receipt(tx_hash)
    except (Web3Exception, ValueError) as exc:
        raise ChainUnavailableError(f"Blockchain transaction failed: {exc}") from exc

    if receipt["status"] != 1:
        raise ChainUnavailableError(
            f"Blockchain transaction {tx_hash.hex()} was reverted."
        )
    return {
        "tx_hash": tx_hash.hex(),
        "block_number": receipt["blockNumber"],
    }


def _submit_contract_call(w3: Web3, function: Any, account: Any) -> dict[str, Any]:
    try:
        nonce = w3.eth.get_transaction_count(account.address)
        chain_id = w3.eth.chain_id
        gas_price = w3.eth.gas_price
        transaction = function.build_transaction(
            {
                "from": account.address,
                "nonce": nonce,
                "chainId": chain_id,
                "gasPrice": gas_price,
            }
        )
        transaction["gas"] = w3.eth.estimate_gas(transaction)
    except (Web3Exception, ValueError) as exc:
        raise ChainUnavailableError(
            f"Unable to prepare blockchain transaction: {exc}"
        ) from exc
    return _send_transaction(w3, transaction, account)


def mint_credits(
    to_address: str,
    amount: int,
    project_id: int,
    pact_score: float,
) -> dict[str, Any]:
    """Mint CCT base units and return its confirmed transaction metadata."""
    recipient = _validate_wallet_address(to_address, "recipient address")
    w3 = _build_web3()
    _require_connection(w3)
    account, _ = _issuer(w3)
    token = _contract(w3, "CarbonCreditToken.json", "CarbonCreditToken")
    try:
        pact_value = float(pact_score)
        if pact_value > 1:
            pact_value /= 100
        pact_score_bps = round(pact_value * 10000)
        if amount < 0 or project_id < 0 or not 0 <= pact_score_bps <= 10000:
            raise ValueError(
                "amount/project_id must be non-negative and pact_score must be 0-1 or 0-100"
            )
        function = token.functions.mint(
            recipient,
            amount,
            project_id,
            pact_score_bps,
        )
    except (TypeError, ValueError) as exc:
        raise ChainConfigurationError(f"Invalid mint parameters: {exc}") from exc
    return _submit_contract_call(w3, function, account)


def retire_credits(from_private_key: str, amount: int) -> dict[str, Any]:
    """Burn CCT from the account represented by ``from_private_key``."""
    w3 = _build_web3()
    _require_connection(w3)
    try:
        account = Account.from_key(from_private_key)
        if amount < 0:
            raise ValueError("amount must be non-negative")
    except (TypeError, ValueError) as exc:
        raise ChainConfigurationError(f"Invalid retire parameters: {exc}") from exc
    token = _contract(w3, "CarbonCreditToken.json", "CarbonCreditToken")
    return _submit_contract_call(w3, token.functions.retire(amount), account)


def retire_for(beneficiary_address: str, amount: int) -> dict[str, Any]:
    """Burn issuer-custodied CCT and attribute the retirement to a beneficiary."""
    beneficiary = _validate_wallet_address(beneficiary_address, "beneficiary address")
    w3 = _build_web3()
    _require_connection(w3)
    account, _ = _issuer(w3)
    token = _contract(w3, "CarbonCreditToken.json", "CarbonCreditToken")
    try:
        if amount <= 0:
            raise ValueError("amount must be positive")
    except (TypeError, ValueError) as exc:
        raise ChainConfigurationError(f"Invalid retire parameters: {exc}") from exc
    return _submit_contract_call(
        w3,
        token.functions.retireFor(beneficiary, amount),
        account,
    )


def get_token_balance(address: str) -> int:
    """Return the CCT balance held by ``address`` in token base units."""
    holder = _validate_wallet_address(address, "holder address")
    w3 = _build_web3()
    _require_connection(w3)
    token = _contract(w3, "CarbonCreditToken.json", "CarbonCreditToken")
    try:
        return int(token.functions.balanceOf(holder).call())
    except (Web3Exception, ValueError) as exc:
        raise ChainUnavailableError(f"Unable to read CCT balance: {exc}") from exc


def get_wallet_config() -> dict[str, Any]:
    """Network and token details a browser wallet needs to reach this chain."""
    w3 = _build_web3()
    _require_connection(w3)
    token = _contract(w3, "CarbonCreditToken.json", "CarbonCreditToken")
    try:
        chain_id = int(w3.eth.chain_id)
        decimals = int(token.functions.decimals().call())
        symbol = token.functions.symbol().call()
    except (Web3Exception, ValueError) as exc:
        raise ChainUnavailableError(f"Unable to read chain configuration: {exc}") from exc
    return {
        "chain_id": chain_id,
        "chain_id_hex": hex(chain_id),
        "chain_name": CHAIN_NAME,
        "rpc_url": CHAIN_PUBLIC_RPC_URL,
        "token_address": token.address,
        "symbol": symbol,
        "decimals": decimals,
    }


def transfer_credits(to_address: str, amount: int) -> dict[str, Any]:
    """Deliver issuer-custodied CCT to a holder's own wallet."""
    recipient = _validate_wallet_address(to_address, "recipient address")
    if not isinstance(amount, int) or amount <= 0:
        raise ChainConfigurationError("Invalid transfer parameters: amount must be positive")
    w3 = _build_web3()
    _require_connection(w3)
    account, _ = _issuer(w3)
    token = _contract(w3, "CarbonCreditToken.json", "CarbonCreditToken")
    return _submit_contract_call(
        w3,
        token.functions.transfer(recipient, amount),
        account,
    )


def fund_gas_if_needed(address: str) -> dict[str, Any] | None:
    """
    Send the wallet a little ETH for gas when it runs low (development only).

    A MetaMask account created for the demo starts with no ETH on the local
    Hardhat chain and cannot pay for its own retire() call without this.
    Returns the funding transaction, or None when nothing was sent.
    """
    if os.getenv("CARBONCHAIN_ENV", "development").lower() == "production":
        return None
    holder = _validate_wallet_address(address, "wallet address")
    w3 = _build_web3()
    _require_connection(w3)
    account, _ = _issuer(w3)
    try:
        if w3.eth.get_balance(holder) >= GAS_TOPUP_THRESHOLD_WEI:
            return None
        transaction = {
            "from": account.address,
            "to": holder,
            "value": GAS_TOPUP_AMOUNT_WEI,
            "nonce": w3.eth.get_transaction_count(account.address),
            "chainId": w3.eth.chain_id,
            "gasPrice": w3.eth.gas_price,
            "gas": 21000,
        }
    except (Web3Exception, ValueError) as exc:
        raise ChainUnavailableError(f"Unable to prepare gas top-up: {exc}") from exc
    return _send_transaction(w3, transaction, account)


def build_retire_calldata(amount: int) -> str:
    """ABI-encoded retire(amount) call data for a wallet to sign and send."""
    if not isinstance(amount, int) or amount <= 0:
        raise ChainConfigurationError("Invalid retire parameters: amount must be positive")
    token = _contract(Web3(), "CarbonCreditToken.json", "CarbonCreditToken")
    return token.encodeABI(fn_name="retire", args=[amount])


def get_token_address() -> str:
    """Checksum address of the deployed CarbonCreditToken (no RPC call)."""
    return _contract(Web3(), "CarbonCreditToken.json", "CarbonCreditToken").address


def verify_retire_transaction(
    tx_hash: str,
    expected_by: str,
    expected_amount: int,
) -> dict[str, Any]:
    """
    Confirm that ``tx_hash`` is a successful CarbonCreditToken.retire() call
    that burned exactly ``expected_amount`` CCT from ``expected_by``.
    """
    holder = _validate_wallet_address(expected_by, "beneficiary address")
    if not isinstance(tx_hash, str) or len(tx_hash) != 66 or not tx_hash.startswith("0x"):
        raise ChainVerificationError("Invalid transaction hash")
    w3 = _build_web3()
    _require_connection(w3)
    token = _contract(w3, "CarbonCreditToken.json", "CarbonCreditToken")
    try:
        receipt = w3.eth.get_transaction_receipt(tx_hash)
    except TransactionNotFound as exc:
        raise ChainVerificationError(
            "Transaction not found on chain yet. Wait for it to be mined and retry."
        ) from exc
    except (Web3Exception, ValueError) as exc:
        raise ChainUnavailableError(f"Unable to read transaction receipt: {exc}") from exc

    if receipt["status"] != 1:
        raise ChainVerificationError("Transaction was reverted on chain")
    if not receipt["to"] or Web3.to_checksum_address(receipt["to"]) != token.address:
        raise ChainVerificationError("Transaction was not sent to the CCT token contract")

    events = token.events.CreditRetired().process_receipt(receipt, errors=DISCARD)
    for event in events:
        if (
            Web3.to_checksum_address(event["args"]["by"]) == holder
            and int(event["args"]["amount"]) == expected_amount
        ):
            return {
                "tx_hash": receipt["transactionHash"].hex(),
                "block_number": receipt["blockNumber"],
            }
    raise ChainVerificationError(
        f"Transaction did not retire {expected_amount} CCT from {holder}"
    )


def record_trade(
    trader_address: str,
    trade_type: str,
    amount: int,
    price_wei: int,
) -> dict[str, Any]:
    """Append a trade record to the on-chain registry."""
    trader = _validate_wallet_address(trader_address, "trader address")
    w3 = _build_web3()
    _require_connection(w3)
    account, _ = _issuer(w3)
    registry = _contract(w3, "CarbonRegistry.json", "CarbonRegistry")
    try:
        if amount < 0 or price_wei < 0:
            raise ValueError("amount and price_wei must be non-negative")
    except (TypeError, ValueError) as exc:
        raise ChainConfigurationError(f"Invalid trade parameters: {exc}") from exc
    next_trade_id = registry.functions.tradeRecordCount().call() + 1
    return _submit_contract_call(
        w3,
        registry.functions.recordTrade(
            next_trade_id,
            trader,
            trade_type,
            amount,
            price_wei,
        ),
        account,
    )


def record_lease_milestone(
    contract_id: int,
    milestone: str,
    actor_address: str,
) -> dict[str, Any]:
    """Append a lease milestone to the on-chain registry."""
    actor = _validate_wallet_address(actor_address, "actor address")
    w3 = _build_web3()
    _require_connection(w3)
    account, _ = _issuer(w3)
    registry = _contract(w3, "CarbonRegistry.json", "CarbonRegistry")
    try:
        if contract_id < 0:
            raise ValueError("contract_id must be non-negative")
        if milestone not in LEASE_MILESTONES:
            raise ValueError(
                f"milestone must be one of {sorted(LEASE_MILESTONES)}"
            )
    except (TypeError, ValueError) as exc:
        raise ChainConfigurationError(
            f"Invalid lease milestone parameters: {exc}"
        ) from exc
    return _submit_contract_call(
        w3,
        registry.functions.recordLeaseMilestone(contract_id, milestone, actor),
        account,
    )


def get_recent_lease_milestone_events(
    limit: int = 20,
    contract_id: int | None = None,
) -> list[dict[str, Any]]:
    """Return lease lifecycle events, optionally limited to one contract."""
    if limit <= 0:
        return []
    if contract_id is not None and contract_id < 0:
        raise ChainConfigurationError("contract_id must be non-negative")
    w3 = _build_web3()
    _require_connection(w3)
    registry = _contract(w3, "CarbonRegistry.json", "CarbonRegistry")
    try:
        events = registry.events.LeaseMilestone.get_logs(fromBlock=0)
    except (Web3Exception, ValueError) as exc:
        raise ChainUnavailableError(
            f"Unable to read lease milestone events: {exc}"
        ) from exc
    results = []
    for event in events[::-1]:
        args = event["args"]
        if contract_id is not None and args["contractId"] != contract_id:
            continue
        block_number = event["blockNumber"]
        results.append(
            {
                "event_type": "LeaseMilestone",
                "block_number": block_number,
                "tx_hash": event["transactionHash"].hex(),
                "contract_id": args["contractId"],
                "milestone": args["milestone"],
                "actor": args["actor"],
                "timestamp": _event_timestamp(w3, block_number),
            }
        )
        if len(results) >= limit:
            break
    return results


def _event_timestamp(w3: Web3, block_number: int) -> str:
    block = w3.eth.get_block(block_number)
    return datetime.fromtimestamp(
        block["timestamp"], tz=timezone.utc
    ).isoformat()


def get_recent_mint_events(limit: int = 10) -> list[dict[str, Any]]:
    """Return the newest CCT mint events from the deployed token contract."""
    if limit <= 0:
        return []
    w3 = _build_web3()
    _require_connection(w3)
    token = _contract(w3, "CarbonCreditToken.json", "CarbonCreditToken")
    try:
        events = token.events.CreditMinted.get_logs(fromBlock=0)
    except (Web3Exception, ValueError) as exc:
        raise ChainUnavailableError(f"Unable to read mint events: {exc}") from exc
    results = []
    for event in events[-max(limit, 0):][::-1]:
        args = event["args"]
        block_number = event["blockNumber"]
        results.append(
            {
                "event_type": "CreditMinted",
                "block_number": block_number,
                "tx_hash": event["transactionHash"].hex(),
                "to_address": args["to"],
                "amount": args["amount"],
                "project_id": args["projectId"],
                "pact_score_bps": args["pactScoreBps"],
                "timestamp": _event_timestamp(w3, block_number),
            }
        )
    return results


def get_recent_trade_events(limit: int = 10) -> list[dict[str, Any]]:
    """Return the newest trade audit events from the registry contract."""
    if limit <= 0:
        return []
    w3 = _build_web3()
    _require_connection(w3)
    registry = _contract(w3, "CarbonRegistry.json", "CarbonRegistry")
    try:
        events = registry.events.TradeRecorded.get_logs(fromBlock=0)
    except (Web3Exception, ValueError) as exc:
        raise ChainUnavailableError(f"Unable to read trade events: {exc}") from exc
    results = []
    for event in events[-max(limit, 0):][::-1]:
        args = event["args"]
        block_number = event["blockNumber"]
        results.append(
            {
                "event_type": "TradeRecorded",
                "block_number": block_number,
                "tx_hash": event["transactionHash"].hex(),
                "trade_id": args["tradeId"],
                "trader": args["trader"],
                "trade_type": args["tradeType"],
                "amount": args["amount"],
                "price_wei": args["priceWei"],
                "timestamp": _event_timestamp(w3, block_number),
            }
        )
    return results


def get_token_supply() -> dict[str, int]:
    """Return circulating, retired and originally-minted CCT totals.

    ``retire``/``retireFor`` burn the units, so ``totalSupply`` is already net
    of retirements — the retired figure is summed from the CreditRetired logs.
    """
    w3 = _build_web3()
    _require_connection(w3)
    token = _contract(w3, "CarbonCreditToken.json", "CarbonCreditToken")
    try:
        circulating = int(token.functions.totalSupply().call())
        retired = sum(
            int(event["args"]["amount"])
            for event in token.events.CreditRetired.get_logs(fromBlock=0)
        )
    except (Web3Exception, ValueError) as exc:
        raise ChainUnavailableError(f"Unable to read token supply: {exc}") from exc
    return {
        "circulating": circulating,
        "retired": retired,
        "total_minted": circulating + retired,
    }


def get_recent_retire_events(limit: int = 10) -> list[dict[str, Any]]:
    """Return the newest CCT retirement events from the deployed token contract."""
    if limit <= 0:
        return []
    w3 = _build_web3()
    _require_connection(w3)
    token = _contract(w3, "CarbonCreditToken.json", "CarbonCreditToken")
    try:
        events = token.events.CreditRetired.get_logs(fromBlock=0)
    except (Web3Exception, ValueError) as exc:
        raise ChainUnavailableError(f"Unable to read retirement events: {exc}") from exc
    results = []
    for event in events[-max(limit, 0):][::-1]:
        args = event["args"]
        block_number = event["blockNumber"]
        results.append(
            {
                "event_type": "CreditRetired",
                "block_number": block_number,
                "tx_hash": event["transactionHash"].hex(),
                "by": args["by"],
                "amount": args["amount"],
                "timestamp": _event_timestamp(w3, block_number),
            }
        )
    return results


def chain_is_reachable() -> bool:
    """Return whether the configured RPC responds to a connectivity check."""
    try:
        return _build_web3().is_connected()
    except Exception:
        return False


def get_chain_status() -> dict[str, Any]:
    """Return connectivity and latest-block information for the configured RPC."""
    w3 = _build_web3()
    _require_connection(w3)
    try:
        return {
            "connected": True,
            "network": w3.net.version,
            "latest_block": w3.eth.block_number,
        }
    except Web3Exception as exc:
        raise ChainUnavailableError(
            f"Unable to read blockchain status: {exc}"
        ) from exc
