import json
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.pool import StaticPool
from sqlalchemy.orm import sessionmaker

BACKEND = Path(__file__).resolve().parents[1]
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

from database import Base, get_db  # noqa: E402
from main import app  # noqa: E402
from models.user import User  # noqa: E402
from services.auth import create_access_token, hash_password  # noqa: E402
from services.rate_limit import login_throttle  # noqa: E402


@pytest.fixture()
def db_session():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(engine)
    session_factory = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    session = session_factory()
    try:
        yield session
    finally:
        session.close()
        Base.metadata.drop_all(engine)
        engine.dispose()


@pytest.fixture()
def client(db_session):
    def override_get_db():
        yield db_session

    app.dependency_overrides[get_db] = override_get_db
    login_throttle.reset()
    with TestClient(app) as test_client:
        yield test_client
    app.dependency_overrides.clear()


@pytest.fixture()
def users(db_session):
    created = {}
    for role, email in (
        ("landowner", "owner@example.com"),
        ("company", "company@example.com"),
        ("admin", "admin@example.com"),
    ):
        user = User(
            email=email,
            password_hash=hash_password("Password123!"),
            role=role,
            full_name=role.title(),
            is_active=True,
        )
        db_session.add(user)
        db_session.flush()
        created[role] = user
    db_session.commit()
    return created


@pytest.fixture()
def auth_headers(users):
    def make(role):
        user = users[role]
        token = create_access_token(user.id, user.role, user.email)
        return {"Authorization": f"Bearer {token}"}

    return make


@pytest.fixture()
def polygon():
    return {
        "type": "Polygon",
        "coordinates": [[
            [72.8770, 19.0760],
            [72.8780, 19.0760],
            [72.8780, 19.0770],
            [72.8770, 19.0770],
            [72.8770, 19.0760],
        ]],
    }


@pytest.fixture()
def polygon_json(polygon):
    return json.dumps(polygon)
