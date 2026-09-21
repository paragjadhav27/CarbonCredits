from models.land_listing import LandListing
from models.lease_contract import LeaseContract
from models.lease_inquiry import LeaseInquiry
from services import blockchain


def _listing_and_inquiry(db, users):
    listing = LandListing(
        owner_user_id=users["landowner"].id,
        title="Test woodland",
        location_label="Mumbai",
        lat=19.076,
        lon=72.877,
        area_ha=1.0,
        lease_duration_years=10,
        lease_type="fixed",
        available=True,
        status="active",
    )
    db.add(listing)
    db.flush()
    inquiry = LeaseInquiry(
        listing_id=listing.id,
        company_user_id=users["company"].id,
        message="Lease this land",
        proposed_lease_years=5,
        status="SUBMITTED",
    )
    db.add(inquiry)
    db.commit()
    return listing, inquiry


def test_lease_acceptance_rolls_back_when_blockchain_fails(
    client, auth_headers, db_session, users, monkeypatch
):
    _, inquiry = _listing_and_inquiry(db_session, users)

    def fail(*args, **kwargs):
        raise blockchain.ChainUnavailableError("RPC unavailable")

    monkeypatch.setattr(blockchain, "record_lease_milestone", fail)
    response = client.patch(
        f"/api/landowner/inquiries/{inquiry.id}",
        json={"status": "ACCEPTED", "landowner_response": "Accepted"},
        headers=auth_headers("landowner"),
    )
    assert response.status_code == 502
    db_session.expire_all()
    assert db_session.query(LeaseInquiry).get(inquiry.id).status == "SUBMITTED"
    assert db_session.query(LeaseContract).count() == 0


def test_lease_signing_and_payment_follow_state_transitions(
    client, auth_headers, db_session, users, monkeypatch
):
    listing, inquiry = _listing_and_inquiry(db_session, users)
    monkeypatch.setattr(
        blockchain,
        "record_lease_milestone",
        lambda *args, **kwargs: {"tx_hash": "0xabc", "block_number": 1},
    )
    accepted = client.patch(
        f"/api/landowner/inquiries/{inquiry.id}",
        json={"status": "ACCEPTED", "landowner_response": "Accepted"},
        headers=auth_headers("landowner"),
    )
    assert accepted.status_code == 200
    contract_id = accepted.json()["contract"]["contract_id"]

    owner_signed = client.post(
        f"/api/landowner/contracts/{contract_id}/sign",
        json={"typed_name": "Owner"},
        headers=auth_headers("landowner"),
    )
    assert owner_signed.status_code == 200
    assert owner_signed.json()["status"] == "PARTIALLY_SIGNED"

    company_signed = client.post(
        f"/api/company/contracts/{contract_id}/sign",
        json={"typed_name": "Company"},
        headers=auth_headers("company"),
    )
    assert company_signed.status_code == 200
    assert company_signed.json()["status"] == "SIGNED"

    paid = client.post(
        f"/api/company/contracts/{contract_id}/pay",
        json={"reference": "PAY-1", "amount_inr": listing.area_ha * 5000 * 5},
        headers=auth_headers("company"),
    )
    assert paid.status_code == 200
    assert paid.json()["status"] == "COMPLETED"
