from datetime import datetime

from sqlalchemy import Boolean, Column, DateTime, Integer, String

from database import Base


class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    email = Column(String, unique=True, index=True, nullable=False)
    password_hash = Column(String, nullable=False)
    role = Column(String, nullable=False)  # admin | landowner | company
    full_name = Column(String, nullable=False)
    organization = Column(String, nullable=True)
    phone = Column(String, nullable=True)
    wallet_address = Column(String, nullable=True)
    # Set only when the user proved control of wallet_address by signing a
    # one-time nonce in their wallet. A typed-in address stays unverified.
    wallet_verified_at = Column(DateTime, nullable=True)
    wallet_nonce = Column(String, nullable=True)
    wallet_nonce_expires_at = Column(DateTime, nullable=True)
    is_active = Column(Boolean, default=True)
    created_at = Column(DateTime, default=datetime.utcnow)

    @property
    def wallet_verified(self) -> bool:
        return bool(self.wallet_address and self.wallet_verified_at)
