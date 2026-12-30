"""Fast loopback contract tests for the production SPA and API proxy."""
from contextlib import contextmanager
from functools import partial
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
import unittest

from runtime import FrontendHandler, HEALTH_PATH


@contextmanager
def listener(handler):
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
        worker = Thread(target=server.serve_forever, kwargs={"poll_interval": 0.01})
        worker.start()
        try:
            yield server.server_port
        finally:
            server.shutdown()
            worker.join()


class StubBackend(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_POST(self):
        size = int(self.headers.get("Content-Length", "0"))
        body = self.rfile.read(size)
        self.send_response(201)
        self.send_header("Content-Type", "application/octet-stream")
        self.send_header("Set-Cookie", "first=1")
        self.send_header("Set-Cookie", "second=2")
        self.send_header("X-Audit-Route", self.path)
        self.end_headers()
        self.wfile.write(body)


def request(port, method, path, payload=None):
    conn = HTTPConnection("127.0.0.1", port, timeout=4)
    try:
        conn.request(method, path, body=payload)
        result = conn.getresponse()
        return result.status, result.getheaders(), result.read()
    finally:
        conn.close()


class RuntimeTests(unittest.TestCase):
    def test_spa_and_missing_asset(self):
        with TemporaryDirectory(prefix="Graduation thử nghiệm ") as directory:
            (Path(directory) / "index.html").write_text("<main>Graduation</main>", encoding="utf-8")
            with listener(partial(FrontendHandler, directory=directory, backend_port=1, identity="qa")) as port:
                status, _, body = request(port, "GET", "/phu-huynh/giai-thich/169?snapshot=sample")
                self.assertEqual((status, body), (200, b"<main>Graduation</main>"))
                self.assertEqual(request(port, "GET", "/assets/missing.js")[0], 404)
                status, _, body = request(port, "GET", HEALTH_PATH)
                self.assertEqual((status, json.loads(body)), (200, {"role": "frontend", "project": "qa"}))

    def test_proxy_streams_request_and_keeps_response_headers(self):
        with TemporaryDirectory() as directory, listener(StubBackend) as api:
            with listener(partial(FrontendHandler, directory=directory, backend_port=api, identity="qa")) as port:
                payload = b"synthetic workbook chunk\r\n" * 9000
                response = request(port, "POST", "/api/probe?type=synthetic", payload)
                self.assertEqual((response[0], response[2]), (201, payload))
                self.assertIn(("X-Audit-Route", "/api/probe?type=synthetic"), response[1])
                self.assertEqual([v for k, v in response[1] if k == "Set-Cookie"], ["first=1", "second=2"])


if __name__ == "__main__":
    unittest.main()
