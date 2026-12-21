"""Local launcher configuration, process ownership and readiness checks."""
from __future__ import annotations

import ctypes
from ctypes import wintypes
from dataclasses import dataclass
from hashlib import sha256
from http.client import HTTPConnection, HTTPException
import json
import os
from pathlib import Path
import socket
import subprocess
import time
from urllib.parse import quote_plus

import psutil


HEALTH_PATH = "/_graduation/ready"
CREATE_NO_WINDOW = 0x08000000
DATABASE = "Graduation_PediatricHealth"
BACKEND_TITLE = "Seasonal Disease Forecast API"


class LaunchError(RuntimeError):
    pass


def locate_python():
    registration = Path.home() / ".conda" / "environments.txt"
    try:
        locations = registration.read_text(encoding="utf-8-sig").splitlines()
    except OSError:
        locations = []
    for value in locations:
        prefix = Path(value.strip())
        candidate = prefix / "python.exe"
        if prefix.name.casefold() == "seasonal_backend" and candidate.is_file():
            return candidate.resolve()
    raise LaunchError("Không tìm thấy Python của seasonal_backend. Khai báo python trong launcher.json.")


@dataclass(frozen=True)
class Settings:
    config: Path
    root: Path
    runtime: Path
    static: Path
    python: Path
    database: str
    instance: str

    @classmethod
    def load(cls, config: Path):
        try:
            values = json.loads(config.read_text(encoding="utf-8-sig"))
            python = values.get("python")
            def resolve(path):
                return (config.parent / path).resolve()

            database = values.get("database", DATABASE)
            if database != DATABASE and not (database.startswith(DATABASE + "_Verification_") and database.isascii()
                                             and database.replace("_", "").isalnum()):
                raise LaunchError("Cấu hình chỉ chấp nhận Database Graduation chính hoặc Database QA riêng.")
            return cls(config, resolve(values["project_root"]), resolve(values.get("runtime_script", "runtime.py")),
                       resolve(values.get("frontend_build", "runtime/frontend")),
                       resolve(python) if python else locate_python(), database, values.get("sql_instance", "SQLEXPRESS"))
        except (OSError, ValueError, KeyError, TypeError, AttributeError):
            raise LaunchError("Không đọc được cấu hình launcher.json.") from None

    @property
    def backend(self):
        return self.root / "seasonal_disease_backend"

    @property
    def identity(self):
        key = f"{os.path.normcase(str(self.root))}|{self.database}"
        return sha256(key.encode("utf-8")).hexdigest()

    def validate_paths(self):
        for path, message in (
            (self.python, "Không tìm thấy Python của seasonal_backend."),
            (self.backend / ".env", "Không tìm thấy .env hiện có của Backend."),
            (self.backend / "app" / "main.py", "Không tìm thấy source Backend Graduation."),
            (self.runtime, "Thiếu runtime.py của Launcher."),
            (self.static / "index.html", "Thiếu bản Frontend production build."),
        ):
            if not path.is_file():
                raise LaunchError(message)

    def environment(self):
        env = os.environ.copy()
        for key in ("DATABASE_URL", "SECRET_KEY", "WEATHER_AI_COUNT_V2_PARENT_ENABLED", "PYTHONPATH", "PYTHONHOME"):
            env.pop(key, None)
        prefix = self.python.parent
        env["PATH"] = os.pathsep.join([str(prefix), str(prefix / "Library" / "bin"), str(prefix / "Scripts"), env.get("PATH", "")])
        env.update(PYTHONUTF8="1", PYTHONUNBUFFERED="1", PYTHONDONTWRITEBYTECODE="1", GRADUATION_ENV="production")
        if self.database != DATABASE:
            odbc = (f"DRIVER={{ODBC Driver 18 for SQL Server}};SERVER=.\\{self.instance};DATABASE={self.database};"
                    "Trusted_Connection=yes;TrustServerCertificate=yes;")
            env["DATABASE_URL"] = "mssql+pyodbc:///?odbc_connect=" + quote_plus(odbc)
        return env

    def command(self, role, port):
        return [str(self.python), str(self.runtime), role, "--root", str(self.root), "--instance", self.instance,
                "--database", self.database, "--identity", self.identity, "--port", str(port),
                "--backend-port", "8000", "--static", str(self.static)]


def port_open(port):
    with socket.socket() as probe:
        probe.settimeout(0.3)
        return probe.connect_ex(("127.0.0.1", port)) == 0


def request(port, path):
    conn = HTTPConnection("127.0.0.1", port, timeout=2)
    try:
        conn.request("GET", path, headers={"Connection": "close"})
        response = conn.getresponse()
        if response.status != 200:
            return None
        return response.read(2 * 1024 * 1024)
    except (OSError, HTTPException):
        return None
    finally:
        conn.close()


def json_response(port, path):
    body = request(port, path)
    if body:
        try:
            return json.loads(body)
        except (ValueError, UnicodeError):
            pass


def matching_process(settings, port, role):
    """Only reuse unmarked development servers from this local checkout."""
    try:
        for row in psutil.net_connections(kind="tcp4"):
            if row.status != psutil.CONN_LISTEN or row.laddr != ("127.0.0.1", port) or not row.pid:
                continue
            process = psutil.Process(row.pid)
            cwd = Path(process.cwd()).resolve()
            args = process.cmdline()
            if role == "backend":
                if (cwd != settings.backend or Path(process.exe()).resolve() != settings.python
                        or "app.main:app" not in args or not any("uvicorn" in arg.lower() for arg in args)):
                    continue
                if process.environ().get("DATABASE_URL") != settings.environment().get("DATABASE_URL"):
                    continue
                schema = json_response(port, "/openapi.json")
                return (isinstance(schema, dict) and schema.get("info", {}).get("title") == BACKEND_TITLE
                        and {"/api/public/parent-count-v2", "/api/forecast/job-status"} <= schema.get("paths", {}).keys())
            if cwd == settings.root / "pediatric-health-web" and any("vite" in arg.lower() for arg in args):
                return True
    except (OSError, psutil.Error):
        pass
    return False


class Controller:
    ports = {"backend": 8000, "frontend": 5173}

    def __init__(self, settings, logs, status):
        self.settings = settings
        self.logs = logs
        self.status = status
        self.owned: dict[str, subprocess.Popen] = {}
        self.reused: set[str] = set()
        self.logs.mkdir(parents=True, exist_ok=True)

    def _spawn(self, action, port, stdout):
        # A PyInstaller parent changes DLL lookup on Windows. Use the external environment's DLLs.
        if os.name == "nt":
            ctypes.windll.kernel32.SetDllDirectoryW(None)
        return subprocess.Popen(self.settings.command(action, port), cwd=self.settings.backend,
                                env=self.settings.environment(), shell=False, stdin=subprocess.PIPE,
                                stdout=stdout, stderr=subprocess.STDOUT, creationflags=CREATE_NO_WINDOW,
                                bufsize=0)

    def preflight(self):
        self.settings.validate_paths()
        self.status("message", "Đang kiểm tra Python, SQL Server và tài nguyên AI…")
        proc = self._spawn("preflight", 8000, subprocess.PIPE)
        try:
            output, _ = proc.communicate(timeout=55)
        except subprocess.TimeoutExpired:
            proc.kill()
            output, _ = proc.communicate()
            with (self.logs / "launcher.log").open("ab") as log:
                log.write(output)
            raise LaunchError("Kiểm tra môi trường quá thời gian. Kiểm tra SQL Server và nhật ký.") from None
        with (self.logs / "launcher.log").open("ab") as log:
            log.write(output)
        messages = {
            "python": "Kiểm tra Python 3.11, scikit-learn 1.5.2, dependency và cấu hình Backend.",
            "database": "Kiểm tra SQL Server local, Database đích và migration v028.",
            "trees": "Kiểm tra tệp Extra Trees, metadata và workbook tham chiếu được cấp riêng.",
            "count": "Kiểm tra danh mục và gói tài nguyên Count V2.",
        }
        for line in output.decode("utf-8", errors="replace").splitlines():
            try:
                entry = json.loads(line)
            except ValueError:
                continue
            if "check" in entry:
                self.status(entry["check"], entry["value"])
            if "failed" in entry:
                self.status(entry["failed"], "Lỗi kiểm tra")
                raise LaunchError(messages.get(entry["failed"], "Kiểm tra môi trường thất bại."))
        if proc.returncode:
            raise LaunchError("Không chạy được Python hoặc kiểm tra môi trường. Xem nhật ký.")

    def _marker(self, role):
        value = json_response(self.ports[role], HEALTH_PATH)
        if (isinstance(value, dict) and value.get("role") == role and value.get("project") == self.settings.identity
                and (role != "backend" or value.get("database") == self.settings.database)):
            return value

    def _frontend_works(self):
        page = request(5173, "/phu-huynh/du-bao")
        api = json_response(5173, "/api/public/weather-options")
        return bool(page and b'id="root"' in page and isinstance(api, dict) and api.get("age_groups"))

    def ready(self):
        return bool(json_response(8000, "/") and self._frontend_works())

    def _spawn_service(self, role):
        self.status(role, "Đang khởi động…")
        with (self.logs / f"{role}.log").open("ab") as log:
            log.write(f"\n--- {time.strftime('%Y-%m-%d %H:%M:%S')} ({role}) ---\n".encode())
            self.owned[role] = self._spawn(role, self.ports[role], log)
        proc = self.owned[role]
        deadline = time.monotonic() + (100 if role == "backend" else 20)
        while time.monotonic() < deadline:
            if proc.poll() is not None:
                raise LaunchError(f"{role.capitalize()} thoát khi khởi động. Xem {role}.log.")
            if marker := self._marker(role):
                if role != "frontend" or self._frontend_works():
                    return marker
            time.sleep(0.25)
        raise LaunchError(f"{role.capitalize()} chưa sẵn sàng. Xem {role}.log.")

    def start(self):
        self.owned = {role: proc for role, proc in self.owned.items() if proc.poll() is None}
        candidates = {}
        for role, port in self.ports.items():
            if port_open(port):
                marker = self._marker(role)
                if marker is None and not matching_process(self.settings, port, role):
                    raise LaunchError(f"Cổng {port} đang bị chiếm hoặc dịch vụ chưa sẵn sàng. Kiểm tra tiến trình trước khi thử lại.")
                candidates[role] = marker or {}
        self.preflight()
        self.reused = set(candidates) - self.owned.keys()
        launched = set()
        try:
            for role in self.ports:
                if role in candidates:
                    if role == "frontend" and not self._frontend_works():
                        raise LaunchError("Frontend đang chạy nhưng routing hoặc proxy API chưa sẵn sàng.")
                    self.status(role, "Đang chạy · dùng lại" if role in self.reused else "Sẵn sàng")
                    marker = candidates[role]
                else:
                    launched.add(role)
                    marker = self._spawn_service(role)
                    self.status(role, "Sẵn sàng")
                if role == "backend" and marker.get("count"):
                    self.status("count", "Đã nạp · sẵn sàng")
            if not self.ready():
                raise LaunchError("Frontend chưa thể truy cập Backend qua proxy API.")
        except Exception:
            self.stop(launched)
            raise

    def stop(self, roles=None):
        chosen = self.owned.keys() if roles is None else roles
        for role in ("backend", "frontend"):
            proc = self.owned.get(role) if role in chosen else None
            if proc is None:
                continue
            if proc.poll() is None:
                self.status(role, "Đang dừng an toàn…")
                if proc.stdin and not proc.stdin.closed:
                    try:
                        proc.stdin.write(b"stop\n")
                    except OSError:
                        pass
                    finally:
                        proc.stdin.close()
                if role == "backend":
                    while proc.poll() is None:
                        self.status("message", "Đang chờ Backend kết thúc tác vụ hoặc xác minh khóa SQL…")
                        time.sleep(1)
                else:
                    try:
                        proc.wait(timeout=8)
                    except subprocess.TimeoutExpired:
                        proc.terminate()  # Frontend is a stateless proxy and only our process is stopped.
                        proc.wait(timeout=5)
            elif proc.stdin and not proc.stdin.closed:
                proc.stdin.close()
            self.owned.pop(role, None)
            self.status(role, "Đã dừng")


def instance_mutex():
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    acquire = kernel.CreateMutexW
    acquire.argtypes = (wintypes.LPVOID, wintypes.BOOL, wintypes.LPCWSTR)
    acquire.restype = wintypes.HANDLE
    handle = acquire(None, False, "Local\\GraduationLauncher-8000-5173")
    if not handle:
        raise LaunchError("Không thể mở khóa phiên Launcher.")
    if ctypes.get_last_error() == 183:
        kernel.CloseHandle.argtypes = (wintypes.HANDLE,)
        kernel.CloseHandle(handle)
        raise LaunchError("Graduation Launcher đang mở. Hãy dùng cửa sổ hiện tại.")
    return handle
