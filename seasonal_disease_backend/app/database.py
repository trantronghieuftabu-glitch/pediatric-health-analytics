"""Configured storage with dialect-scoped options and explicit schema ownership."""
import os
from pathlib import Path
from sqlalchemy import create_engine, event
from sqlalchemy.engine import make_url
from sqlalchemy.orm import sessionmaker, DeclarativeBase
from app.config import load_backend_environment
from app import sqlserver_dialect  # register the dialect-only Boolean predicate adapter

PROJECT_ROOT = Path(__file__).resolve().parent.parent
DB_PATH = PROJECT_ROOT / "database.db"
load_backend_environment()
DATABASE_URL = os.getenv("DATABASE_URL", f"sqlite:///{DB_PATH}").strip()


def build_engine(url, **options):
    dialect = make_url(url).get_backend_name()
    if dialect not in {"sqlite", "mssql"}:
        raise ValueError("Supported database engines: sqlite, mssql")
    if dialect == "sqlite":
        options.setdefault("connect_args", {"check_same_thread": False})
    else:
        options.setdefault("pool_pre_ping", True)
        options.setdefault("fast_executemany", True)
        options.setdefault("hide_parameters", True)
    value = create_engine(url, **options)
    if dialect == "sqlite":
        @event.listens_for(value, "connect")
        def foreign_keys(connection, _record):
            cursor = connection.cursor()
            cursor.execute("PRAGMA foreign_keys=ON")
            cursor.close()
    return value


engine = build_engine(DATABASE_URL)
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


class Base(DeclarativeBase):
    pass


def get_db():
    db = SessionLocal()
    try:
        yield db
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()
