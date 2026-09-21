import io


def test_land_registration_validates_geometry_and_document(client, auth_headers, polygon_json):
    fields = {
        "geometry": polygon_json,
        "survey_number": "S-1",
        "plot_number": "P-1",
        "village": "Aarey",
        "taluka": "Borivali",
        "district": "Mumbai",
        "document_type": "7_12_extract",
        "declared_area_document_ha": "1.0",
    }
    too_small = client.post(
        "/api/landowner/land/register",
        data={**fields, "geometry": '{"type":"Polygon","coordinates":[[[70,15],[70.001,15],[70.001,15.001],[70,15.001],[70,15]] ]}'},
        files={"document": ("land.pdf", io.BytesIO(b"x" * 2048), "application/pdf")},
        headers=auth_headers("landowner"),
    )
    assert too_small.status_code == 400

    invalid_type = client.post(
        "/api/landowner/land/register",
        data={**fields, "document_type": "not-a-document"},
        files={"document": ("land.pdf", io.BytesIO(b"x" * 2048), "application/pdf")},
        headers=auth_headers("landowner"),
    )
    assert invalid_type.status_code == 400

    created = client.post(
        "/api/landowner/land/register",
        data=fields,
        files={"document": ("land.pdf", io.BytesIO(b"x" * 2048), "application/pdf")},
        headers=auth_headers("landowner"),
    )
    assert created.status_code == 201
    body = created.json()
    assert body["verification_status"] == "PENDING"
    assert body["document_filename"] == "land.pdf"
    assert body["area_ha"] > 0.05


def test_land_document_is_admin_only_and_downloadable(
    client, auth_headers, polygon_json, db_session
):
    fields = {
        "geometry": polygon_json,
        "survey_number": "S-2",
        "plot_number": "P-2",
        "village": "Aarey",
        "taluka": "Borivali",
        "district": "Mumbai",
        "document_type": "sale_deed",
        "declared_area_document_ha": "1.0",
    }
    created = client.post(
        "/api/landowner/land/register",
        data=fields,
        files={"document": ("deed.pdf", io.BytesIO(b"document" * 300), "application/pdf")},
        headers=auth_headers("landowner"),
    )
    parcel_id = created.json()["id"]

    assert client.get(
        f"/api/admin/land/{parcel_id}/document",
        headers=auth_headers("landowner"),
    ).status_code == 403
    downloaded = client.get(
        f"/api/admin/land/{parcel_id}/document",
        headers=auth_headers("admin"),
    )
    assert downloaded.status_code == 200
    assert downloaded.content.startswith(b"document")
