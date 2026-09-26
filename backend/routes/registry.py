"""Public registry serial lookup for issued carbon credits."""

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from database import get_db
from models.credit_issuance import CreditIssuance
from models.credit_retirement import CreditRetirement
from services.issuance_service import DISCLAIMER, issuance_to_dict
from services.retirement_service import (
    RETIREMENT_DISCLAIMER,
    retired_total_for_listing,
    retirement_to_dict,
)

router = APIRouter(prefix="/api/registry", tags=["Registry"])


@router.get("/credits/{serial}")
def lookup_serial(serial: str, db: Session = Depends(get_db)):
    """Look up an issued credit by registry / CarbonChain tracking serial."""
    rec = (
        db.query(CreditIssuance)
        .filter(CreditIssuance.registry_serial_number == serial.strip())
        .first()
    )
    if not rec:
        raise HTTPException(status_code=404, detail="Serial not found")
    if rec.status != "ISSUED":
        raise HTTPException(status_code=404, detail="Serial not found")
    data = issuance_to_dict(rec, db)
    issued = float(rec.issued_total_tco2e or 0)
    retired = retired_total_for_listing(db, rec.listing_id)
    return {
        "serial": rec.registry_serial_number,
        "status": rec.status,
        "registry": data["registry_label"],
        "methodology": rec.methodology,
        "issued_total_tco2e": rec.issued_total_tco2e,
        "verified_annual_tco2e": rec.verified_annual_tco2e,
        "retired_tco2e": retired,
        "remaining_tco2e": round(max(issued - retired, 0.0), 4),
        "listing_title": data["listing_title"],
        "issued_at": data["issued_at"],
        "verifier_name": rec.verifier_name,
        "disclaimer": DISCLAIMER,
    }


@router.get("/retirements/{certificate_id}")
def lookup_retirement(certificate_id: str, db: Session = Depends(get_db)):
    """Publicly verify a retirement certificate by its CarbonChain ID."""
    rec = (
        db.query(CreditRetirement)
        .filter(CreditRetirement.certificate_id == certificate_id.strip())
        .first()
    )
    if not rec or rec.status != "RETIRED":
        raise HTTPException(status_code=404, detail="Retirement certificate not found")
    data = retirement_to_dict(rec, db)
    return {
        "certificate_id": rec.certificate_id,
        "status": rec.status,
        "beneficiary_name": rec.beneficiary_name,
        "retired_by": data["company_organization"] or data["company_name"],
        "amount_tco2e": rec.amount_tco2e,
        "source_serial": rec.registry_serial_number,
        "listing_title": data["listing_title"],
        "reason": rec.reason,
        "tx_hash": rec.tx_hash,
        "block_number": rec.block_number,
        "retired_at": data["retired_at"],
        "disclaimer": RETIREMENT_DISCLAIMER,
    }
