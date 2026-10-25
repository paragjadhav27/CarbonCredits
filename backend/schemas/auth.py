import math
from typing import Optional

from pydantic import BaseModel, EmailStr, Field, validator


class UserRegister(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    full_name: str = Field(min_length=2, max_length=200)
    role: str = Field(regex="^(landowner|company)$")
    organization: Optional[str] = Field(default=None, max_length=200)
    phone: Optional[str] = Field(default=None, max_length=32)

    @validator("full_name")
    def full_name_not_blank(cls, v):
        v = v.strip()
        if len(v) < 2:
            raise ValueError("Full name is required")
        return v

    @validator("organization", "phone")
    def blank_to_none(cls, v):
        return (v.strip() or None) if v is not None else None

    @validator("organization", always=True)
    def company_needs_organization(cls, v, values):
        if values.get("role") == "company" and not v:
            raise ValueError("Organization is required for company accounts")
        return v


class UserLogin(BaseModel):
    email: EmailStr
    password: str


class TokenResponse(BaseModel):
    # Omitted for browser clients, which receive the tokens as httpOnly cookies.
    access_token: Optional[str] = None
    token_type: str = "bearer"
    refresh_token: Optional[str] = None
    expires_in: Optional[int] = None
    role: str
    full_name: str
    user_id: int


class RefreshRequest(BaseModel):
    # Optional: browsers send the refresh token as a cookie instead.
    refresh_token: Optional[str] = None


class LogoutRequest(BaseModel):
    refresh_token: Optional[str] = None


class UserOut(BaseModel):
    id: int
    email: str
    role: str
    full_name: str
    organization: Optional[str]
    phone: Optional[str]
    wallet_address: Optional[str] = None
    wallet_verified: bool = False

    class Config:
        orm_mode = True        # pydantic v1 spelling (the installed version)
        from_attributes = True  # pydantic v2 spelling, kept for a future upgrade


class KYCSubmit(BaseModel):
    full_name: str
    phone: str
    address: str
    id_document_ref: str


class KYCReview(BaseModel):
    status: str = Field(regex="^(VERIFIED|REJECTED|UNDER_REVIEW)$")
    admin_notes: Optional[str] = None


class LandListingFromParcel(BaseModel):
    parcel_id: int
    title: Optional[str] = None
    lease_duration_years: int = Field(ge=1, le=99)
    lease_type: str = "land_lease"
    notes: Optional[str] = None
    project_duration_years: int = 20


class LandVerificationReview(BaseModel):
    status: str = Field(regex="^(VERIFIED|REJECTED|UNDER_REVIEW)$")
    admin_notes: Optional[str] = None


class LeaseInquiryCreate(BaseModel):
    listing_id: int
    message: str = Field(min_length=10, max_length=2000)
    proposed_lease_years: Optional[int] = Field(default=None, ge=1, le=99)


class LeaseInquiryRespond(BaseModel):
    status: str = Field(regex="^(ACCEPTED|DECLINED)$")
    landowner_response: str = Field(min_length=5, max_length=2000)


class ContractSign(BaseModel):
    typed_name: str = Field(min_length=2, max_length=200)


class PaymentRecord(BaseModel):
    amount_inr: float = Field(gt=0)
    reference: str = Field(min_length=3, max_length=200)

    @validator("amount_inr")
    def amount_must_be_finite(cls, value: float) -> float:
        if not math.isfinite(value):
            raise ValueError("amount_inr must be finite")
        return value


class MessageCreate(BaseModel):
    body: str = Field(min_length=1, max_length=2000)


class IssuanceSubmit(BaseModel):
    """Landowner request to move a listing into the Verra/Gold Standard-style verification pipeline."""
    registry: str = Field(regex="^(VERRA|GOLD_STANDARD)$")
    methodology: str = Field(min_length=3, max_length=50)
    evidence_notes: Optional[str] = Field(default=None, max_length=4000)


class IssuanceReview(BaseModel):
    """Admin action advancing an issuance record through the verification workflow."""
    status: str = Field(regex="^(UNDER_VERIFICATION|VERIFIED|ISSUED|REJECTED)$")
    verifier_name: Optional[str] = Field(default=None, max_length=200)
    verifier_notes: Optional[str] = Field(default=None, max_length=4000)
    verified_annual_tco2e: Optional[float] = Field(default=None, gt=0)
    issued_total_tco2e: Optional[float] = Field(default=None, gt=0)
    registry_serial_number: Optional[str] = Field(default=None, max_length=200)


class RetirementCreate(BaseModel):
    """Company request to permanently retire issued credits as an offset claim."""
    listing_id: int
    amount_tco2e: float = Field(gt=0)
    beneficiary_name: str = Field(min_length=2, max_length=200)
    reason: Optional[str] = Field(default=None, max_length=2000)
    # True: deliver the CCT to the company's verified wallet and let the wallet
    # sign retire() itself. Requires a wallet proven via /api/auth/wallet/verify.
    self_custody: bool = False

    @validator("amount_tco2e")
    def amount_must_be_finite(cls, value: float) -> float:
        if not math.isfinite(value):
            raise ValueError("amount_tco2e must be finite")
        return value


class WalletUpdate(BaseModel):
    """Company-supplied wallet address used to attribute retirements on-chain."""
    wallet_address: str = Field(regex="^0x[a-fA-F0-9]{40}$")


class WalletVerify(BaseModel):
    """Proof of wallet control: the address and its signature of the issued nonce message."""
    address: str = Field(regex="^0x[a-fA-F0-9]{40}$")
    signature: str = Field(regex="^0x[a-fA-F0-9]{130}$")


class RetirementConfirm(BaseModel):
    """Hash of the retire() transaction the company's wallet sent."""
    tx_hash: str = Field(regex="^0x[a-fA-F0-9]{64}$")
