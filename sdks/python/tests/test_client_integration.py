"""Wire-level tests against a real local ``http.server`` emulating the Pixelhook API."""

from __future__ import annotations

import contextlib
import hashlib
import hmac
import json
import os
import threading
import time
import unittest
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from _support import FakePixelhookApi, Recorded, send_json

import pixelhook
from pixelhook import (
    PixelhookClient,
    PixelhookConnectionError,
    PixelhookError,
    verify_webhook,
    verify_webhook_signature,
)

API_KEY = "ph_test_key"

_PROXY_VARS = ("http_proxy", "HTTP_PROXY", "all_proxy", "ALL_PROXY")
_saved_proxy_env: dict[str, str] = {}


def setUpModule() -> None:
    # urllib honours *_proxy env vars; make sure loopback traffic is never proxied.
    for name in _PROXY_VARS:
        if name in os.environ:
            _saved_proxy_env[name] = os.environ.pop(name)


def tearDownModule() -> None:
    os.environ.update(_saved_proxy_env)


class IntegrationTestCase(unittest.TestCase):
    api: FakePixelhookApi

    @classmethod
    def setUpClass(cls) -> None:
        cls.api = FakePixelhookApi(api_key=API_KEY).__enter__()

    @classmethod
    def tearDownClass(cls) -> None:
        cls.api.__exit__(None, None, None)

    def setUp(self) -> None:
        self.api.requests.clear()
        self.api.routes.clear()
        # Trailing slashes must be stripped before path concatenation.
        # Retries get their own tests (RetryWireTests); here every response is final.
        self.client = PixelhookClient(
            API_KEY, base_url=self.api.base_url + "//", timeout=5, max_retries=0
        )


class WireTests(IntegrationTestCase):
    def test_capture_request_on_the_wire(self) -> None:
        res = self.client.capture(url="https://example.com", formats=["png", "markdown"])
        self.assertEqual(res["id"], "cap_1")
        self.assertEqual(res["extractedJson"]["markdown"], "# Example Domain")
        self.assertEqual(
            [(r.method, r.raw_path) for r in self.api.requests],
            [("POST", "/api/v1/captures"), ("GET", "/api/v1/captures/cap_1")],
        )
        req = self.api.requests[0]
        self.assertEqual((req.method, req.raw_path), ("POST", "/api/v1/captures"))
        self.assertEqual(req.headers["Authorization"], f"Bearer {API_KEY}")
        self.assertEqual(req.headers["Content-Type"], "application/json")
        self.assertEqual(int(req.headers["Content-Length"]), len(req.raw_body))
        self.assertEqual(
            req.json,
            {
                "url": "https://example.com",
                "formats": ["png", "markdown"],
                "deviceProfile": "desktop",
                "fullPage": False,
                "colorScheme": "light",
            },
        )
        self.assertEqual(req.headers["User-Agent"], f"pixelhook-python/{pixelhook.__version__}")
        self.assertEqual(req.headers["X-Pixelhook-Client"], req.headers["User-Agent"])

    def test_get_has_no_body(self) -> None:
        self.client.capabilities()
        req = self.api.requests[0]
        self.assertEqual(req.method, "GET")
        self.assertEqual(req.raw_body, b"")

    def test_every_method_end_to_end(self) -> None:
        c = self.client
        self.assertEqual(c.capture_batch(["https://a.com", "https://b.com"])["total"], 2)
        self.assertEqual(c.get_batch("bat/1")["batch"]["id"], "bat/1")
        self.assertEqual(c.list_captures(limit=3, project_id="p 1"), {"captures": []})
        self.assertEqual(
            c.get_capture("cap_7"), {"capture": {"id": "cap_7", "status": "completed"}}
        )
        self.assertEqual(c.translate_instruction("dark")["config"]["colorScheme"], "dark")
        self.assertIn("relativePath", c.sign_render_url("https://a.com"))
        self.assertEqual(c.list_flows("proj&1"), {"flows": []})
        self.assertEqual(c.create_flow({"name": "F"})["flow"], {"id": "flow_1", "name": "F"})
        self.assertEqual(c.update_flow("flow_1", {"name": "G"})["flow"]["name"], "G")
        self.assertEqual(c.run_flow("flow_1")["run"]["id"], "run_1")
        self.assertEqual(c.get_flow_runs("flow_1")["runs"], [])
        self.assertEqual(c.delete_flow("flow_1"), {"ok": True, "deletedFlowId": "flow_1"})
        runs = c.list_runs("p", status="failed", limit=10, offset=20)
        self.assertEqual((runs["total"], runs["limit"], runs["offset"]), (0, 10, 20))
        self.assertEqual(c.audit("https://a.com")["scores"], {"performance": 90})
        cmp = c.compare("https://a.com")
        self.assertEqual(
            [(r["profile"], r["contentParityPct"], r["latencyDeltaMs"]) for r in cmp["results"]],
            [("desktop", 100, 0), ("iphone_15_pro", 100, 100)],
        )
        self.assertEqual(c.capabilities()["formats"], ["png", "pdf"])

        def body_of(method: str, path: str):
            return next(r.json for r in self.api.requests if (r.method, r.path) == (method, path))

        self.assertEqual(body_of("POST", "/api/v1/captures/translate"), {"instruction": "dark"})
        self.assertEqual(body_of("POST", "/api/v1/render/sign")["url"], "https://a.com")
        self.assertEqual(body_of("POST", "/api/v1/audits"), {"url": "https://a.com"})
        self.assertEqual(
            body_of("POST", "/api/v1/comparisons")["profiles"], ["desktop", "iphone_15_pro"]
        )

        self.assertEqual(
            [f"{r.method} {r.raw_path}" for r in self.api.requests],
            [
                "POST /api/v1/captures/batch",
                "GET /api/v1/captures/batch/bat%2F1",
                "GET /api/v1/captures?limit=3&projectId=p+1",
                "GET /api/v1/captures/cap_7",
                "POST /api/v1/captures/translate",
                "POST /api/v1/render/sign",
                "GET /api/v1/flows?projectId=proj%261",
                "POST /api/v1/flows",
                "PATCH /api/v1/flows/flow_1",
                "POST /api/v1/flows/flow_1/run",
                "GET /api/v1/flows/flow_1/runs/run_1",
                "GET /api/v1/flows/flow_1/runs",
                "DELETE /api/v1/flows/flow_1",
                "GET /api/v1/runs?projectId=p&status=failed&limit=10&offset=20",
                "POST /api/v1/audits",
                "GET /api/v1/audits/aud_1",
                "POST /api/v1/comparisons",
                "GET /api/v1/comparisons/cmp_1",
                "GET /api/v1/capabilities",
            ],
        )
        for r in self.api.requests:
            self.assertEqual(r.headers["Authorization"], f"Bearer {API_KEY}")

    def test_download_artifact_bytes(self) -> None:
        self.assertEqual(
            self.client.download_artifact("cap_1"), bytes([0x89, 0x50, 0x4E, 0x47, 0x00, 0xFF, 0])
        )
        self.assertEqual(self.client.download_artifact("cap_1", kind="pdf")[-1], 1)
        self.assertEqual(
            [r.raw_path for r in self.api.requests],
            ["/api/v1/captures/cap_1/artifact", "/api/v1/captures/cap_1/artifact?kind=pdf"],
        )
        self.assertNotIn("Content-Type", self.api.requests[0].headers)


class ErrorTests(IntegrationTestCase):
    def test_404_envelope(self) -> None:
        with self.assertRaises(PixelhookError) as ctx:
            self.client.get_capture("missing")
        e = ctx.exception
        self.assertEqual(
            (e.status, e.code, str(e)), (404, "CAPTURE_NOT_FOUND", "Capture not found")
        )

    def test_401_bad_key(self) -> None:
        bad = PixelhookClient("wrong", base_url=self.api.base_url)
        with self.assertRaises(PixelhookError) as ctx:
            bad.capabilities()
        self.assertEqual((ctx.exception.status, ctx.exception.code), (401, "unauthorized"))

    def test_non_json_502(self) -> None:
        def handler(_r: Recorded, h: BaseHTTPRequestHandler) -> None:
            body = b"<h1>Bad Gateway</h1>"
            h.send_response(502)
            h.send_header("Content-Type", "text/html")
            h.send_header("Content-Length", str(len(body)))
            h.end_headers()
            h.wfile.write(body)

        self.api.on("GET", "/api/v1/capabilities", handler)
        with self.assertRaises(PixelhookError) as ctx:
            self.client.capabilities()
        self.assertEqual((ctx.exception.status, str(ctx.exception)), (502, "<h1>Bad Gateway</h1>"))

    def test_string_error_field(self) -> None:
        self.api.on("GET", "/api/v1/capabilities", lambda _r, h: send_json(h, 400, {"error": "x"}))
        with self.assertRaises(PixelhookError) as ctx:
            self.client.capabilities()
        self.assertEqual(ctx.exception.status, 400)

    def test_204_no_content(self) -> None:
        def handler(_r: Recorded, h: BaseHTTPRequestHandler) -> None:
            h.send_response(204)
            h.end_headers()

        self.api.on("DELETE", "/api/v1/flows/f204", handler)
        self.assertEqual(self.client.delete_flow("f204"), {})

    def test_download_error(self) -> None:
        self.api.on(
            "GET",
            "/api/v1/captures/nope/artifact",
            lambda _r, h: send_json(h, 410, {"error": {"code": "EXPIRED", "message": "expired"}}),
        )
        with self.assertRaises(PixelhookError) as ctx:
            self.client.download_artifact("nope")
        self.assertEqual(
            (ctx.exception.status, ctx.exception.code, str(ctx.exception)),
            (410, "EXPIRED", "expired"),
        )

    def test_run_diff(self) -> None:
        png = b"\x89PNG\r\n"

        def send_png(_r, h) -> None:
            h.send_response(200)
            h.send_header("Content-Type", "image/png")
            h.send_header("Content-Length", str(len(png)))
            h.end_headers()
            h.wfile.write(png)

        self.api.on("GET", "/api/v1/flows/flow_1/runs/run_1/diff", send_png)
        self.api.on(
            "GET",
            "/api/v1/flows/flow_1/runs/run_2/diff",
            lambda _r, h: send_json(h, 404, {"error": {"code": "NO_DIFF", "message": "No diff."}}),
        )
        self.assertEqual(self.client.get_run_diff("flow_1", "run_1"), png)
        with self.assertRaises(PixelhookError) as ctx:
            self.client.get_run_diff("flow_1", "run_2")
        self.assertEqual((ctx.exception.status, ctx.exception.code), (404, "NO_DIFF"))

    def test_timeout(self) -> None:
        release = threading.Event()

        def slow(_r: Recorded, h: BaseHTTPRequestHandler) -> None:
            release.wait(5)
            with contextlib.suppress(OSError):
                send_json(h, 200, {})

        self.api.on("GET", "/api/v1/capabilities", slow)
        client = PixelhookClient(API_KEY, base_url=self.api.base_url, timeout=0.3, max_retries=0)
        started = time.monotonic()
        try:
            with self.assertRaises(PixelhookError) as ctx:
                client.capabilities()
            self.assertEqual((ctx.exception.status, ctx.exception.code), (0, "TIMEOUT"))
        finally:
            release.set()
        self.assertLess(time.monotonic() - started, 3)

    def test_connection_refused(self) -> None:
        probe = ThreadingHTTPServer(("127.0.0.1", 0), BaseHTTPRequestHandler)
        port = probe.server_address[1]
        probe.server_close()
        client = PixelhookClient(API_KEY, base_url=f"http://127.0.0.1:{port}", max_retries=1)
        client._sleep = lambda _s: None  # type: ignore[method-assign]
        for call in (client.capabilities, lambda: client.submit_capture(url="https://a.com")):
            with self.subTest(call=call), self.assertRaises(PixelhookConnectionError) as ctx:
                call()
            # Nothing was sent, so even the POST is retried once.
            exc = ctx.exception
            self.assertEqual(
                (exc.code, exc.phase, exc.attempts), ("CONNECTION_ERROR", "request", 2)
            )


def _drop(_r: Recorded, h: BaseHTTPRequestHandler) -> None:
    """Close the connection without any response (the client sees a reset / disconnect)."""
    h.close_connection = True


class RetryWireTests(IntegrationTestCase):
    def retrying(self, max_retries: int = 2) -> PixelhookClient:
        return PixelhookClient(API_KEY, base_url=self.api.base_url, max_retries=max_retries)

    def _count(self, path: str) -> int:
        return len([r for r in self.api.requests if r.path == path])

    def test_post_retried_after_429_with_retry_after(self) -> None:
        calls = []

        def handler(_r: Recorded, h: BaseHTTPRequestHandler) -> None:
            calls.append(1)
            if len(calls) == 1:
                payload = b'{"error": {"code": "RATE_LIMITED", "message": "slow down"}}'
                h.send_response(429)
                h.send_header("Content-Type", "application/json")
                h.send_header("Retry-After", "0")
                h.send_header("Content-Length", str(len(payload)))
                h.end_headers()
                h.wfile.write(payload)
                return
            send_json(h, 202, {"id": "cap_r", "status": "queued", "statusUrl": "/x"})

        self.api.on("POST", "/api/v1/captures", handler)
        self.assertEqual(self.retrying().submit_capture(url="https://a.com")["id"], "cap_r")
        posts = [r for r in self.api.requests if r.path == "/api/v1/captures"]
        self.assertEqual(len(posts), 2)
        self.assertEqual(posts[0].json, posts[1].json)

    def test_post_never_retried_on_reset(self) -> None:
        self.api.on("POST", "/api/v1/captures/translate", _drop)
        with self.assertRaises(PixelhookConnectionError) as ctx:
            self.retrying().translate_instruction("full page")
        self.assertEqual((ctx.exception.phase, ctx.exception.attempts), ("request", 1))
        self.assertEqual(self._count("/api/v1/captures/translate"), 1)

    def test_job_submission_retried_on_reset_with_the_same_key(self) -> None:
        calls = []

        def handler(_r: Recorded, h: BaseHTTPRequestHandler) -> None:
            calls.append(1)
            if len(calls) == 1:
                _drop(_r, h)
            else:
                send_json(h, 202, {"id": "aud_1", "status": "queued"})

        self.api.on("POST", "/api/v1/audits", handler)
        client = self.retrying()
        client._sleep = lambda _s: None  # type: ignore[method-assign]
        self.assertEqual(client.submit_audit("https://a.com")["id"], "aud_1")
        sent = [r for r in self.api.requests if r.path == "/api/v1/audits"]
        self.assertEqual(len(sent), 2)
        self.assertTrue(sent[0].headers.get("Idempotency-Key"))
        self.assertEqual(
            sent[1].headers.get("Idempotency-Key"), sent[0].headers.get("Idempotency-Key")
        )

    def test_get_retried_on_503(self) -> None:
        calls = []

        def handler(_r: Recorded, h: BaseHTTPRequestHandler) -> None:
            calls.append(1)
            if len(calls) == 1:
                send_json(h, 503, {"error": {"message": "busy"}})
            else:
                send_json(h, 200, {"capture": {"id": "flaky", "status": "completed"}})

        self.api.on("GET", "/api/v1/captures/flaky", handler)
        client = self.retrying()
        delays: list[float] = []
        client._sleep = delays.append  # type: ignore[method-assign]
        self.assertEqual(client.get_capture("flaky")["capture"]["id"], "flaky")
        self.assertEqual(self._count("/api/v1/captures/flaky"), 2)
        self.assertEqual(len(delays), 1)
        self.assertTrue(0.5 <= delays[0] <= 0.75, delays)

    def test_get_retried_on_reset(self) -> None:
        calls = []

        def handler(r: Recorded, h: BaseHTTPRequestHandler) -> None:
            calls.append(1)
            if len(calls) == 1:
                _drop(r, h)
            else:
                send_json(h, 200, {"capture": {"id": "reset", "status": "completed"}})

        self.api.on("GET", "/api/v1/captures/reset", handler)
        client = self.retrying()
        client._sleep = lambda _s: None  # type: ignore[method-assign]
        self.assertEqual(client.get_capture("reset")["capture"]["id"], "reset")
        self.assertEqual(len(calls), 2)

    def test_max_retries_zero(self) -> None:
        self.api.on("GET", "/api/v1/captures/down", lambda _r, h: send_json(h, 503, {"error": {}}))
        with self.assertRaises(PixelhookError) as ctx:
            self.retrying(0).get_capture("down")
        self.assertEqual(ctx.exception.status, 503)
        self.assertEqual(self._count("/api/v1/captures/down"), 1)


class RedirectTests(IntegrationTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.storage = FakePixelhookApi(api_key="unused").__enter__()
        self.seen: list[Recorded] = []

        def storage_handler(r: Recorded, h: BaseHTTPRequestHandler) -> None:
            self.seen.append(r)
            body = b"from-storage"
            h.send_response(200)
            h.send_header("Content-Length", str(len(body)))
            h.end_headers()
            h.wfile.write(body)

        self.storage.on("GET", "/bucket/obj.png", storage_handler)

    def tearDown(self) -> None:
        self.storage.__exit__(None, None, None)

    def redirect_to(self, location: str):
        def handler(_r: Recorded, h: BaseHTTPRequestHandler) -> None:
            h.send_response(302)
            h.send_header("Location", location)
            h.send_header("Content-Length", "0")
            h.end_headers()

        return handler

    def test_cross_origin_redirect_strips_api_key(self) -> None:
        self.api.on(
            "GET",
            "/api/v1/captures/r1/artifact",
            self.redirect_to(f"{self.storage.base_url}/bucket/obj.png"),
        )
        self.assertEqual(self.client.download_artifact("r1"), b"from-storage")
        self.assertEqual(len(self.seen), 1)
        self.assertNotIn("Authorization", self.seen[0].headers)

    def test_same_origin_redirect_keeps_api_key(self) -> None:
        self.api.on("GET", "/api/v1/captures/r2/artifact", self.redirect_to("/moved"))
        seen: list[Recorded] = []

        def moved(r: Recorded, h: BaseHTTPRequestHandler) -> None:
            seen.append(r)
            send_json(h, 200, {})

        self.api.on("GET", "/moved", moved)
        self.client.download_artifact("r2")
        self.assertEqual(seen[0].headers.get("Authorization"), f"Bearer {API_KEY}")

    def test_cross_origin_redirect_on_json_request(self) -> None:
        self.api.on(
            "GET",
            "/api/v1/captures/r3",
            self.redirect_to(f"{self.storage.base_url}/bucket/obj.png"),
        )
        # Storage returns non-JSON bytes; what matters is that the key was not forwarded.
        with self.assertRaises(PixelhookError) as ctx:
            self.client.get_capture("r3")
        self.assertEqual(ctx.exception.code, "INVALID_RESPONSE")
        self.assertNotIn("Authorization", self.seen[0].headers)


class WebhookRoundTripTests(unittest.TestCase):
    def test_roundtrip_over_http(self) -> None:
        secret = "whsec_roundtrip"
        received: list[Recorded] = []

        with FakePixelhookApi() as receiver:

            def hook(r: Recorded, h: BaseHTTPRequestHandler) -> None:
                received.append(r)
                h.send_response(204)
                h.end_headers()

            receiver.on("POST", "/hook", hook)
            body = json.dumps(
                {"event": "capture.completed", "data": {"title": "Ünïcødé ✓"}},
                ensure_ascii=False,
            ).encode("utf-8")
            ts = str(int(time.time()))
            sig = (
                "sha256="
                + hmac.new(secret.encode(), ts.encode() + b"." + body, hashlib.sha256).hexdigest()
            )
            req = urllib.request.Request(
                receiver.base_url + "/hook",
                data=body,
                method="POST",
                headers={
                    "Content-Type": "application/json",
                    "X-Pixelhook-Timestamp": ts,
                    "X-Pixelhook-Signature-V2": sig,
                },
            )
            with urllib.request.urlopen(req, timeout=5) as resp:
                self.assertEqual(resp.status, 204)

        delivery = received[0]
        self.assertTrue(verify_webhook(delivery.raw_body, delivery.headers, secret))
        self.assertTrue(
            verify_webhook_signature(
                delivery.raw_body,
                delivery.headers["X-Pixelhook-Signature-V2"],
                delivery.headers["X-Pixelhook-Timestamp"],
                secret,
            )
        )
        self.assertFalse(verify_webhook(delivery.raw_body, delivery.headers, "wrong"))
        self.assertFalse(verify_webhook(delivery.raw_body + b" ", delivery.headers, secret))


if __name__ == "__main__":
    unittest.main()
