"""Apply lightweight migrations for new columns and tables."""

from sqlalchemy import inspect, text

from database import Base, engine, is_postgresql


def migrate_schema():
    """Add new columns to existing tables without dropping data."""
    inspector = inspect(engine)
    existing_tables = inspector.get_table_names()

    if "land_parcels" in existing_tables:
        existing = {c["name"] for c in inspector.get_columns("land_parcels")}
        additions = [
            ("owner_user_id", "INTEGER"),
            ("survey_number", "VARCHAR"),
            ("plot_number", "VARCHAR"),
            ("village", "VARCHAR"),
            ("taluka", "VARCHAR"),
            ("district", "VARCHAR"),
            ("document_type", "VARCHAR"),
            ("document_filename", "VARCHAR"),
            ("document_path", "VARCHAR"),
            ("declared_area_document_ha", "FLOAT"),
            ("verification_status", "VARCHAR DEFAULT 'PENDING'"),
            ("admin_notes", "TEXT"),
            ("verified_at", "DATETIME" if not is_postgresql() else "TIMESTAMP"),
            ("verified_by_admin_id", "INTEGER"),
        ]
        with engine.begin() as conn:
            for col, typedef in additions:
                if col not in existing:
                    conn.execute(text(f"ALTER TABLE land_parcels ADD COLUMN {col} {typedef}"))

    if "land_listings" in existing_tables:
        existing = {c["name"] for c in inspector.get_columns("land_listings")}
        if "parcel_id" not in existing:
            with engine.begin() as conn:
                conn.execute(text("ALTER TABLE land_listings ADD COLUMN parcel_id INTEGER"))

    timestamp_type = "DATETIME" if not is_postgresql() else "TIMESTAMP"
    legacy_columns = {
        "users": [
            ("wallet_address", "VARCHAR"),
            ("wallet_verified_at", timestamp_type),
            ("wallet_nonce", "VARCHAR"),
            ("wallet_nonce_expires_at", timestamp_type),
        ],
        "credit_retirements": [
            ("custody_mode", "VARCHAR DEFAULT 'ISSUER'"),
            ("delivery_tx_hash", "VARCHAR"),
            ("delivery_block_number", "INTEGER"),
        ],
        "credits": [("tx_hash", "VARCHAR"), ("block_number", "INTEGER")],
        "trades": [("tx_hash", "VARCHAR"), ("block_number", "INTEGER")],
        "lease_contracts": [("tx_hash", "VARCHAR")],
        "credit_issuances": [
            ("minted_cct", "INTEGER"),
            ("tx_hash", "VARCHAR"),
            ("block_number", "INTEGER"),
        ],
    }
    with engine.begin() as conn:
        for table_name, additions in legacy_columns.items():
            if table_name not in existing_tables:
                continue
            existing = {c["name"] for c in inspector.get_columns(table_name)}
            for col, typedef in additions:
                if col not in existing:
                    conn.execute(
                        text(f"ALTER TABLE {table_name} ADD COLUMN {col} {typedef}")
                    )

    # Ensure new tables exist (lease_contracts, inquiry_messages, refresh_tokens,
    # credit_issuances, credit_retirements)
    # These are created via Base.metadata.create_all, but we call it here as safety net
    from models.lease_contract import LeaseContract
    from models.inquiry_message import InquiryMessage
    from models.refresh_token import RefreshToken
    from models.credit_issuance import CreditIssuance
    from models.credit_retirement import CreditRetirement

    Base.metadata.create_all(bind=engine)

    inspector = inspect(engine)
    if "credit_issuances" in inspector.get_table_names():
        existing = {c["name"] for c in inspector.get_columns("credit_issuances")}
        if "pdf_path" not in existing:
            with engine.begin() as conn:
                conn.execute(text("ALTER TABLE credit_issuances ADD COLUMN pdf_path VARCHAR"))

    # Older seeds stored 0.0 as a "not measured yet" placeholder, which the UI then
    # showed as bare ground. MODIS never reports exactly 0.000 over these forest and
    # mangrove points, so treat those rows as unmeasured until a real refresh runs.
    if "ndvi_records" in inspector.get_table_names():
        with engine.begin() as conn:
            conn.execute(text("UPDATE ndvi_records SET ndvi_value = NULL WHERE ndvi_value = 0.0"))
