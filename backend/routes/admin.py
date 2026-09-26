from datetime import datetime
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from database import get_db
from models.credit_issuance import CreditIssuance
from models.kyc import KYCRecord
from models.land_listing import LandListing
from models.lease_inquiry import LeaseInquiry
from models.land_parcel import LandParcel
from models.user import User
from models.lease_contract import LeaseContract
from models.inquiry_message import InquiryMessage
from schemas.auth import KYCReview, LandVerificationReview, IssuanceReview
from services.contract_service import contract_to_dict
from services.issuance_service import (
    advance_status,
    apply_issued_to_listing,
    apply_review_rules,
    generate_issuance_certificate,
    issuance_to_dict,
)

from models.credit_retirement import CreditRetirement
from services import blockchain
from services.retirement_service import retirement_to_dict
from services.auth import require_roles
from services.land_registration import DOCS_DIR, parcel_to_dict

router = APIRouter(prefix="/api/admin", tags=["Admin"])
require_admin = require_roles("admin")


@router.get("/users")
def list_users(admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    users = db.query(User).order_by(User.created_at.desc()).all()
    return [
        {
            "id": u.id,
            "email": u.email,
            "role": u.role,
            "full_name": u.full_name,
            "organization": u.organization,
            "phone": u.phone,
            "is_active": u.is_active,
            "created_at": u.created_at.isoformat() if u.created_at else None,
        }
        for u in users
    ]


@router.get("/kyc/pending")
def pending_kyc(admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    records = (
        db.query(KYCRecord)
        .filter(KYCRecord.status.in_(["SUBMITTED", "UNDER_REVIEW"]))
        .order_by(KYCRecord.submitted_at.desc())
        .all()
    )
    results = []
    for k in records:
        user = db.query(User).filter(User.id == k.user_id).first()
        results.append({
            "kyc_id": k.id,
            "user_id": k.user_id,
            "user_email": user.email if user else None,
            "full_name": k.full_name,
            "phone": k.phone,
            "address": k.address,
            "id_document_ref": k.id_document_ref,
            "status": k.status,
            "submitted_at": k.submitted_at.isoformat() if k.submitted_at else None,
        })
    return {"count": len(results), "pending": results}


@router.patch("/kyc/{user_id}")
def review_kyc(
    user_id: int,
    body: KYCReview,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    kyc = db.query(KYCRecord).filter(KYCRecord.user_id == user_id).first()
    if not kyc:
        raise HTTPException(status_code=404, detail="KYC record not found")

    kyc.status = body.status
    kyc.admin_notes = body.admin_notes
    kyc.reviewed_at = datetime.utcnow()
    kyc.reviewed_by_admin_id = admin.id
    db.commit()
    return {
        "message": f"KYC updated to {body.status}",
        "user_id": user_id,
        "status": kyc.status,
    }


@router.get("/listings")
def all_listings(admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    listings = db.query(LandListing).order_by(LandListing.created_at.desc()).all()
    return [
        {
            "id": l.id,
            "owner_user_id": l.owner_user_id,
            "title": l.title,
            "area_ha": l.area_ha,
            "lease_duration_years": l.lease_duration_years,
            "available": l.available,
            "status": l.status,
        }
        for l in listings
    ]


@router.patch("/users/{user_id}/toggle-active")
def toggle_user_active(
    user_id: int,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    if user.role == "admin":
        raise HTTPException(status_code=400, detail="Cannot deactivate admin")
    user.is_active = not user.is_active
    db.commit()
    return {"user_id": user_id, "is_active": user.is_active}


@router.get("/land/pending")
def pending_land_verifications(admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    parcels = (
        db.query(LandParcel)
        .filter(LandParcel.verification_status.in_(["PENDING", "UNDER_REVIEW"]))
        .order_by(LandParcel.created_at.desc())
        .all()
    )
    results = []
    for p in parcels:
        owner = db.query(User).filter(User.id == p.owner_user_id).first()
        data = parcel_to_dict(p)
        data["owner_email"] = owner.email if owner else None
        data["owner_name"] = owner.full_name if owner else None
        data["document_url"] = f"/api/admin/land/{p.id}/document"
        results.append(data)
    return {"count": len(results), "pending": results}


@router.get("/land/{parcel_id}/document")
def download_land_document(
    parcel_id: int,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    p = db.query(LandParcel).filter(LandParcel.id == parcel_id).first()
    if not p or not p.document_path:
        raise HTTPException(status_code=404, detail="Document not found")
    path = Path(p.document_path)
    if not path.exists():
        raise HTTPException(status_code=404, detail="Document file missing on server")
    return FileResponse(path, filename=p.document_filename or path.name)


@router.patch("/land/{parcel_id}")
def review_land(
    parcel_id: int,
    body: LandVerificationReview,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    p = db.query(LandParcel).filter(LandParcel.id == parcel_id).first()
    if not p:
        raise HTTPException(status_code=404, detail="Land parcel not found")

    p.verification_status = body.status
    p.admin_notes = body.admin_notes
    p.verified_at = datetime.utcnow() if body.status == "VERIFIED" else None
    p.verified_by_admin_id = admin.id if body.status == "VERIFIED" else None
    db.commit()
    return {
        "message": f"Land record updated to {body.status}",
        "parcel_id": parcel_id,
        "computed_area_ha": p.area_ha,
        "declared_area_document_ha": p.declared_area_document_ha,
    }


@router.get("/inquiries")
def all_lease_inquiries(admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    inquiries = db.query(LeaseInquiry).order_by(LeaseInquiry.created_at.desc()).all()
    results = []
    for inq in inquiries:
        listing = db.query(LandListing).filter(LandListing.id == inq.listing_id).first()
        company = db.query(User).filter(User.id == inq.company_user_id).first()
        owner = db.query(User).filter(User.id == listing.owner_user_id).first() if listing else None
        results.append({
            "id": inq.id,
            "listing_id": inq.listing_id,
            "listing_title": listing.title if listing else None,
            "landowner": owner.full_name if owner else None,
            "company": company.full_name if company else None,
            "company_organization": company.organization if company else None,
            "message": inq.message,
            "proposed_lease_years": inq.proposed_lease_years,
            "status": inq.status,
            "landowner_response": inq.landowner_response,
            "created_at": inq.created_at.isoformat() if inq.created_at else None,
            "responded_at": inq.responded_at.isoformat() if inq.responded_at else None,
        })
    return {"count": len(results), "inquiries": results}


@router.get("/contracts")
def all_contracts(admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    contracts = db.query(LeaseContract).order_by(LeaseContract.created_at.desc()).all()
    return {"count": len(contracts), "contracts": [contract_to_dict(c, db) for c in contracts]}


@router.get("/inquiries/{inquiry_id}/messages")
def inquiry_messages_admin(
    inquiry_id: int,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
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


# ── Verified issuance (Verra / Gold Standard style workflow) ──

@router.get("/verification/pending")
def pending_verifications(admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    """Issuance records awaiting admin/verifier action (submitted, under review, or verified-awaiting-issuance)."""
    recs = (
        db.query(CreditIssuance)
        .filter(CreditIssuance.status.in_(["SUBMITTED", "UNDER_VERIFICATION", "VERIFIED"]))
        .order_by(CreditIssuance.created_at.desc())
        .all()
    )
    results = []
    for r in recs:
        d = issuance_to_dict(r, db)
        owner = db.query(User).filter(User.id == r.owner_user_id).first()
        d["owner_name"] = owner.full_name if owner else None
        d["owner_email"] = owner.email if owner else None
        results.append(d)
    return {"count": len(results), "issuances": results}


@router.get("/verification")
def all_verifications(admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    """Full history of issuance records, including issued and rejected."""
    recs = db.query(CreditIssuance).order_by(CreditIssuance.created_at.desc()).all()
    return {"count": len(recs), "issuances": [issuance_to_dict(r, db) for r in recs]}


@router.patch("/verification/{issuance_id}")
def review_verification(
    issuance_id: int,
    body: IssuanceReview,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    """
    Advance an issuance record through the workflow:
    SUBMITTED -> UNDER_VERIFICATION -> VERIFIED -> ISSUED (or REJECTED at any review stage).
    This records the admin/verifier action — it does not call any live registry API.
    """
    rec = db.query(CreditIssuance).filter(CreditIssuance.id == issuance_id).first()
    if not rec:
        raise HTTPException(status_code=404, detail="Issuance record not found")

    if body.verifier_name:
        rec.verifier_name = body.verifier_name
    if body.verifier_notes:
        rec.verifier_notes = body.verifier_notes
    if body.verified_annual_tco2e is not None:
        rec.verified_annual_tco2e = body.verified_annual_tco2e
    if body.issued_total_tco2e is not None:
        rec.issued_total_tco2e = body.issued_total_tco2e
    if body.registry_serial_number:
        rec.registry_serial_number = body.registry_serial_number
    rec.reviewed_by_admin_id = admin.id

    try:
        apply_review_rules(rec, body.status)
        advance_status(rec, body.status)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

    if rec.status in ("VERIFIED", "ISSUED"):
        generate_issuance_certificate(db, rec)
    if rec.status == "ISSUED":
        apply_issued_to_listing(db, rec)
        # Mint the matching CCT into issuer custody. Without this there are no
        # tokens for a later retirement to burn. 1 CCT base unit == 1 tCO2e,
        # matching the mint path in main.py.
        if not rec.tx_hash:
            mint_units = int(round(rec.issued_total_tco2e or 0))
            if mint_units > 0:
                try:
                    chain_result = blockchain.mint_credits(
                        blockchain.get_issuer_address(),
                        mint_units,
                        rec.listing_id,
                        1.0,
                    )
                except (
                    blockchain.ChainUnavailableError,
                    blockchain.ChainConfigurationError,
                ) as exc:
                    db.rollback()
                    raise HTTPException(status_code=502, detail=str(exc)) from exc
                rec.minted_cct = mint_units
                rec.tx_hash = chain_result["tx_hash"]
                rec.block_number = chain_result["block_number"]

    db.commit()
    result = issuance_to_dict(rec, db)
    result["message"] = f"Issuance updated to {rec.status}"
    return result


@router.get("/verification/{issuance_id}/certificate")
def download_issuance_certificate(
    issuance_id: int,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    rec = db.query(CreditIssuance).filter(CreditIssuance.id == issuance_id).first()
    if not rec:
        raise HTTPException(status_code=404, detail="Issuance record not found")
    if rec.status not in ("VERIFIED", "ISSUED"):
        raise HTTPException(status_code=400, detail="Certificate available after VERIFIED or ISSUED")
    if not rec.pdf_path:
        generate_issuance_certificate(db, rec)
        db.commit()
    path = Path(rec.pdf_path) if rec.pdf_path else None
    if not path or not path.exists():
        raise HTTPException(status_code=404, detail="Certificate PDF not found")
    return FileResponse(path, filename=f"issuance_certificate_{rec.id}.pdf", media_type="application/pdf")


@router.get("/retirements")
def list_all_retirements(
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    """Read-only log of every credit retirement on the platform."""
    records = (
        db.query(CreditRetirement)
        .order_by(CreditRetirement.created_at.desc())
        .all()
    )
    return {
        "count": len(records),
        "retirements": [retirement_to_dict(r, db) for r in records],
        "total_retired_tco2e": round(
            sum(r.amount_tco2e or 0 for r in records if r.status != "FAILED"), 4
        ),
    }
