"""Helpers run by the installed seasonal_backend Python, outside the EXE."""
from __future__ import annotations

import argparse
from functools import partial
from hashlib import file_digest
from http.client import HTTPConnection, HTTPException
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import logging
import os
from pathlib import Path
import shutil
import socket
import sys
from threading import Event, Thread
from urllib.parse import urlsplit


HOP_HEADERS = {"connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "te",
               "trailer", "transfer-encoding", "upgrade"}
HEALTH_PATH = "/_graduation/ready"


def send_status(name, value):
    print(json.dumps({"check": name, "value": value}, ensure_ascii=True), flush=True)


def use_backend(args):
    backend = Path(args.root) / "seasonal_disease_backend"
    sys.path.insert(0, str(backend))
    os.chdir(backend)
    from dotenv import dotenv_values

    settings = dotenv_values(backend / ".env")
    local_count = "WEATHER_AI_COUNT_V2_PARENT_ENABLED"
    if settings.get(local_count) is None and local_count not in os.environ:
        os.environ[local_count] = "true"
    os.environ["GRADUATION_ENV"] = "production"


def verify_database(args):
    from sqlalchemy import text
    from app.database import engine
    from app.schema_readiness import require_sqlserver_schema

    if engine.dialect.name != "mssql":
        raise ValueError("SQL Server is required")
    with engine.connect() as connection:
        machine, instance, name = connection.execute(text(
            "SELECT CAST(SERVERPROPERTY('MachineName') AS nvarchar(128)), "
            "CAST(SERVERPROPERTY('InstanceName') AS nvarchar(128)), DB_NAME()"
        )).one()
    if (str(machine).casefold() != socket.gethostname().split(".")[0].casefold()
            or str(instance).casefold() != args.instance.casefold() or name != args.database):
        raise ValueError("unexpected SQL Server or database")
    send_status("sql", f"Đã kết nối .\\{instance}")
    if require_sqlserver_schema(engine, require_v028=True) != args.database:
        raise ValueError("unexpected Database v028")
    send_status("database", "Đã xác minh v028")


def preflight(args):
    stage = "python"
    try:
        use_backend(args)
        import sklearn
        import fastapi  # noqa: F401
        import pyodbc  # noqa: F401
        import uvicorn  # noqa: F401
        from app.config import WEATHER_AI_COUNT_V2_PARENT_ENABLED, validate_security_configuration

        if sys.version_info[:2] != (3, 11) or sklearn.__version__ != "1.5.2":
            raise ValueError("Python/model dependency mismatch")
        validate_security_configuration()
        send_status(stage, f"Python {sys.version.split()[0]} · scikit-learn {sklearn.__version__}")
        stage = "database"
        verify_database(args)
        stage = "trees"
        from app.services.forecast_service import MODEL_METADATA_PATH, MODEL_PATH, TRAIN_HISTORY_PATH

        metadata = json.loads(MODEL_METADATA_PATH.read_text(encoding="utf-8"))
        if not TRAIN_HISTORY_PATH.is_file() or metadata["sklearn_training_version"] != sklearn.__version__:
            raise ValueError("Extra Trees resources or version are incorrect")
        with MODEL_PATH.open("rb") as weights:
            if file_digest(weights, "sha256").hexdigest() != metadata["artifact_sha256"]:
                raise ValueError("Extra Trees SHA-256 mismatch")
        send_status(stage, "Đã xác minh tệp và SHA-256")
        stage = "count"
        if not WEATHER_AI_COUNT_V2_PARENT_ENABLED:
            send_status(stage, "Đã tắt trong cấu hình Backend")
        else:
            from app.services.weather_ai_count_catalog import load_count_policy_catalog

            load_count_policy_catalog()
            send_status(stage, "Danh mục hợp lệ · chờ Backend nạp model")
        return 0
    except Exception as exc:
        print(json.dumps({"failed": stage, "type": type(exc).__name__}), flush=True)
        return 1


def listen_for_stop(action):
    # The launcher sends a newline. EOF also requests a safe shutdown if it exits abnormally.
    sys.stdin.readline()
    action()


def backend(args):
    use_backend(args)
    verify_database(args)
    import uvicorn
    from starlette.responses import JSONResponse
    from sqlalchemy.orm import Session
    from app.config import WEATHER_AI_COUNT_V2_PARENT_ENABLED
    from app.database import engine
    from app.main import app
    from app.services.dataset_lifecycle import DatasetBusy, dataset_operation

    draining = Event()
    stopped = Event()
    logger = logging.getLogger("uvicorn.error")

    async def application(scope, receive, send):
        if scope["type"] == "http":
            if scope["path"] == HEALTH_PATH:
                await JSONResponse({"project": args.identity, "role": "backend", "database": args.database,
                                    "count": WEATHER_AI_COUNT_V2_PARENT_ENABLED,
                                    "draining": draining.is_set()}, status_code=503 if draining.is_set() else 200)(scope, receive, send)
                return
            if draining.is_set() and scope["method"] not in {"GET", "HEAD", "OPTIONS"}:
                await JSONResponse({"detail": "Graduation đang dừng. Vui lòng thử lại sau."},
                                   status_code=503)(scope, receive, send)
                return
        await app(scope, receive, send)

    server = uvicorn.Server(uvicorn.Config(application, host="127.0.0.1", port=args.port,
                                          lifespan="on", access_log=False))

    def stop_safely():
        draining.set()
        while not stopped.is_set():
            try:
                with Session(engine, autoflush=False) as db, dataset_operation(db):
                    # Block new Import/Forecast through shutdown and wait for in-flight requests.
                    server.should_exit = True
                    stopped.wait()
                return
            except DatasetBusy:
                logger.info("Shutdown waiting for the active Import or Forecast transaction.")
            except Exception:
                logger.warning("Shutdown waiting to verify the SQL Server transaction lock.")
            stopped.wait(3)

    watcher = Thread(target=listen_for_stop, args=(stop_safely,), daemon=True)
    watcher.start()
    try:
        server.run()
        return 0 if server.started else 1
    finally:
        stopped.set()
        if draining.is_set():
            watcher.join(timeout=3)


class FrontendHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, directory, backend_port, identity):
        self.backend_port = backend_port
        self.identity = identity
        super().__init__(*args, directory=directory)

    def log_message(self, *_):
        pass  # Paths and request bodies are not recorded in launcher logs.

    def end_headers(self):
        self.send_header("X-Content-Type-Options", "nosniff")
        super().end_headers()

    def list_directory(self, _path):
        self.send_error(404)

    def send_head(self):
        path = urlsplit(self.path).path
        if path == HEALTH_PATH:
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            from io import BytesIO

            return BytesIO(json.dumps({"project": self.identity, "role": "frontend"}).encode())
        stage = Path(self.translate_path(self.path))
        if not stage.is_file() and (path == "/" or (not Path(path).suffix and not path.startswith("/assets/"))):
            self.path = "/index.html"
        return super().send_head()

    def proxy(self):
        if not self.path.startswith("/api/") or self.path.startswith("//"):
            self.send_error(404)
            return
        if "Transfer-Encoding" in self.headers:
            self.send_error(411)
            return
        try:
            size = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self.send_error(400)
            return
        if size < 0:
            self.send_error(400)
            return
        conn = HTTPConnection("127.0.0.1", self.backend_port, timeout=180)
        started = False
        try:
            conn.putrequest(self.command, self.path, skip_accept_encoding=True)
            excluded = HOP_HEADERS | {"host", "expect"} | {
                key.strip().lower() for key in self.headers.get("Connection", "").split(",")
            }
            for key, value in self.headers.items():
                if key.lower() not in excluded:
                    conn.putheader(key, value)
            conn.endheaders()
            while size:
                chunk = self.rfile.read(min(size, 65536))
                if not chunk:
                    return
                conn.send(chunk)
                size -= len(chunk)
            response = conn.getresponse()
            self.send_response(response.status)
            excluded = HOP_HEADERS | {"date", "server"} | {
                key.strip().lower() for key in response.getheader("Connection", "").split(",")
            }
            for key, value in response.getheaders():
                if key.lower() not in excluded:
                    self.send_header(key, value)
            self.end_headers()
            started = True
            if self.command != "HEAD":
                shutil.copyfileobj(response, self.wfile, length=65536)
        except (BrokenPipeError, ConnectionResetError):
            pass
        except (OSError, HTTPException):
            if not started:
                self.send_error(502, "Graduation Backend unavailable")
        finally:
            conn.close()

    def do_GET(self):
        if self.path.startswith("/api/"):
            self.proxy()
        else:
            super().do_GET()

    def do_HEAD(self):
        if self.path.startswith("/api/"):
            self.proxy()
        else:
            super().do_HEAD()

    do_POST = do_PUT = do_PATCH = do_DELETE = do_OPTIONS = proxy


def frontend(args):
    handler = partial(FrontendHandler, directory=args.static, backend_port=args.backend_port, identity=args.identity)
    with ThreadingHTTPServer(("127.0.0.1", args.port), handler) as server:
        Thread(target=listen_for_stop, args=(server.shutdown,), daemon=True).start()
        server.serve_forever(poll_interval=0.15)
    return 0


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=("preflight", "backend", "frontend"))
    parser.add_argument("--root", required=True)
    parser.add_argument("--instance", required=True)
    parser.add_argument("--database", required=True)
    parser.add_argument("--identity", required=True)
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--backend-port", type=int, default=8000)
    parser.add_argument("--static")
    args = parser.parse_args()
    return {"preflight": preflight, "backend": backend, "frontend": frontend}[args.action](args)


if __name__ == "__main__":
    raise SystemExit(main())
