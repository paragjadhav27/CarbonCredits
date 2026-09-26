from datetime import datetime

from sqlalchemy import Column, DateTime, Float, Integer, String, Text

from database import Base


class CreditRetirement(Base):
    """
    A permanent retirement of issued carbon credits claimed by a company.

    Retirement is what makes a credit an offset: the units are taken out of
    circulation and cannot be resold. Here that means burning issuer-custodied
    CCT through CarbonCreditToken.retireFor(), which names the beneficiary in
    the on-chain CreditRetired event even though the issuer signs the burn.

    SCOPE NOTE: like CreditIssuance, this is a CarbonChain tracking record. A
    real Verra / Gold Standard retirement happens in that registry's own
    system; certificate_id is a CarbonChain identifier, not a registry one.
    """

    __tablename__ = "credit_retirements"

    id = Column(Integer, primary_key=True, index=True)
    issuance_id = Column(Integer, index=True, nullable=False)
    listing_id = Column(Integer, index=True, nullable=False)
    contract_id = Column(Integer, index=True, nullable=True)
    company_user_id = Column(Integer, index=True, nullable=False)

    # CarbonChain retirement certificate ID, e.g. RET-IN-MH-00001-2026
    certificate_id = Column(String, index=True, nullable=True)
    # Serial of the CreditIssuance the units were drawn from
    registry_serial_number = Column(String, index=True, nullable=True)

    amount_tco2e = Column(Float, nullable=False)
    beneficiary_name = Column(String, nullable=False)
    reason = Column(Text, nullable=True)

    # PENDING -> RETIRED, or FAILED when the burn could not be confirmed
    status = Column(String, default="PENDING")

    beneficiary_address = Column(String, nullable=True)
    tx_hash = Column(String, nullable=True)
    block_number = Column(Integer, nullable=True)
    pdf_path = Column(String, nullable=True)

    retired_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)
