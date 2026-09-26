def test_login_and_me(client, users):
    response = client.post(
        "/api/auth/login",
        json={"email": users["landowner"].email, "password": "Password123!"},
    )
    assert response.status_code == 200, response.json()
    token = response.json()["access_token"]

    me = client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert me.status_code == 200
    assert me.json()["role"] == "landowner"


def test_role_protected_endpoints_reject_wrong_roles(client, auth_headers):
    assert client.get("/api/admin/users").status_code == 401
    assert client.get("/api/admin/users", headers=auth_headers("company")).status_code == 403
    assert client.get("/api/company/inquiries", headers=auth_headers("landowner")).status_code == 403
    assert client.get("/api/landowner/land", headers=auth_headers("company")).status_code == 403
    assert client.get("/api/company/retirable", headers=auth_headers("landowner")).status_code == 403


def test_admin_can_access_admin_endpoint(client, auth_headers):
    response = client.get("/api/admin/users", headers=auth_headers("admin"))
    assert response.status_code == 200
    assert {user["role"] for user in response.json()} == {"admin", "company", "landowner"}
