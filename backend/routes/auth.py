from datetime import datetime

from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.security import OAuth2PasswordRequestForm
from pydantic import BaseModel
from sqlalchemy.orm import Session

from database import get_db
from models.user import User
from schemas.auth import (
    LogoutRequest,
    RefreshRequest,
    TokenResponse,
    UserLogin,
    UserOut,
    UserRegister,
)
from services.auth import (
    ACCESS_TOKEN_EXPIRE_MINUTES,
    REFRESH_COOKIE,
    clear_session_cookies,
    is_browser_client,
    set_session_cookies,
    authenticate_user,
    create_access_token,
    create_refresh_token,
    get_current_user,
    get_user_by_email,
    hash_password,
    revoke_all_user_tokens,
    revoke_refresh_token,
    verify_refresh_token,
)
from services.rate_limit import login_throttle

router = APIRouter(prefix="/api/auth", tags=["Auth"])


@router.post("/register", status_code=201)
def register(data: UserRegister, db: Session = Depends(get_db)):
    if data.role not in {"landowner", "company"}:
        raise HTTPException(status_code=400, detail="Role must be landowner or company")
    if get_user_by_email(db, data.email):
        raise HTTPException(status_code=400, detail="Email already registered")

    user = User(
        email=data.email.lower(),
        password_hash=hash_password(data.password),
        role=data.role,
        full_name=data.full_name,
        organization=data.organization,
        phone=data.phone,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return {"message": "Registration successful", "user_id": user.id}


def _token_response(request: Request, response: Response, user: User, db: Session) -> TokenResponse:
    """Browsers get httpOnly cookies; API clients get the tokens in the body."""
    access_token = create_access_token(user.id, user.role, user.email)
    raw_refresh, _ = create_refresh_token(db, user.id)
    browser = is_browser_client(request)
    if browser:
        set_session_cookies(response, access_token, raw_refresh)
    return TokenResponse(
        access_token=None if browser else access_token,
        refresh_token=None if browser else raw_refresh,
        expires_in=ACCESS_TOKEN_EXPIRE_MINUTES * 60,
        role=user.role,
        full_name=user.full_name,
        user_id=user.id,
    )


def _login(request: Request, response: Response, email: str, password: str, db: Session) -> TokenResponse:
    email = email.lower()
    client_ip = request.client.host if request.client else "unknown"
    throttle_key = (client_ip, email)
    wait = login_throttle.retry_after(throttle_key)
    if wait:
        raise HTTPException(
            status_code=429,
            detail=f"Too many failed sign-in attempts. Try again in {max(1, wait // 60)} minute(s).",
            headers={"Retry-After": str(wait)},
        )
    user = authenticate_user(db, email, password)
    if not user:
        login_throttle.record(throttle_key)
        raise HTTPException(status_code=401, detail="Invalid email or password")
    login_throttle.reset(throttle_key)
    return _token_response(request, response, user, db)


@router.post("/login", response_model=TokenResponse, response_model_exclude_none=True)
def login_json(data: UserLogin, request: Request, response: Response, db: Session = Depends(get_db)):
    return _login(request, response, data.email, data.password, db)


@router.post("/token", response_model=TokenResponse, response_model_exclude_none=True)
def login_form(
    request: Request,
    response: Response,
    form: OAuth2PasswordRequestForm = Depends(),
    db: Session = Depends(get_db),
):
    return _login(request, response, form.username, form.password, db)


@router.post("/refresh", response_model=TokenResponse, response_model_exclude_none=True)
def refresh_token(
    request: Request,
    response: Response,
    body: Optional[RefreshRequest] = None,
    db: Session = Depends(get_db),
):
    """Exchange a valid refresh token (body or cookie) for a new token pair (rotation)."""
    raw = (body.refresh_token if body else None) or request.cookies.get(REFRESH_COOKIE)
    user = verify_refresh_token(db, raw) if raw else None
    if not user:
        raise HTTPException(status_code=401, detail="Invalid or expired refresh token")
    revoke_refresh_token(db, raw)
    return _token_response(request, response, user, db)


@router.post("/logout")
def logout(
    request: Request,
    response: Response,
    body: Optional[LogoutRequest] = None,
    db: Session = Depends(get_db),
):
    """Revoke the refresh token (body or cookie) and clear the session cookies."""
    raw = (body.refresh_token if body else None) or request.cookies.get(REFRESH_COOKIE)
    revoked = revoke_refresh_token(db, raw) if raw else False
    clear_session_cookies(response)
    return {"message": "Logged out" if revoked else "Token not found or already revoked"}


@router.get("/me", response_model=UserOut)
def me(user: User = Depends(get_current_user)):
    return user
