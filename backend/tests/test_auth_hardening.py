from services.rate_limit import login_throttle


def _login(client, email, password):
    return client.post("/api/auth/login", json={"email": email, "password": password})


def test_repeated_failed_logins_are_throttled(client, users):
    email = users["landowner"].email
    for _ in range(login_throttle.max_events):
        assert _login(client, email, "wrong-password").status_code == 401

    blocked = _login(client, email, "Password123!")
    assert blocked.status_code == 429
    assert int(blocked.headers["Retry-After"]) > 0


def test_successful_login_clears_failure_count(client, users):
    email = users["landowner"].email
    for _ in range(login_throttle.max_events - 1):
        _login(client, email, "wrong-password")
    assert _login(client, email, "Password123!").status_code == 200
    # Counter was reset, so another near-limit run is still allowed.
    for _ in range(login_throttle.max_events - 1):
        _login(client, email, "wrong-password")
    assert _login(client, email, "Password123!").status_code == 200


def test_throttle_is_per_account(client, users):
    for _ in range(login_throttle.max_events):
        _login(client, users["landowner"].email, "wrong-password")
    assert _login(client, users["company"].email, "Password123!").status_code == 200


def test_register_rejects_short_password(client):
    res = client.post("/api/auth/register", json={
        "email": "new@example.com", "password": "short1", "full_name": "New Owner", "role": "landowner",
    })
    assert res.status_code == 422


def test_company_registration_requires_organization(client):
    res = client.post("/api/auth/register", json={
        "email": "co@example.com", "password": "LongEnough1", "full_name": "Co Person", "role": "company",
    })
    assert res.status_code == 422

    res = client.post("/api/auth/register", json={
        "email": "co@example.com", "password": "LongEnough1", "full_name": "Co Person",
        "role": "company", "organization": "Green Steel Ltd",
    })
    assert res.status_code == 201


def test_security_headers_present(client):
    res = client.get("/api/auth/me")
    assert res.headers["X-Content-Type-Options"] == "nosniff"
    assert res.headers["X-Frame-Options"] == "DENY"
