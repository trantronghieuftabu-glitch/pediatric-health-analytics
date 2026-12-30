import hashlib
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app import config
from app.database import get_db
from app.parent_display_models import V027_CHECKSUM
from app.routers import parent_disease_references, weather_ai_parent_policies
from test_weather_ai_parent_policy import auth, catalog, db  # noqa: F401

SETTINGS = "/api/admin/weather-ai/parent-eligibility/display-settings"
ADMIN = "/api/admin/parent-disease-references"
PUBLIC = "/api/public/parent-disease-references"
LINK = {"title": "Hướng dẫn thử nghiệm", "url": "https://hospital.example/guide/",
        "organization": "Đơn vị thử nghiệm", "description": "Mô tả thử nghiệm", "display_order": 2}


@pytest.fixture
def client(db, catalog, monkeypatch):
    monkeypatch.setattr(config, "WEATHER_AI_COUNT_V2_PARENT_ENABLED", True)
    monkeypatch.setattr(weather_ai_parent_policies, "load_count_policy_catalog", lambda: catalog)
    app = FastAPI()
    app.include_router(parent_disease_references.router)
    app.include_router(weather_ai_parent_policies.router)
    app.dependency_overrides[get_db] = lambda: db
    with TestClient(app) as http:
        yield http


def test_admin_limit_defaults_validates_and_persists(client):
    assert client.get(SETTINGS, headers=auth()).json() == {"max_groups": 5, "version": 0}
    assert client.patch(SETTINGS, headers=auth(), json={"max_groups": 20, "expected_version": 0}).status_code == 422
    saved = client.patch(SETTINGS, headers=auth(), json={"max_groups": 8, "expected_version": 0})
    assert saved.json() == {"max_groups": 8, "version": 1}
    assert client.patch(SETTINGS, headers=auth(), json={"max_groups": 3, "expected_version": 0}).status_code == 409
    assert client.get(SETTINGS, headers=auth()).json() == saved.json()


@pytest.mark.parametrize("user", ["staff", "restricted"])
def test_admin_permission_guards_both_resources(client, user):
    denied = auth(user)
    assert client.get(SETTINGS, headers=denied).status_code == 403
    assert client.patch(SETTINGS, headers=denied, json={"max_groups": 3, "expected_version": 0}).status_code == 403
    assert client.get(ADMIN + "/groups", headers=denied).status_code == 403
    assert client.post(ADMIN + "/169", headers=denied, json=LINK).status_code == 403
    assert client.get(ADMIN + "/groups").status_code == 401


def test_links_validate_group_url_and_public_visibility(client, catalog):
    assert len(client.get(ADMIN + "/groups", headers=auth()).json()) == 221
    other = next(key for key in catalog.by_id if key != "169")
    group, public = ADMIN + "/169", PUBLIC + "/169"
    assert client.post(ADMIN + "/unsupported", headers=auth(), json=LINK).status_code == 404
    for url in ("http://hospital.example/guide", "javascript:alert(1)", "https://user:pass@hospital.example/a"):
        assert client.post(group, headers=auth(), json={**LINK, "url": url}).status_code == 422
    assert client.post(group, headers=auth(), json={**LINK, "topic_id": 1}).status_code == 422
    added = client.post(group, headers=auth(), json=LINK)
    assert added.status_code == 201, added.text
    row = added.json()
    assert row["created_by"] == 2 and row["url"] == LINK["url"].rstrip("/") and not row["visible"]
    assert client.post(group, headers=auth(), json={**LINK, "url": row["url"]}).status_code == 409
    assert client.get(public).json() == []
    url = f"{group}/{row['id']}"
    published = {**LINK, "visible": True, "expected_version": 1}
    assert client.patch(url, headers=auth(), json=published).json()["version"] == 2
    assert client.patch(f"{ADMIN}/{other}/{row['id']}", headers=auth(), json={**published, "expected_version": 2}).status_code == 409
    response = client.get(public)
    assert response.headers["Cache-Control"] == "no-store"
    assert response.json() == [{key: row[key] for key in ("id", "disease_group_id", "title", "url", "organization", "description")}]
    assert client.get(f"{PUBLIC}/{other}").json() == []
    assert client.patch(url, headers=auth(), json=published).status_code == 409
    assert client.patch(url, headers=auth(), json={**published, "visible": False, "expected_version": 2}).status_code == 200
    assert client.get(public).json() == []
    assert client.delete(url + "?expected_version=2", headers=auth()).status_code == 409
    assert client.delete(url + "?expected_version=3", headers=auth()).status_code == 204
    assert client.get(group, headers=auth()).json() == []


def test_v027_checksum_covers_additive_ddl():
    migration = (Path(__file__).resolve().parents[1] / "migrations/v027_parent_display.sql").read_text(encoding="utf8")
    ddl = migration.split("-- BEGIN PARENT DISPLAY DDL\n", 1)[1].split("        -- END PARENT DISPLAY DDL", 1)[0]
    assert hashlib.sha256(ddl.encode()).hexdigest() == V027_CHECKSUM
    assert ddl.count("CREATE TABLE") == 2
    assert "topic_id" not in ddl and "factor_type" not in ddl
