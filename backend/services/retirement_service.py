"""Carbon credit retirement workflow.

Retirement is the step that turns an issued credit into a claimed offset: the
units are permanently removed from circulation so they cannot be resold or
double-counted. On CarbonChain that means burning issuer-custodied CCT through
CarbonCreditToken.retireFor(), which names the beneficiary in the on-chain
CreditRetired event even though the issuer signs the transaction.

IMPORTANT SCOPE NOTE: like services/issuance_service.py, this is an audit trail,
not a live registry integration. Neither Verra nor Gold Standard exposes a
public retirement API - a real retirement is performed in the registry's own
system and is irreversible there. ``certificate_id`` is a CarbonChain
identifier. Credits are held custodially at the issuer address; a company never
holds keys, so ``beneficiary_address`` records who the retirement is *for*, not
who signed it.
"""

from datetime import datetime
from typing import Any

from sqlalchemy.orm import Session

from models.credit_issuance import CreditIssuance
from models.credit_retirement import CreditRetirement
from models.land_listing import LandListing
from models.lease_contract import LeaseContract
from models.user import User
from services.issuance_service import CERTS_DIR, REGISTRY_LABELS, _wrap

# A lease must have reached this payment state before the company may draw on
# the listing's issued credits.
ENTITLING_PAYMENT_STATUS = "PAID"

RETIREMENT_DISCLAIMER = (
    "CarbonChain retirement tracking record. The matching CCT has been burned on the "
    "local chain and cannot be re-issued here, but this is NOT a Verra / Gold Standard "
    "registry retirement - no live registry API is called at any stage. Real retirement "
    "must still be performed in the issuing registry's own system. Credits are held "
    "custodially at the platform issuer address; the beneficiary named below is the "
    "claiming party, not the signer of the on-chain transaction."
)


def generate_certificate_id(rec: CreditRetirement) -> str:
    """CarbonChain retirement certificate ID (not a registry identifier)."""
    year = datetime.utcnow().year
    return f"RET-IN-MH-{rec.id:05d}-{year}"


def retired_total_for_listing(db: Session, listing_id: int) -> float:
    """Sum of credits already retired against a listing (excludes FAILED)."""
    rows = (
        db.query(CreditRetirement)
        .filter(
            CreditRetirement.listing_id == listing_id,
            CreditRetirement.status != "FAILED",
        )
        .all()
    )
    return float(sum(r.amount_tco2e or 0 for r in rows))


def retirable_for_company(db: Session, company_user_id: int) -> list[dict[str, Any]]:
    """
    Listings this company may retire credits against.

    Entitlement: the company holds a PAID lease contract on the listing, and
    that listing has an ISSUED CreditIssuance. The pool is shared per listing -
    remaining is the issued total minus everything already retired against it.
    """
    contracts = (
        db.query(LeaseContract)
        .filter(
            LeaseContract.company_user_id == company_user_id,
            LeaseContract.payment_status == ENTITLING_PAYMENT_STATUS,
        )
        .all()
    )
    results: list[dict[str, Any]] = []
    seen_listings: set[int] = set()
    for contract in contracts:
        if contract.listing_id in seen_listings:
            continue
        issuance = (
            db.query(CreditIssuance)
            .filter(
                CreditIssuance.listing_id == contract.listing_id,
                CreditIssuance.status == "ISSUED",
            )
            .order_by(CreditIssuance.issued_at.desc())
            .first()
        )
        if not issuance:
            continue
        seen_listings.add(contract.listing_id)
        listing = (
            db.query(LandListing)
            .filter(LandListing.id == contract.listing_id)
            .first()
        )
        issued = float(issuance.issued_total_tco2e or 0)
        retired = retired_total_for_listing(db, contract.listing_id)
        results.append(
            {
                "issuance_id": issuance.id,
                "listing_id": contract.listing_id,
                "listing_title": listing.title if listing else None,
                "contract_id": contract.id,
                "registry": issuance.registry,
                "registry_label": REGISTRY_LABELS.get(issuance.registry, issuance.registry),
                "methodology": issuance.methodology,
                "registry_serial_number": issuance.registry_serial_number,
                "issued_total_tco2e": issued,
                "retired_tco2e": retired,
                "remaining_tco2e": round(max(issued - retired, 0.0), 4),
            }
        )
    return results


def awaiting_issuance_for_company(db: Session, company_user_id: int) -> list[dict[str, Any]]:
    """
    Paid leases whose listing has no ISSUED credits yet.

    These are not retirable, but the company should see why: the landowner
    still has to submit the listing for issuance, or the admin has to issue it.
    ``issuance_status`` is the latest issuance record's status, or None when the
    listing was never submitted.
    """
    contracts = (
        db.query(LeaseContract)
        .filter(
            LeaseContract.company_user_id == company_user_id,
            LeaseContract.payment_status == ENTITLING_PAYMENT_STATUS,
        )
        .all()
    )
    results: list[dict[str, Any]] = []
    seen_listings: set[int] = set()
    for contract in contracts:
        if contract.listing_id in seen_listings:
            continue
        seen_listings.add(contract.listing_id)
        issuances = db.query(CreditIssuance).filter(
            CreditIssuance.listing_id == contract.listing_id
        )
        if issuances.filter(CreditIssuance.status == "ISSUED").first():
            continue
        latest = issuances.order_by(CreditIssuance.id.desc()).first()
        listing = (
            db.query(LandListing)
            .filter(LandListing.id == contract.listing_id)
            .first()
        )
        results.append(
            {
                "listing_id": contract.listing_id,
                "listing_title": listing.title if listing else None,
                "contract_id": contract.id,
                "issuance_status": latest.status if latest else None,
            }
        )
    return results


def validate_retirement(
    db: Session,
    company_user_id: int,
    listing_id: int,
    amount_tco2e: float,
) -> dict[str, Any]:
    """
    Check entitlement and pool headroom, returning the matching retirable entry.

    Raises ValueError with a user-facing message when the request is not
    permitted; the route turns that into a 400.
    """
    if amount_tco2e is None or amount_tco2e <= 0:
        raise ValueError("amount_tco2e must be greater than zero")
    entries = retirable_for_company(db, company_user_id)
    entry = next((e for e in entries if e["listing_id"] == listing_id), None)
    if not entry:
        raise ValueError(
            "No retirable credits for this listing. A paid lease contract and an "
            "ISSUED registry issuance are both required."
        )
    if amount_tco2e > entry["remaining_tco2e"]:
        raise ValueError(
            f"Only {entry['remaining_tco2e']} tCO2e remain for this listing; "
            f"requested {amount_tco2e}"
        )
    return entry


def retirement_to_dict(rec: CreditRetirement, db: Session) -> dict[str, Any]:
    listing = db.query(LandListing).filter(LandListing.id == rec.listing_id).first()
    company = db.query(User).filter(User.id == rec.company_user_id).first()
    return {
        "id": rec.id,
        "certificate_id": rec.certificate_id,
        "issuance_id": rec.issuance_id,
        "listing_id": rec.listing_id,
        "listing_title": listing.title if listing else None,
        "contract_id": rec.contract_id,
        "company_user_id": rec.company_user_id,
        "company_name": company.full_name if company else None,
        "company_organization": company.organization if company else None,
        "registry_serial_number": rec.registry_serial_number,
        "amount_tco2e": rec.amount_tco2e,
        "beneficiary_name": rec.beneficiary_name,
        "beneficiary_address": rec.beneficiary_address,
        "custody_mode": rec.custody_mode or "ISSUER",
        "delivery_tx_hash": rec.delivery_tx_hash,
        "reason": rec.reason,
        "status": rec.status,
        "tx_hash": rec.tx_hash,
        "block_number": rec.block_number,
        "has_certificate": bool(rec.pdf_path),
        "retired_at": rec.retired_at.isoformat() if rec.retired_at else None,
        "created_at": rec.created_at.isoformat() if rec.created_at else None,
        "disclaimer": RETIREMENT_DISCLAIMER,
    }


def generate_retirement_certificate(db: Session, rec: CreditRetirement) -> str:
    """PDF retirement certificate. Empty string if reportlab is missing.

    Sets rec.pdf_path but does NOT commit - the caller owns the transaction.
    """
    try:
        from reportlab.lib.pagesizes import A4
        from reportlab.lib.units import mm
        from reportlab.pdfgen import canvas
    except ImportError:
        return ""

    listing = db.query(LandListing).filter(LandListing.id == rec.listing_id).first()
    company = db.query(User).filter(User.id == rec.company_user_id).first()
    issuance = (
        db.query(CreditIssuance).filter(CreditIssuance.id == rec.issuance_id).first()
    )

    filename = f"retirement_certificate_{rec.id}.pdf"
    filepath = CERTS_DIR / filename
    c = canvas.Canvas(str(filepath), pagesize=A4)
    width, height = A4
    y = height - 35 * mm

    c.setFont("Helvetica-Bold", 16)
    c.drawCentredString(width / 2, y, "CARBONCHAIN - CREDIT RETIREMENT CERTIFICATE")
    y -= 8 * mm
    c.setFont("Helvetica", 9)
    c.drawCentredString(
        width / 2, y, "Credits permanently retired and removed from circulation"
    )
    y -= 14 * mm

    def line(label: str, value: str) -> None:
        nonlocal y
        c.setFont("Helvetica-Bold", 10)
        c.drawString(25 * mm, y, label)
        c.setFont("Helvetica", 10)
        c.drawString(85 * mm, y, value[:90])
        y -= 7 * mm

    line("Certificate ID", rec.certificate_id or "-")
    line("Status", rec.status or "-")
    line("Beneficiary", rec.beneficiary_name or "-")
    line("Retired by", (company.full_name if company else "-") or "-")
    if company and company.organization:
        line("Organisation", company.organization)
    line("Amount retired", f"{rec.amount_tco2e} tCO2e")
    line("Source serial", rec.registry_serial_number or "-")
    if issuance:
        line("Registry", REGISTRY_LABELS.get(issuance.registry, issuance.registry or ""))
        line("Methodology", issuance.methodology or "-")
        line("Issued total tCO2e", str(issuance.issued_total_tco2e or "-"))
    line(
        "Project / listing",
        (listing.title if listing else f"Listing #{rec.listing_id}") or "-",
    )
    line("Beneficiary address", rec.beneficiary_address or "-")
    line("Burn transaction", rec.tx_hash or "-")
    line("Block number", str(rec.block_number) if rec.block_number is not None else "-")
    line("Retired at", rec.retired_at.isoformat() if rec.retired_at else "-")

    y -= 6 * mm
    c.setFont("Helvetica-Oblique", 8)
    for wrap in _wrap(RETIREMENT_DISCLAIMER, 95):
        c.drawString(25 * mm, y, wrap)
        y -= 4.5 * mm
    if rec.reason:
        y -= 4 * mm
        c.setFont("Helvetica-Bold", 9)
        c.drawString(25 * mm, y, "Retirement reason / claim")
        y -= 5 * mm
        c.setFont("Helvetica", 8)
        for wrap in _wrap(rec.reason, 95):
            c.drawString(25 * mm, y, wrap)
            y -= 4.5 * mm

    c.save()
    rec.pdf_path = str(filepath)
    return str(filepath)
