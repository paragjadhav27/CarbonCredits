from datetime import datetime
from pathlib import Path



from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse

from sqlalchemy.orm import Session



from database import get_db

from models.kyc import KYCRecord

from models.land_listing import LandListing

from models.land_parcel import LandParcel

from models.lease_inquiry import LeaseInquiry

from models.user import User

from schemas.auth import (
    LeaseInquiryCreate,
    ContractSign,
    PaymentRecord,
    MessageCreate,
    RetirementConfirm,
    RetirementCreate,
    WalletUpdate,
)
from services.auth import require_roles
from models.lease_contract import LeaseContract
from models.inquiry_message import InquiryMessage
from services.contract_service import contract_to_dict, generate_contract_pdf
from services import blockchain
from services.issuance_service import issuance_summary, latest_issuance_for_listing
from models.credit_retirement import CreditRetirement
from services.retirement_service import (
    awaiting_issuance_for_company,
    generate_certificate_id,
    generate_retirement_certificate,
    retirable_for_company,
    retirement_to_dict,
    validate_retirement,
)



router = APIRouter(prefix="/api/company", tags=["Company"])



require_company = require_roles("company")





@router.get("/available-landowners")

def available_landowners(

    user: User = Depends(require_company),

    db: Session = Depends(get_db),

):

    verified_user_ids = [

        k.user_id

        for k in db.query(KYCRecord).filter(KYCRecord.status == "VERIFIED").all()

    ]

    if not verified_user_ids:

        return {"count": 0, "landowners": [], "note": "No KYC-verified landowners available yet"}



    listings = (

        db.query(LandListing)

        .filter(

            LandListing.owner_user_id.in_(verified_user_ids),

            LandListing.available == True,

            LandListing.status == "active",

        )

        .order_by(LandListing.created_at.desc())

        .all()

    )



    results = []

    for listing in listings:

        owner = db.query(User).filter(User.id == listing.owner_user_id).first()

        kyc = db.query(KYCRecord).filter(KYCRecord.user_id == listing.owner_user_id).first()

        parcel = db.query(LandParcel).filter(LandParcel.id == listing.parcel_id).first() if listing.parcel_id else None

        results.append({

            "listing_id": listing.id,

            "owner": {

                "id": owner.id if owner else listing.owner_user_id,

                "full_name": owner.full_name if owner else "Unknown",

                "organization": owner.organization if owner else None,

                "phone": owner.phone if owner else None,

                "kyc_status": kyc.status if kyc else "UNKNOWN",

                "kyc_verified_at": kyc.reviewed_at.isoformat() if kyc and kyc.reviewed_at else None,

            },

            "land": {

                "title": listing.title,

                "location_label": listing.location_label,

                "lat": listing.lat,

                "lon": listing.lon,

                "area_ha": listing.area_ha,

                "survey_number": parcel.survey_number if parcel else None,

                "plot_number": parcel.plot_number if parcel else None,

                "village": parcel.village if parcel else None,

                "land_verified": parcel.verification_status == "VERIFIED" if parcel else False,

            },

            "lease": {

                "duration_years": listing.lease_duration_years,

                "type": listing.lease_type,

            },

            "carbon_potential": {

                "estimated_annual_credits_tco2": listing.estimated_annual_credits_tco2,

                "estimated_total_credits_tco2": listing.estimated_total_credits_tco2,

                "preliminary_only": listing.preliminary_only,

                "disclaimer": (
                    "Verified registry-issued credits"
                    if not listing.preliminary_only
                    else "Preliminary net creditable estimate — not verified issued credits"
                ),

            },

            "issuance": issuance_summary(latest_issuance_for_listing(db, listing.id)),

            "notes": listing.notes,

        })



    return {"count": len(results), "landowners": results}





@router.get("/listings/{listing_id}")

def listing_detail(

    listing_id: int,

    user: User = Depends(require_company),

    db: Session = Depends(get_db),

):

    listing = db.query(LandListing).filter(LandListing.id == listing_id).first()

    if not listing or not listing.available:

        raise HTTPException(status_code=404, detail="Listing not found")



    kyc = db.query(KYCRecord).filter(KYCRecord.user_id == listing.owner_user_id).first()

    if not kyc or kyc.status != "VERIFIED":

        raise HTTPException(status_code=403, detail="Owner KYC not verified")



    owner = db.query(User).filter(User.id == listing.owner_user_id).first()

    return {

        "listing_id": listing.id,

        "owner_name": owner.full_name if owner else "Unknown",

        "owner_organization": owner.organization if owner else None,

        "lat": listing.lat,

        "lon": listing.lon,

        "area_ha": listing.area_ha,

        "lease_duration_years": listing.lease_duration_years,

        "lease_type": listing.lease_type,

        "estimated_annual_credits_tco2": listing.estimated_annual_credits_tco2,

        "estimated_total_credits_tco2": listing.estimated_total_credits_tco2,

        "preliminary_only": listing.preliminary_only,

        "issuance": issuance_summary(latest_issuance_for_listing(db, listing.id)),

        "notes": listing.notes,

    }





@router.post("/inquiries", status_code=201)

def submit_lease_inquiry(

    body: LeaseInquiryCreate,

    user: User = Depends(require_company),

    db: Session = Depends(get_db),

):

    """Express lease interest in a KYC-verified land listing."""

    listing = db.query(LandListing).filter(

        LandListing.id == body.listing_id,

        LandListing.status == "active",

        LandListing.available == True,

    ).first()

    if not listing:

        raise HTTPException(status_code=404, detail="Listing not found or unavailable")



    kyc = db.query(KYCRecord).filter(KYCRecord.user_id == listing.owner_user_id).first()

    if not kyc or kyc.status != "VERIFIED":

        raise HTTPException(status_code=403, detail="Landowner KYC not verified")



    existing = db.query(LeaseInquiry).filter(

        LeaseInquiry.listing_id == body.listing_id,

        LeaseInquiry.company_user_id == user.id,

        LeaseInquiry.status == "SUBMITTED",

    ).first()

    if existing:

        raise HTTPException(status_code=400, detail="You already have a pending inquiry for this listing")



    inquiry = LeaseInquiry(

        listing_id=body.listing_id,

        company_user_id=user.id,

        message=body.message,

        proposed_lease_years=body.proposed_lease_years,

        status="SUBMITTED",

    )

    db.add(inquiry)
    db.commit()
    db.refresh(inquiry)



    owner = db.query(User).filter(User.id == listing.owner_user_id).first()

    return {

        "message": "Lease inquiry submitted — landowner will respond offline",

        "inquiry_id": inquiry.id,

        "listing_title": listing.title,

        "landowner": owner.full_name if owner else "Unknown",

        "status": inquiry.status,

    }





@router.get("/inquiries")

def my_inquiries(user: User = Depends(require_company), db: Session = Depends(get_db)):

    inquiries = (

        db.query(LeaseInquiry)

        .filter(LeaseInquiry.company_user_id == user.id)

        .order_by(LeaseInquiry.created_at.desc())

        .all()

    )

    results = []

    for inq in inquiries:

        listing = db.query(LandListing).filter(LandListing.id == inq.listing_id).first()

        results.append({

            "id": inq.id,

            "listing_id": inq.listing_id,

            "listing_title": listing.title if listing else None,

            "message": inq.message,

            "proposed_lease_years": inq.proposed_lease_years,

            "status": inq.status,

            "landowner_response": inq.landowner_response,

            "created_at": inq.created_at.isoformat() if inq.created_at else None,

            "responded_at": inq.responded_at.isoformat() if inq.responded_at else None,

        })

    return {"count": len(results), "inquiries": results}


@router.get("/contracts")
def my_contracts(user: User = Depends(require_company), db: Session = Depends(get_db)):
    contracts = (
        db.query(LeaseContract)
        .filter(LeaseContract.company_user_id == user.id)
        .order_by(LeaseContract.created_at.desc())
        .all()
    )
    return {"count": len(contracts), "contracts": [contract_to_dict(c, db) for c in contracts]}


@router.post("/contracts/{contract_id}/sign")
def sign_contract_company(
    contract_id: int,
    body: ContractSign,
    user: User = Depends(require_company),
    db: Session = Depends(get_db),
):
    contract = db.query(LeaseContract).filter(
        LeaseContract.id == contract_id,
        LeaseContract.company_user_id == user.id,
    ).first()
    if not contract:
        raise HTTPException(status_code=404, detail="Contract not found")
    if contract.company_signature:
        raise HTTPException(status_code=400, detail="Already signed")

    contract.company_signature = body.typed_name
    contract.company_signed_at = datetime.utcnow()
    if contract.landowner_signature:
        contract.status = "SIGNED"
    else:
        contract.status = "PARTIALLY_SIGNED"
    try:
        actor_address = user.wallet_address or blockchain.get_issuer_address()
        chain_result = blockchain.record_lease_milestone(
            contract.id,
            "COMPANY_SIGNED",
            actor_address,
        )
    except (blockchain.ChainUnavailableError, blockchain.ChainConfigurationError) as exc:
        db.rollback()
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    contract.tx_hash = chain_result["tx_hash"]
    db.commit()

    generate_contract_pdf(db, contract)
    return {"message": "Contract signed by company", "status": contract.status}


@router.post("/contracts/{contract_id}/pay")
def record_payment(
    contract_id: int,
    body: PaymentRecord,
    user: User = Depends(require_company),
    db: Session = Depends(get_db),
):
    contract = db.query(LeaseContract).filter(
        LeaseContract.id == contract_id,
        LeaseContract.company_user_id == user.id,
    ).first()
    if not contract:
        raise HTTPException(status_code=404, detail="Contract not found")
    if contract.status not in ("SIGNED", "PARTIALLY_SIGNED"):
        raise HTTPException(status_code=400, detail="Contract must be signed before payment")
    if contract.payment_status == "PAID":
        raise HTTPException(status_code=400, detail="Already paid")

    contract.payment_amount_inr = body.amount_inr
    contract.payment_reference = body.reference
    contract.payment_status = "PAID"
    contract.paid_at = datetime.utcnow()
    contract.status = "COMPLETED"
    try:
        actor_address = user.wallet_address or blockchain.get_issuer_address()
        chain_result = blockchain.record_lease_milestone(
            contract.id,
            "PAID",
            actor_address,
        )
    except (blockchain.ChainUnavailableError, blockchain.ChainConfigurationError) as exc:
        db.rollback()
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    contract.tx_hash = chain_result["tx_hash"]
    db.commit()

    generate_contract_pdf(db, contract)
    return {"message": "Payment recorded", "status": contract.status, "payment_status": contract.payment_status}


@router.get("/contracts/{contract_id}/pdf")
def download_contract_pdf_company(
    contract_id: int,
    user: User = Depends(require_company),
    db: Session = Depends(get_db),
):
    from pathlib import Path as P
    from fastapi.responses import FileResponse
    contract = db.query(LeaseContract).filter(
        LeaseContract.id == contract_id,
        LeaseContract.company_user_id == user.id,
    ).first()
    if not contract or not contract.pdf_path:
        raise HTTPException(status_code=404, detail="Contract PDF not found")
    path = P(contract.pdf_path)
    if not path.exists():
        raise HTTPException(status_code=404, detail="PDF file missing on server")
    return FileResponse(path, filename=f"lease_contract_{contract.id}.pdf", media_type="application/pdf")


@router.get("/inquiries/{inquiry_id}/messages")
def get_inquiry_messages_company(
    inquiry_id: int,
    user: User = Depends(require_company),
    db: Session = Depends(get_db),
):
    inq = db.query(LeaseInquiry).filter(
        LeaseInquiry.id == inquiry_id,
        LeaseInquiry.company_user_id == user.id,
    ).first()
    if not inq:
        raise HTTPException(status_code=404, detail="Inquiry not found")

    messages = (
        db.query(InquiryMessage)
        .filter(InquiryMessage.inquiry_id == inquiry_id)
        .order_by(InquiryMessage.created_at.asc())
        .all()
    )
    return {
        "inquiry_id": inquiry_id,
        "count": len(messages),
        "messages": [
            {
                "id": m.id,
                "sender_user_id": m.sender_user_id,
                "sender_role": m.sender_role,
                "body": m.body,
                "created_at": m.created_at.isoformat() if m.created_at else None,
            }
            for m in messages
        ],
    }


@router.post("/inquiries/{inquiry_id}/messages", status_code=201)
def send_message_company(
    inquiry_id: int,
    body: MessageCreate,
    user: User = Depends(require_company),
    db: Session = Depends(get_db),
):
    inq = db.query(LeaseInquiry).filter(
        LeaseInquiry.id == inquiry_id,
        LeaseInquiry.company_user_id == user.id,
    ).first()
    if not inq:
        raise HTTPException(status_code=404, detail="Inquiry not found")
    if inq.status not in ("ACCEPTED", "SUBMITTED"):
        raise HTTPException(status_code=400, detail="Messaging only available for active inquiries")

    msg = InquiryMessage(
        inquiry_id=inquiry_id,
        sender_user_id=user.id,
        sender_role="company",
        body=body.body,
    )
    db.add(msg)
    db.commit()
    db.refresh(msg)
    return {"message": "Message sent", "id": msg.id}


# ── Carbon credit retirement ──────────────────────────────────────────────
# Retiring credits permanently removes them from circulation so they cannot be
# resold. Entitlement comes from a PAID lease contract on a listing whose
# CreditIssuance is ISSUED; see services/retirement_service.py.


@router.get("/retirable")
def list_retirable_credits(
    user: User = Depends(require_company),
    db: Session = Depends(get_db),
):
    """Listings this company may retire credits against, with remaining headroom.

    ``awaiting_issuance`` lists paid leases that are not retirable yet because
    the listing's credits have not been issued.
    """
    entries = retirable_for_company(db, user.id)
    return {
        "count": len(entries),
        "retirable": entries,
        "total_remaining_tco2e": round(
            sum(e["remaining_tco2e"] for e in entries), 4
        ),
        "awaiting_issuance": awaiting_issuance_for_company(db, user.id),
    }


@router.post("/retirements", status_code=201)
def retire_credits(
    body: RetirementCreate,
    user: User = Depends(require_company),
    db: Session = Depends(get_db),
):
    """
    Permanently retire issued credits and burn the matching CCT on-chain.

    Default (custody_mode ISSUER): the platform burns custodied CCT through
    retireFor() and the retirement is RETIRED when this call returns.

    self_custody=true (custody_mode WALLET): the CCT is delivered to the
    company's verified wallet and the record stays PENDING. The response's
    ``wallet_action`` is the retire() transaction for the wallet to sign; then
    POST /retirements/{id}/confirm with its hash.
    """
    try:
        entry = validate_retirement(db, user.id, body.listing_id, body.amount_tco2e)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if body.self_custody and not user.wallet_verified:
        raise HTTPException(
            status_code=400,
            detail="Self-custody retirement needs a wallet verified with MetaMask",
        )

    if body.self_custody:
        beneficiary_address = user.wallet_address
    else:
        beneficiary_address = user.wallet_address or blockchain.get_issuer_address()
    rec = CreditRetirement(
        issuance_id=entry["issuance_id"],
        listing_id=entry["listing_id"],
        contract_id=entry["contract_id"],
        company_user_id=user.id,
        registry_serial_number=entry["registry_serial_number"],
        amount_tco2e=body.amount_tco2e,
        beneficiary_name=body.beneficiary_name.strip(),
        reason=body.reason,
        beneficiary_address=beneficiary_address,
        custody_mode="WALLET" if body.self_custody else "ISSUER",
        status="PENDING",
    )
    db.add(rec)
    db.flush()
    rec.certificate_id = generate_certificate_id(rec)

    # 1 CCT base unit == 1 tCO2e, matching the mint path in main.py.
    burn_units = int(round(body.amount_tco2e))
    if burn_units <= 0:
        db.rollback()
        raise HTTPException(
            status_code=400,
            detail="amount_tco2e must round to at least 1 tCO2e",
        )
    if body.self_custody:
        try:
            blockchain.fund_gas_if_needed(beneficiary_address)
            delivery = blockchain.transfer_credits(beneficiary_address, burn_units)
        except (blockchain.ChainUnavailableError, blockchain.ChainConfigurationError) as exc:
            db.rollback()
            raise HTTPException(status_code=502, detail=str(exc)) from exc
        rec.delivery_tx_hash = delivery["tx_hash"]
        rec.delivery_block_number = delivery["block_number"]
        db.commit()
        db.refresh(rec)
        result = _retirement_with_action(rec, db)
        result["message"] = (
            f"Delivered {burn_units} CCT to your wallet. Confirm the retirement in MetaMask."
        )
        return result

    try:
        chain_result = blockchain.retire_for(beneficiary_address, burn_units)
    except (blockchain.ChainUnavailableError, blockchain.ChainConfigurationError) as exc:
        db.rollback()
        raise HTTPException(status_code=502, detail=str(exc)) from exc

    rec.tx_hash = chain_result["tx_hash"]
    rec.block_number = chain_result["block_number"]
    rec.status = "RETIRED"
    rec.retired_at = datetime.utcnow()
    generate_retirement_certificate(db, rec)
    db.commit()
    db.refresh(rec)

    result = retirement_to_dict(rec, db)
    result["message"] = (
        f"Retired {body.amount_tco2e} tCO2e for {rec.beneficiary_name}"
    )
    return result


@router.post("/retirements/{retirement_id}/confirm")
def confirm_wallet_retirement(
    retirement_id: int,
    body: RetirementConfirm,
    user: User = Depends(require_company),
    db: Session = Depends(get_db),
):
    """Verify the wallet's retire() transaction on-chain and finalise the retirement."""
    rec = (
        db.query(CreditRetirement)
        .filter(
            CreditRetirement.id == retirement_id,
            CreditRetirement.company_user_id == user.id,
        )
        .first()
    )
    if not rec:
        raise HTTPException(status_code=404, detail="Retirement not found")
    if rec.custody_mode != "WALLET" or rec.status != "PENDING":
        raise HTTPException(
            status_code=400, detail="Only pending wallet retirements can be confirmed"
        )
    tx_hash = body.tx_hash.lower()
    reused = (
        db.query(CreditRetirement)
        .filter(CreditRetirement.tx_hash == tx_hash, CreditRetirement.id != rec.id)
        .first()
    )
    if reused:
        raise HTTPException(
            status_code=400, detail="This transaction already confirmed another retirement"
        )

    try:
        chain_result = blockchain.verify_retire_transaction(
            tx_hash, rec.beneficiary_address, int(round(rec.amount_tco2e))
        )
    except blockchain.ChainVerificationError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except (blockchain.ChainUnavailableError, blockchain.ChainConfigurationError) as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

    rec.tx_hash = chain_result["tx_hash"].lower()
    rec.block_number = chain_result["block_number"]
    rec.status = "RETIRED"
    rec.retired_at = datetime.utcnow()
    generate_retirement_certificate(db, rec)
    db.commit()
    db.refresh(rec)

    result = retirement_to_dict(rec, db)
    result["message"] = f"Retired {rec.amount_tco2e} tCO2e from your wallet"
    return result


def _retirement_with_action(rec: CreditRetirement, db: Session) -> dict:
    """retirement_to_dict, plus the retire() call a pending wallet retirement still needs."""
    result = retirement_to_dict(rec, db)
    if rec.custody_mode == "WALLET" and rec.status == "PENDING":
        units = int(round(rec.amount_tco2e))
        try:
            result["wallet_action"] = {
                "from": rec.beneficiary_address,
                "to": blockchain.get_token_address(),
                "data": blockchain.build_retire_calldata(units),
                "amount_cct": units,
            }
        except blockchain.ChainConfigurationError:
            result["wallet_action"] = None
    return result


@router.get("/retirements")
def list_my_retirements(
    user: User = Depends(require_company),
    db: Session = Depends(get_db),
):
    records = (
        db.query(CreditRetirement)
        .filter(CreditRetirement.company_user_id == user.id)
        .order_by(CreditRetirement.created_at.desc())
        .all()
    )
    return {
        "count": len(records),
        "retirements": [_retirement_with_action(r, db) for r in records],
        "total_retired_tco2e": round(
            sum(r.amount_tco2e or 0 for r in records if r.status != "FAILED"), 4
        ),
    }


@router.get("/retirements/{retirement_id}/certificate")
def download_retirement_certificate(
    retirement_id: int,
    user: User = Depends(require_company),
    db: Session = Depends(get_db),
):
    rec = (
        db.query(CreditRetirement)
        .filter(
            CreditRetirement.id == retirement_id,
            CreditRetirement.company_user_id == user.id,
        )
        .first()
    )
    if not rec:
        raise HTTPException(status_code=404, detail="Retirement not found")
    if rec.status != "RETIRED":
        raise HTTPException(
            status_code=400, detail="Certificate available once the retirement is confirmed"
        )
    if not rec.pdf_path:
        generate_retirement_certificate(db, rec)
        db.commit()
    path = Path(rec.pdf_path) if rec.pdf_path else None
    if not path or not path.exists():
        raise HTTPException(status_code=404, detail="Certificate PDF not found")
    return FileResponse(
        path,
        filename=f"retirement_certificate_{rec.id}.pdf",
        media_type="application/pdf",
    )


@router.get("/wallet")
def get_wallet(user: User = Depends(require_company)):
    """Return the wallet this company's retirements are attributed to."""
    return {
        "wallet_address": user.wallet_address,
        "wallet_verified": user.wallet_verified,
        "issuer_fallback": blockchain.get_issuer_address(),
        "using_fallback": not user.wallet_address,
    }


@router.patch("/wallet")
def set_wallet(
    body: WalletUpdate,
    user: User = Depends(require_company),
    db: Session = Depends(get_db),
):
    """
    Record the company's wallet address without proving ownership.

    A typed-in address is only a label: it is the beneficiary named in custodial
    CreditRetired events, but it is never verified, so it cannot receive CCT
    for self-custody retirement. Link a wallet through /api/auth/wallet/verify
    (MetaMask) for that.
    """
    try:
        address = blockchain.validate_wallet_address(body.wallet_address)
    except blockchain.ChainConfigurationError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if address != user.wallet_address:
        user.wallet_verified_at = None
    user.wallet_address = address
    db.commit()
    return {
        "message": "Wallet address saved",
        "wallet_address": address,
        "wallet_verified": user.wallet_verified,
    }
