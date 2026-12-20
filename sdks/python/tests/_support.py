"""Shared helpers for the pixelhook test-suite (stdlib only)."""

from __future__ import annotations

import io
import json
import os
import sys
import threading
import urllib.error
import urllib.parse
from email.message import Message
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Callable

# Make ``import pixelhook`` work when running from the SDK folder without installing it.
_SDK_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _SDK_ROOT not in sys.path:
    sys.path.insert(0, _SDK_ROOT)


# --------------------------------------------------------------------------- mock transport


class FakeResponse(io.BytesIO):
    """Mimics the context-manager object returned by ``OpenerDirector.open``."""

    def __init__(self, body: bytes = b"", status: int = 200):
        super().__init__(body)
        self.status = status

    def __enter__(self) -> FakeResponse:
        return self

    def __exit__(self, *exc: object) -> None:
        self.close()


class RecordingOpener:
    """Drop-in replacement for ``client._opener`` that records requests."""

    def __init__(self) -> None:
        self.requests: list[Any] = []
        self.timeouts: list[Any] = []
        self._responses: list[Callable[[Any], FakeResponse]] = []

    def queue_json(self, body: Any, status: int = 200) -> None:
        payload = json.dumps(body).encode("utf-8")
        self._responses.append(lambda _req: FakeResponse(payload, status))

    def queue_bytes(self, body: bytes) -> None:
        self._responses.append(lambda _req: FakeResponse(body))

    def queue_http_error(
        self, status: int, body: bytes | str, headers: dict[str, str] | None = None
    ) -> None:
        raw = body.encode("utf-8") if isinstance(body, str) else body
        hdrs = Message()
        for name, value in (headers or {}).items():
            hdrs[name] = value

        def raise_error(req: Any) -> FakeResponse:
            raise urllib.error.HTTPError(req.full_url, status, "error", hdrs, io.BytesIO(raw))

        self._responses.append(raise_error)

    def queue_exception(self, exc: BaseException) -> None:
        def raise_exc(_req: Any) -> FakeResponse:
            raise exc

        self._responses.append(raise_exc)

    def open(self, req: Any, timeout: Any = None) -> FakeResponse:
        self.requests.append(req)
        self.timeouts.append(timeout)
        if self._responses:
            return self._responses.pop(0)(req)
        return FakeResponse(b'{"ok": true}')

    @property
    def last(self) -> Any:
        return self.requests[-1]


def request_json(req: Any) -> Any:
    return None if req.data is None else json.loads(req.data.decode("utf-8"))


# --------------------------------------------------------------------------- fake API server


class Recorded:
    def __init__(self, method: str, path: str, headers: dict[str, str], body: bytes):
        self.method = method
        self.raw_path = path
        parsed = urllib.parse.urlsplit(path)
        self.path = parsed.path
        self.query = dict(urllib.parse.parse_qsl(parsed.query, keep_blank_values=True))
        self.headers = headers
        self.raw_body = body
        try:
            self.json = json.loads(body) if body else None
        except ValueError:
            self.json = None


Handler = Callable[[Recorded, BaseHTTPRequestHandler], None]


def send_json(h: BaseHTTPRequestHandler, status: int, body: Any) -> None:
    payload = json.dumps(body).encode("utf-8")
    h.send_response(status)
    h.send_header("Content-Type", "application/json")
    h.send_header("Content-Length", str(len(payload)))
    h.end_headers()
    h.wfile.write(payload)


class FakePixelhookApi:
    """A threaded ``http.server`` emulating the Pixelhook REST contract.

    * ``/api/v1/*`` requires ``Authorization: Bearer <api_key>``.
    * Errors use ``{"error": {"code", "message"}}`` envelopes.
    * Unknown routes respond ``404``; register custom routes with :meth:`on`.
    """

    def __init__(self, api_key: str = "ph_test_key", host: str = "127.0.0.1"):
        self.api_key = api_key
        self.requests: list[Recorded] = []
        self.routes: dict[tuple[str, str], Handler] = {}
        self._lock = threading.Lock()
        api = self

        class _Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, *args: Any) -> None:  # silence test output
                pass

            def _handle(self) -> None:
                length = int(self.headers.get("Content-Length") or 0)
                body = self.rfile.read(length) if length else b""
                rec = Recorded(self.command, self.path, dict(self.headers.items()), body)
                with api._lock:
                    api.requests.append(rec)
                api._dispatch(rec, self)

            do_GET = do_POST = do_PATCH = do_PUT = do_DELETE = _handle

        self.server = ThreadingHTTPServer((host, 0), _Handler)
        self.server.daemon_threads = True
        self.port = self.server.server_address[1]
        self.base_url = f"http://{host}:{self.port}"
        self._thread = threading.Thread(target=self.server.serve_forever, daemon=True)

    def __enter__(self) -> FakePixelhookApi:
        self._thread.start()
        return self

    def __exit__(self, *exc: object) -> None:
        self.server.shutdown()
        self.server.server_close()

    def on(self, method: str, path: str, handler: Handler) -> None:
        self.routes[(method.upper(), path)] = handler

    def _dispatch(self, rec: Recorded, h: BaseHTTPRequestHandler) -> None:
        custom = self.routes.get((rec.method, rec.path))
        if custom is not None:
            custom(rec, h)
            return
        if rec.path.startswith("/api/v1/"):
            if rec.headers.get("Authorization") != f"Bearer {self.api_key}":
                send_json(h, 401, {"error": {"code": "unauthorized", "message": "Invalid API key"}})
                return
            if rec.raw_body and rec.headers.get("Content-Type") != "application/json":
                send_json(h, 415, {"error": {"code": "unsupported_media_type", "message": "JSON"}})
                return
        result = default_route(rec)
        if result is None:
            send_json(h, 404, {"error": {"code": "not_found", "message": f"No route {rec.path}"}})
            return
        status, body = result
        if isinstance(body, bytes):
            h.send_response(status)
            h.send_header("Content-Type", "application/octet-stream")
            h.send_header("Content-Length", str(len(body)))
            h.end_headers()
            h.wfile.write(body)
        else:
            send_json(h, status, body)


_DIAGNOSTICS = {
    "consoleErrors": [],
    "failedRequests": 0,
    "challengeDetected": False,
    "zeroRetention": False,
    "workerMode": "local_chromium",
}


def default_route(rec: Recorded) -> tuple[int, Any] | None:
    """Default responses; shapes mirror the Pixelhook API responses.

    Request bodies are inspected through ``FakePixelhookApi.requests``, never echoed back.
    """
    m, p = rec.method, rec.path
    parts = p.split("/")
    last = urllib.parse.unquote(parts[-1]) if parts else ""
    body = rec.json if isinstance(rec.json, dict) else {}
    if m == "POST" and p == "/api/v1/captures":
        return 202, {
            "id": "cap_1",
            "status": "queued",
            "statusUrl": "/api/v1/captures/cap_1",
            "zeroRetention": False,
            "estimatedCredits": 1,
        }
    if m == "GET" and p == "/api/v1/captures":
        return 200, {"captures": []}
    if m == "POST" and p == "/api/v1/captures/batch":
        urls = body.get("urls", [])
        return 202, {
            "batchId": "bat_1",
            "status": "queued",
            "total": len(urls),
            "statusUrl": "/api/v1/captures/batch/bat_1",
        }
    if m == "POST" and p == "/api/v1/captures/translate":
        return 200, {
            "config": {"formats": ["png"], "colorScheme": "dark"},
            "explanation": ["Dark mode"],
            "estimatedCredits": 1,
        }
    if m == "GET" and p.startswith("/api/v1/captures/batch/") and len(parts) == 6:
        return 200, {
            "batch": {
                "id": last,
                "total": 0,
                "completed": 0,
                "failed": 0,
                "status": "completed",
                "items": [],
            }
        }
    if m == "GET" and p.startswith("/api/v1/captures/") and p.endswith("/artifact"):
        return 200, bytes([0x89, 0x50, 0x4E, 0x47, 0x00, 0xFF, 1 if rec.query.get("kind") else 0])
    if m == "GET" and p.startswith("/api/v1/captures/") and len(parts) == 5:
        if last == "missing":
            return 404, {"error": {"code": "CAPTURE_NOT_FOUND", "message": "Capture not found"}}
        if last != "cap_1":
            return 200, {"capture": {"id": last, "status": "completed"}}
        return 200, {
            "capture": {
                "id": last,
                "status": "completed",
                "zeroRetention": False,
                "creditsCharged": 1,
                "durationMs": 1234,
                "httpStatus": 200,
                "pageTitle": "Example Domain",
                "extractedJson": {"markdown": "# Example Domain"},
                "hasArtifact": True,
            }
        }
    if m == "POST" and p == "/api/v1/render/sign":
        return 200, {
            "signedUrl": "https://pixelhook.dev/api/v1/render?sig=x",
            "relativePath": "/api/v1/render?sig=x",
            "expiresAt": "2030-01-01T00:00:00.000Z",
            "htmlEmbed": (
                '<img src="https://pixelhook.dev/api/v1/render?sig=x" '
                'alt="Website screenshot" loading="lazy" />'
            ),
        }
    if p == "/api/v1/flows":
        if m == "GET":
            return 200, {"flows": []}
        if m == "POST":
            return 201, {"flow": {"id": "flow_1", **body}}
    if p.startswith("/api/v1/flows/"):
        if p.endswith("/run") and m == "POST":
            return 202, {
                "id": "run_1",
                "status": "queued",
                "statusUrl": f"/api/v1/flows/{parts[4]}/runs/run_1",
            }
        if len(parts) == 7 and parts[5] == "runs" and m == "GET":
            return 200, {
                "run": {
                    "id": last,
                    "flowId": urllib.parse.unquote(parts[4]),
                    "status": "completed",
                    "pagesCaptured": 1,
                    "creditsCharged": 1,
                    "errorMessage": None,
                },
                "captures": [],
            }
        if p.endswith("/runs") and m == "GET":
            return 200, {
                "runs": [],
                "captures": [],
                "metrics": {"totalRuns": 0, "completedRuns": 0, "failedRuns": 0},
            }
        if len(parts) == 5 and m == "PATCH":
            return 200, {"flow": {"id": last, **body}}
        if len(parts) == 5 and m == "DELETE":
            return 200, {"ok": True, "deletedFlowId": last}
    if m == "GET" and p == "/api/v1/runs":
        return 200, {
            "runs": [],
            "summary": {"totalRuns": 0, "succeededRuns": 0, "failedRuns": 0, "runningRuns": 0},
            "total": 0,
            "limit": min(int(rec.query.get("limit", 50)), 200),
            "offset": int(rec.query.get("offset", 0)),
        }
    if m == "POST" and p == "/api/v1/audits":
        return 202, {
            "id": "aud_1",
            "status": "queued",
            "statusUrl": "/api/v1/audits/aud_1",
            "estimatedCredits": 2,
        }
    if m == "GET" and p.startswith("/api/v1/audits/") and len(parts) == 5:
        return 200, {
            "audit": {
                "id": last,
                "status": "completed",
                "targetUrl": "https://a.com",
                "creditsCharged": 2,
                "scores": {"performance": 90},
                "findings": [],
            }
        }
    if m == "POST" and p == "/api/v1/comparisons":
        profiles = body.get("profiles", [])
        return 202, {
            "id": "cmp_1",
            "status": "queued",
            "statusUrl": "/api/v1/comparisons/cmp_1",
            "zeroRetention": False,
            "estimatedCredits": len(profiles),
        }
    if m == "GET" and p.startswith("/api/v1/comparisons/") and len(parts) == 5:
        profiles = ["desktop", "iphone_15_pro"]
        return 200, {
            "comparison": {
                "id": last,
                "status": "completed",
                "url": "https://a.com",
                "zeroRetention": False,
                "creditsCharged": len(profiles),
                "summary": {
                    "profilesCompared": len(profiles),
                    "succeeded": len(profiles),
                    "textLengthDeltaMax": 0,
                },
                "results": [
                    {
                        "profile": profile,
                        "status": "completed",
                        "durationMs": 1000 + idx * 100,
                        "viewport": {"width": 1440, "height": 900},
                        "pageTitle": "Example",
                        "textLength": 100,
                        "imageBase64": None,
                        "imageMime": None,
                        "contentParityPct": 100,
                        "latencyDeltaMs": idx * 100,
                    }
                    for idx, profile in enumerate(profiles)
                ],
            }
        }
    if m == "GET" and p == "/api/v1/capabilities":
        return 200, {
            "service": "Pixelhook Website Capture & Intelligence API",
            "version": "1.0.0",
            "formats": ["png", "pdf"],
        }
    return None
