from datetime import datetime, timedelta

from eth_account import Account
from eth_account.messages import encode_defunct

from models.user import User


def _sign(account, message):
    signature = account.sign_message(encode_defunct(text=message)).signature.hex()
    return signature if signature.startswith("0x") else f"0x{signature}"


def _link(client, headers, account, signer=None):
    nonce = client.get("/api/auth/wallet/nonce", headers=headers)
    assert nonce.status_code == 200
    return client.post(
        "/api/auth/wallet/verify",
        headers=headers,
        json={
            "address": account.address,
            "signature": _sign(signer or account, nonce.json()["message"]),
        },
    )


def test_signed_nonce_links_a_verified_wallet(client, auth_headers):
    account = Account.create()
    headers = auth_headers("company")

    linked = _link(client, headers, account)

    assert linked.status_code == 200
    assert linked.json()["wallet_address"] == account.address
    me = client.get("/api/auth/me", headers=headers).json()
    assert me["wallet_address"] == account.address
    assert me["wallet_verified"] is True


def test_signature_from_another_key_is_rejected(client, auth_headers):
    linked = _link(client, auth_headers("company"), Account.create(), signer=Account.create())

    assert linked.status_code == 400
    me = client.get("/api/auth/me", headers=auth_headers("company")).json()
    assert me["wallet_verified"] is False


def test_nonce_cannot_be_replayed(client, auth_headers):
    account = Account.create()
    headers = auth_headers("landowner")
    message = client.get("/api/auth/wallet/nonce", headers=headers).json()["message"]
    body = {"address": account.address, "signature": _sign(account, message)}

    assert client.post("/api/auth/wallet/verify", headers=headers, json=body).status_code == 200
    replay = client.post("/api/auth/wallet/verify", headers=headers, json=body)
    assert replay.status_code == 400


def test_expired_nonce_is_rejected(client, auth_headers, db_session, users):
    account = Account.create()
    headers = auth_headers("company")
    message = client.get("/api/auth/wallet/nonce", headers=headers).json()["message"]
    user = db_session.query(User).get(users["company"].id)
    user.wallet_nonce_expires_at = datetime.utcnow() - timedelta(seconds=1)
    db_session.commit()

    expired = client.post(
        "/api/auth/wallet/verify",
        headers=headers,
        json={"address": account.address, "signature": _sign(account, message)},
    )
    assert expired.status_code == 400


def test_wallet_cannot_be_linked_to_two_accounts(client, auth_headers):
    account = Account.create()
    assert _link(client, auth_headers("company"), account).status_code == 200

    second = _link(client, auth_headers("landowner"), account)
    assert second.status_code == 409


def test_typed_wallet_address_clears_verification(client, auth_headers):
    headers = auth_headers("company")
    assert _link(client, headers, Account.create()).status_code == 200

    typed = client.patch(
        "/api/company/wallet",
        headers=headers,
        json={"wallet_address": "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC"},
    )

    assert typed.status_code == 200
    assert typed.json()["wallet_verified"] is False
    assert client.get("/api/company/wallet", headers=headers).json()["wallet_verified"] is False


def test_unlinking_removes_the_wallet(client, auth_headers):
    headers = auth_headers("company")
    assert _link(client, headers, Account.create()).status_code == 200

    assert client.delete("/api/auth/wallet", headers=headers).status_code == 200
    me = client.get("/api/auth/me", headers=headers).json()
    assert me["wallet_address"] is None
    assert me["wallet_verified"] is False


def test_wallet_routes_require_sign_in(client):
    assert client.get("/api/auth/wallet/nonce").status_code == 401
    assert client.get("/api/auth/wallet/balance").status_code == 401
