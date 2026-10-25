from datetime import datetime

import pytest

from models.credit_issuance import CreditIssuance
from models.credit_retirement import CreditRetirement
from models.land_listing import LandListing
from models.lease_contract import LeaseContract
from services import blockchain
from services.retirement_service import (
    awaiting_issuance_for_company,
    retirable_for_company,
    retired_total_for_listing,
    validate_retirement,
)

ISSUER = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266"


def _entitled_company(db, users, *, issued=500.0, payment_status="PAID", status="ISSUED"):
    """Build the full landowner -> issued credits -> paid company lease chain."""
    listing = LandListing(
        owner_user_id=users["landowner"].id,
        title="Thane mangroves",
        location_label="Thane",
        lat=19.2,
        lon=72.97,
        area_ha=12.0,
        lease_duration_years=20,
        lease_type="land_lease",
        available=True,
        status="active",
    )
    db.add(listing)
    db.flush()

    issuance = CreditIssuance(
        listing_id=listing.id,
        owner_user_id=users["landowner"].id,
        registry="VERRA",
        methodology="VM0033",
        status=status,
        verified_annual_tco2e=issued,
        issued_total_tco2e=issued,
        registry_serial_number="CC-TRACK-VCS-IN-MH-00001-2026",
        issued_at=datetime.utcnow(),
    )
    contract = LeaseContract(
        inquiry_id=1,
        listing_id=listing.id,
        landowner_user_id=users["landowner"].id,
        company_user_id=users["company"].id,
        lease_years=20,
        area_ha=12.0,
        annual_lease_inr=60000.0,
        total_lease_inr=1200000.0,
        status="COMPLETED",
        payment_status=payment_status,
    )
    db.add(issuance)
    db.add(contract)
    db.commit()
    return listing, issuance, contract


def _stub_chain(monkeypatch, tx_hash="0xabc", block_number=1):
    monkeypatch.setattr(blockchain, "get_issuer_address", lambda: ISSUER)
    monkeypatch.setattr(
        blockchain,
        "retire_for",
        lambda *args, **kwargs: {"tx_hash": tx_hash, "block_number": block_number},
    )


# ── entitlement and pool maths (no client) ────────────────────────────────


def test_paid_lease_on_issued_listing_is_retirable(db_session, users):
    listing, _, _ = _entitled_company(db_session, users)

    entries = retirable_for_company(db_session, users["company"].id)

    assert len(entries) == 1
    assert entries[0]["listing_id"] == listing.id
    assert entries[0]["issued_total_tco2e"] == 500.0
    assert entries[0]["retired_tco2e"] == 0.0
    assert entries[0]["remaining_tco2e"] == 500.0


def test_unpaid_lease_is_not_retirable(db_session, users):
    _entitled_company(db_session, users, payment_status="UNPAID")

    assert retirable_for_company(db_session, users["company"].id) == []


def test_lease_without_issued_credits_is_not_retirable(db_session, users):
    _entitled_company(db_session, users, status="VERIFIED")

    assert retirable_for_company(db_session, users["company"].id) == []


def test_paid_lease_without_issued_credits_is_awaiting_issuance(db_session, users):
    listing, _, _ = _entitled_company(db_session, users, status="VERIFIED")

    awaiting = awaiting_issuance_for_company(db_session, users["company"].id)

    assert len(awaiting) == 1
    assert awaiting[0]["listing_id"] == listing.id
    assert awaiting[0]["issuance_status"] == "VERIFIED"


def test_issued_lease_is_not_awaiting_issuance(db_session, users):
    _entitled_company(db_session, users)

    assert awaiting_issuance_for_company(db_session, users["company"].id) == []


def test_unpaid_lease_is_not_awaiting_issuance(db_session, users):
    _entitled_company(db_session, users, status="VERIFIED", payment_status="UNPAID")

    assert awaiting_issuance_for_company(db_session, users["company"].id) == []


def test_remaining_pool_shrinks_as_credits_are_retired(db_session, users):
    listing, issuance, contract = _entitled_company(db_session, users)
    db_session.add(
        CreditRetirement(
            issuance_id=issuance.id,
            listing_id=listing.id,
            contract_id=contract.id,
            company_user_id=users["company"].id,
            amount_tco2e=120.0,
            beneficiary_name="Tata Steel",
            status="RETIRED",
        )
    )
    db_session.commit()

    assert retired_total_for_listing(db_session, listing.id) == 120.0
    entries = retirable_for_company(db_session, users["company"].id)
    assert entries[0]["remaining_tco2e"] == 380.0


def test_failed_retirements_do_not_consume_the_pool(db_session, users):
    listing, issuance, contract = _entitled_company(db_session, users)
    db_session.add(
        CreditRetirement(
            issuance_id=issuance.id,
            listing_id=listing.id,
            contract_id=contract.id,
            company_user_id=users["company"].id,
            amount_tco2e=90.0,
            beneficiary_name="Tata Steel",
            status="FAILED",
        )
    )
    db_session.commit()

    assert retired_total_for_listing(db_session, listing.id) == 0.0


def test_validate_retirement_rejects_overdraw_and_bad_amounts(db_session, users):
    listing, _, _ = _entitled_company(db_session, users, issued=100.0)

    with pytest.raises(ValueError, match="Only 100.0 tCO2e remain"):
        validate_retirement(db_session, users["company"].id, listing.id, 101.0)

    with pytest.raises(ValueError, match="greater than zero"):
        validate_retirement(db_session, users["company"].id, listing.id, 0)

    with pytest.raises(ValueError, match="No retirable credits"):
        validate_retirement(db_session, users["company"].id, listing.id + 999, 10.0)


# ── API routes ────────────────────────────────────────────────────────────


def test_company_can_retire_credits_end_to_end(
    client, auth_headers, db_session, users, monkeypatch
):
    listing, _, _ = _entitled_company(db_session, users)
    _stub_chain(monkeypatch, tx_hash="0xdeadbeef", block_number=12)

    response = client.post(
        "/api/company/retirements",
        headers=auth_headers("company"),
        json={
            "listing_id": listing.id,
            "amount_tco2e": 150,
            "beneficiary_name": "Tata Steel Ltd",
            "reason": "FY26 scope 1 offset claim",
        },
    )

    assert response.status_code == 201, response.json()
    body = response.json()
    assert body["status"] == "RETIRED"
    assert body["amount_tco2e"] == 150
    assert body["tx_hash"] == "0xdeadbeef"
    assert body["block_number"] == 12
    assert body["certificate_id"] == "RET-IN-MH-00001-%d" % datetime.utcnow().year
    assert body["registry_serial_number"] == "CC-TRACK-VCS-IN-MH-00001-2026"

    remaining = client.get("/api/company/retirable", headers=auth_headers("company"))
    assert remaining.json()["retirable"][0]["remaining_tco2e"] == 350.0


def test_retirement_rolls_back_when_the_chain_is_unavailable(
    client, auth_headers, db_session, users, monkeypatch
):
    listing, _, _ = _entitled_company(db_session, users)
    monkeypatch.setattr(blockchain, "get_issuer_address", lambda: ISSUER)

    def fail(*args, **kwargs):
        raise blockchain.ChainUnavailableError("RPC unavailable")

    monkeypatch.setattr(blockchain, "retire_for", fail)

    response = client.post(
        "/api/company/retirements",
        headers=auth_headers("company"),
        json={
            "listing_id": listing.id,
            "amount_tco2e": 10,
            "beneficiary_name": "Tata Steel Ltd",
        },
    )

    assert response.status_code == 502
    db_session.expire_all()
    assert db_session.query(CreditRetirement).count() == 0
    entries = retirable_for_company(db_session, users["company"].id)
    assert entries[0]["remaining_tco2e"] == 500.0


def test_cannot_retire_more_than_remaining(
    client, auth_headers, db_session, users, monkeypatch
):
    listing, _, _ = _entitled_company(db_session, users, issued=50.0)
    _stub_chain(monkeypatch)

    response = client.post(
        "/api/company/retirements",
        headers=auth_headers("company"),
        json={
            "listing_id": listing.id,
            "amount_tco2e": 60,
            "beneficiary_name": "Tata Steel Ltd",
        },
    )

    assert response.status_code == 400
    assert "remain" in response.json()["detail"]
    assert db_session.query(CreditRetirement).count() == 0


def test_retirement_certificate_is_publicly_verifiable(
    client, auth_headers, db_session, users, monkeypatch
):
    listing, _, _ = _entitled_company(db_session, users)
    _stub_chain(monkeypatch, tx_hash="0xfeed", block_number=3)

    created = client.post(
        "/api/company/retirements",
        headers=auth_headers("company"),
        json={
            "listing_id": listing.id,
            "amount_tco2e": 25,
            "beneficiary_name": "Tata Steel Ltd",
        },
    )
    certificate_id = created.json()["certificate_id"]

    # No Authorization header - the registry lookup is public.
    public = client.get(f"/api/registry/retirements/{certificate_id}")
    assert public.status_code == 200
    assert public.json()["beneficiary_name"] == "Tata Steel Ltd"
    assert public.json()["amount_tco2e"] == 25
    assert public.json()["tx_hash"] == "0xfeed"

    assert client.get("/api/registry/retirements/RET-DOES-NOT-EXIST").status_code == 404


def test_serial_lookup_reports_retired_and_remaining(
    client, auth_headers, db_session, users, monkeypatch
):
    listing, issuance, _ = _entitled_company(db_session, users)
    _stub_chain(monkeypatch)

    client.post(
        "/api/company/retirements",
        headers=auth_headers("company"),
        json={
            "listing_id": listing.id,
            "amount_tco2e": 200,
            "beneficiary_name": "Tata Steel Ltd",
        },
    )

    lookup = client.get(f"/api/registry/credits/{issuance.registry_serial_number}")
    assert lookup.status_code == 200
    assert lookup.json()["issued_total_tco2e"] == 500.0
    assert lookup.json()["retired_tco2e"] == 200.0
    assert lookup.json()["remaining_tco2e"] == 300.0


def test_admin_sees_every_retirement(
    client, auth_headers, db_session, users, monkeypatch
):
    listing, _, _ = _entitled_company(db_session, users)
    _stub_chain(monkeypatch)
    client.post(
        "/api/company/retirements",
        headers=auth_headers("company"),
        json={
            "listing_id": listing.id,
            "amount_tco2e": 40,
            "beneficiary_name": "Tata Steel Ltd",
        },
    )

    response = client.get("/api/admin/retirements", headers=auth_headers("admin"))
    assert response.status_code == 200
    assert response.json()["count"] == 1
    assert response.json()["total_retired_tco2e"] == 40.0


def test_retirement_routes_enforce_company_role(client, auth_headers):
    assert client.get("/api/company/retirable").status_code == 401
    assert (
        client.get("/api/company/retirable", headers=auth_headers("landowner")).status_code
        == 403
    )
    assert (
        client.get("/api/company/retirements", headers=auth_headers("admin")).status_code
        == 403
    )
    assert (
        client.get("/api/admin/retirements", headers=auth_headers("company")).status_code
        == 403
    )


def test_company_wallet_drives_on_chain_attribution(
    client, auth_headers, db_session, users, monkeypatch
):
    """Without a wallet the beneficiary falls back to the issuer, which is the
    whole reason CarbonCreditToken.retireFor() takes a beneficiary."""
    listing, _, _ = _entitled_company(db_session, users)
    _stub_chain(monkeypatch)

    before = client.get("/api/company/wallet", headers=auth_headers("company"))
    assert before.json()["using_fallback"] is True
    assert before.json()["issuer_fallback"] == ISSUER

    company_wallet = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC"
    saved = client.patch(
        "/api/company/wallet",
        headers=auth_headers("company"),
        json={"wallet_address": company_wallet},
    )
    assert saved.status_code == 200
    assert saved.json()["wallet_address"] == company_wallet

    retired = client.post(
        "/api/company/retirements",
        headers=auth_headers("company"),
        json={
            "listing_id": listing.id,
            "amount_tco2e": 10,
            "beneficiary_name": "Tata Steel Ltd",
        },
    )
    assert retired.status_code == 201
    assert retired.json()["beneficiary_address"] == company_wallet


def test_wallet_address_must_be_a_valid_address(client, auth_headers):
    bad = client.patch(
        "/api/company/wallet",
        headers=auth_headers("company"),
        json={"wallet_address": "0xnot-an-address"},
    )
    assert bad.status_code == 422


# ── self-custody (MetaMask) retirement ────────────────────────────────────

COMPANY_WALLET = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8"
RETIRE_TX = "0x" + "ab" * 32


def _verify_company_wallet(db, users, address=COMPANY_WALLET):
    users["company"].wallet_address = address
    users["company"].wallet_verified_at = datetime.utcnow()
    db.commit()


def _stub_wallet_chain(monkeypatch, verify=None):
    calls = {"transfer": [], "verify": []}

    def transfer(to, amount):
        calls["transfer"].append((to, amount))
        return {"tx_hash": "0xdelivery", "block_number": 5}

    def default_verify(tx_hash, by, amount):
        calls["verify"].append((tx_hash, by, amount))
        return {"tx_hash": tx_hash, "block_number": 6}

    monkeypatch.setattr(blockchain, "get_issuer_address", lambda: ISSUER)
    monkeypatch.setattr(blockchain, "fund_gas_if_needed", lambda address: None)
    monkeypatch.setattr(blockchain, "transfer_credits", transfer)
    monkeypatch.setattr(blockchain, "verify_retire_transaction", verify or default_verify)
    return calls


def _self_custody_retire(client, auth_headers, listing_id, amount=25):
    return client.post(
        "/api/company/retirements",
        headers=auth_headers("company"),
        json={
            "listing_id": listing_id,
            "amount_tco2e": amount,
            "beneficiary_name": "Tata Steel Ltd",
            "self_custody": True,
        },
    )


def test_self_custody_delivers_then_confirms_wallet_burn(
    client, auth_headers, db_session, users, monkeypatch
):
    listing, _, _ = _entitled_company(db_session, users)
    _verify_company_wallet(db_session, users)
    calls = _stub_wallet_chain(monkeypatch)

    pending = _self_custody_retire(client, auth_headers, listing.id)

    assert pending.status_code == 201
    body = pending.json()
    assert body["status"] == "PENDING"
    assert body["custody_mode"] == "WALLET"
    assert body["delivery_tx_hash"] == "0xdelivery"
    assert calls["transfer"] == [(COMPANY_WALLET, 25)]
    action = body["wallet_action"]
    assert action["from"] == COMPANY_WALLET
    assert action["amount_cct"] == 25
    # retire(uint256) selector followed by the 32-byte amount
    assert action["data"] == "0x3790cf57" + f"{25:064x}"
    # The pending record already reserves headroom against double claims.
    remaining = client.get("/api/company/retirable", headers=auth_headers("company"))
    assert remaining.json()["retirable"][0]["remaining_tco2e"] == 475.0

    confirmed = client.post(
        f"/api/company/retirements/{body['id']}/confirm",
        headers=auth_headers("company"),
        json={"tx_hash": RETIRE_TX},
    )

    assert confirmed.status_code == 200
    assert confirmed.json()["status"] == "RETIRED"
    assert confirmed.json()["tx_hash"] == RETIRE_TX
    assert calls["verify"] == [(RETIRE_TX, COMPANY_WALLET, 25)]


def test_self_custody_requires_a_verified_wallet(
    client, auth_headers, db_session, users, monkeypatch
):
    listing, _, _ = _entitled_company(db_session, users)
    users["company"].wallet_address = COMPANY_WALLET  # typed in, never verified
    db_session.commit()
    calls = _stub_wallet_chain(monkeypatch)

    response = _self_custody_retire(client, auth_headers, listing.id)

    assert response.status_code == 400
    assert calls["transfer"] == []
    assert db_session.query(CreditRetirement).count() == 0


def test_failed_delivery_rolls_back_the_pending_retirement(
    client, auth_headers, db_session, users, monkeypatch
):
    listing, _, _ = _entitled_company(db_session, users)
    _verify_company_wallet(db_session, users)
    _stub_wallet_chain(monkeypatch)

    def chain_down(to, amount):
        raise blockchain.ChainUnavailableError("node offline")

    monkeypatch.setattr(blockchain, "transfer_credits", chain_down)

    response = _self_custody_retire(client, auth_headers, listing.id)

    assert response.status_code == 502
    assert db_session.query(CreditRetirement).count() == 0


def test_unverified_burn_keeps_the_retirement_pending(
    client, auth_headers, db_session, users, monkeypatch
):
    listing, _, _ = _entitled_company(db_session, users)
    _verify_company_wallet(db_session, users)

    def reject(tx_hash, by, amount):
        raise blockchain.ChainVerificationError("Transaction did not retire 25 CCT")

    _stub_wallet_chain(monkeypatch, verify=reject)
    rec_id = _self_custody_retire(client, auth_headers, listing.id).json()["id"]

    response = client.post(
        f"/api/company/retirements/{rec_id}/confirm",
        headers=auth_headers("company"),
        json={"tx_hash": RETIRE_TX},
    )

    assert response.status_code == 400
    rec = db_session.query(CreditRetirement).get(rec_id)
    db_session.refresh(rec)
    assert rec.status == "PENDING"
    assert rec.tx_hash is None


def test_one_burn_cannot_confirm_two_retirements(
    client, auth_headers, db_session, users, monkeypatch
):
    listing, _, _ = _entitled_company(db_session, users)
    _verify_company_wallet(db_session, users)
    _stub_wallet_chain(monkeypatch)
    first = _self_custody_retire(client, auth_headers, listing.id).json()["id"]
    second = _self_custody_retire(client, auth_headers, listing.id).json()["id"]

    ok = client.post(
        f"/api/company/retirements/{first}/confirm",
        headers=auth_headers("company"),
        json={"tx_hash": RETIRE_TX},
    )
    reused = client.post(
        f"/api/company/retirements/{second}/confirm",
        headers=auth_headers("company"),
        json={"tx_hash": RETIRE_TX},
    )

    assert ok.status_code == 200
    assert reused.status_code == 400


def test_custodial_retirement_cannot_be_wallet_confirmed(
    client, auth_headers, db_session, users, monkeypatch
):
    listing, _, _ = _entitled_company(db_session, users)
    _stub_chain(monkeypatch)
    _stub_wallet_chain(monkeypatch)
    rec_id = client.post(
        "/api/company/retirements",
        headers=auth_headers("company"),
        json={"listing_id": listing.id, "amount_tco2e": 10, "beneficiary_name": "Tata Steel"},
    ).json()["id"]

    response = client.post(
        f"/api/company/retirements/{rec_id}/confirm",
        headers=auth_headers("company"),
        json={"tx_hash": RETIRE_TX},
    )

    assert response.status_code == 400


def test_only_the_owning_company_can_confirm(
    client, auth_headers, db_session, users, monkeypatch
):
    listing, _, _ = _entitled_company(db_session, users)
    _verify_company_wallet(db_session, users)
    _stub_wallet_chain(monkeypatch)
    rec_id = _self_custody_retire(client, auth_headers, listing.id).json()["id"]

    for role in ("landowner", "admin"):
        response = client.post(
            f"/api/company/retirements/{rec_id}/confirm",
            headers=auth_headers(role),
            json={"tx_hash": RETIRE_TX},
        )
        assert response.status_code == 403
