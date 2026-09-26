"""Cookie sessions, CSRF, CSP and auth on the public write endpoints."""

BROWSER = {"X-Requested-With": "CarbonChain"}


def _browser_login(client, email):
    return client.post("/api/auth/login", json={"email": email, "password": "Password123!"}, headers=BROWSER)


def test_browser_login_sets_httponly_cookies_and_hides_tokens(client, users):
    res = _browser_login(client, users["company"].email)
    assert res.status_code == 200
    body = res.json()
    assert "access_token" not in body and "refresh_token" not in body
    cookies = res.headers.get_list("set-cookie")
    access = next(c for c in cookies if c.startswith("cc_access="))
    refresh = next(c for c in cookies if c.startswith("cc_refresh="))
    for c in (access, refresh):
        assert "HttpOnly" in c
        assert "SameSite=strict" in c or "samesite=strict" in c.lower()
    assert "Path=/api/auth" in refresh


def test_api_clients_still_get_tokens_in_body(client, users):
    res = client.post("/api/auth/login", json={"email": users["company"].email, "password": "Password123!"})
    assert res.status_code == 200
    assert res.json()["access_token"] and res.json()["refresh_token"]
    assert not res.headers.get_list("set-cookie")


def test_cookie_session_authenticates_requests(client, users):
    _browser_login(client, users["company"].email)
    assert client.get("/api/auth/me").json()["role"] == "company"


def test_cookie_write_without_csrf_header_is_rejected(client, users):
    _browser_login(client, users["company"].email)
    res = client.patch("/api/company/wallet", json={"wallet_address": "0x" + "1" * 40})
    assert res.status_code == 403
    assert res.json()["detail"] == "Missing CSRF header"


def test_cookie_write_with_csrf_header_is_allowed(client, users):
    _browser_login(client, users["company"].email)
    res = client.patch("/api/company/wallet", json={"wallet_address": "0x" + "1" * 40}, headers=BROWSER)
    assert res.status_code != 403


def test_refresh_rotates_cookie_session(client, users):
    _browser_login(client, users["landowner"].email)
    old_refresh = client.cookies.get("cc_refresh")
    res = client.post("/api/auth/refresh", headers=BROWSER)
    assert res.status_code == 200
    assert client.cookies.get("cc_refresh") != old_refresh
    # The rotated-out token no longer works (checked as a cookie-less API client).
    client.cookies.clear()
    assert client.post("/api/auth/refresh", json={"refresh_token": old_refresh}).status_code == 401


def test_logout_clears_cookies_and_revokes(client, users):
    _browser_login(client, users["landowner"].email)
    res = client.post("/api/auth/logout", headers=BROWSER)
    assert res.json()["message"] == "Logged out"
    assert client.get("/api/auth/me").status_code == 401


def test_legacy_write_endpoints_require_roles(client, auth_headers):
    assert client.post("/api/credits/mint", json={}).status_code == 401
    assert client.post("/api/trades", json={}).status_code == 401
    assert client.delete("/api/projects/1").status_code == 401
    assert client.post("/api/ndvi/refresh").status_code == 401
    assert client.post("/api/credits/mint", json={}, headers=auth_headers("company")).status_code == 403
    assert client.post("/api/trades", json={}, headers=auth_headers("landowner")).status_code == 403


def test_frontend_served_with_csp(client):
    res = client.get("/login.html")
    assert res.status_code == 200
    csp = res.headers["Content-Security-Policy"]
    assert "script-src 'self' https://cdnjs.cloudflare.com" in csp
    assert "unsafe-inline" not in csp.split("script-src")[1].split(";")[0]
    assert "Content-Security-Policy" not in client.get("/api").headers


def test_calculator_works_without_api_key(client, monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    res = client.post("/api/calculator/recommend", json={
        "company": "Acme", "scope1": 1000, "scope2": 500, "scope3": 2500, "reduction_pct": 25,
    })
    assert res.status_code == 200
    body = res.json()
    assert body["source"] == "rules"
    assert body["total_tco2e"] == 4000 and body["residual_tco2e"] == 3000


def test_calculator_rejects_bad_input(client):
    assert client.post("/api/calculator/recommend", json={"scope1": -5}).status_code == 422
