from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from app.database import get_db
from app.models import DiseaseCode, DiseaseKnowledge
from app.routers.public import router


def test_scope_metadata_is_opt_in_and_does_not_expose_the_source_file():
    engine = create_engine("sqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    DiseaseCode.__table__.create(engine)
    DiseaseKnowledge.__table__.create(engine)
    try:
        with Session(engine) as session:
            session.add_all([
                DiseaseKnowledge(id=1, disease_group="Import", title="Import", source="Excel: internal.xlsx; MANHOMBAOCAO=Z38, Z39"),
                DiseaseKnowledge(id=2, disease_group="Catalog", title="Catalog"),
                DiseaseKnowledge(id=3, disease_group="Ambiguous", title="Ambiguous"),
                DiseaseCode(icd_code="J00", group_name="Catalog", report_group_code="J00-J06"),
                DiseaseCode(icd_code="J03", group_name="Ambiguous", report_group_code="J03"),
                DiseaseCode(icd_code="J04", group_name="Ambiguous", report_group_code="J04"),
            ])
            session.commit()

        def session_override():
            with Session(engine) as session:
                yield session

        app = FastAPI()
        app.include_router(router)
        app.dependency_overrides[get_db] = session_override
        with TestClient(app) as client:
            regular = client.get("/api/public/disease-knowledge").json()
            scoped = client.get("/api/public/disease-knowledge?symptom_scope=true").json()
        assert regular == [{k: v for k, v in row.items() if k != "report_group_code"} for row in scoped]
        assert {row["id"]: row["report_group_code"] for row in scoped} == {1: "Z38,Z39", 2: "J00-J06", 3: None}
        assert all("source" not in row for row in scoped)
    finally:
        engine.dispose()
