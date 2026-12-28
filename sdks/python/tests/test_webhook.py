"""Tests for verify_webhook_signature and verify_webhook."""

from __future__ import annotations

import hashlib
import hmac
import inspect
import json
import unittest
from datetime import datetime, timezone
from unittest import mock

import _support  # noqa: F401  (adds the SDK to sys.path)

from pixelhook import verify_webhook, verify_webhook_signature

SECRET = "whsec_test"
NOW = datetime(2026, 6, 1, 12, 0, 0, tzinfo=timezone.utc).timestamp()
TS = int(NOW)


def sign(ts: int | str, body: bytes, secret: str = SECRET) -> str:
    msg = str(ts).encode() + b"." + body
    return "sha256=" + hmac.new(secret.encode(), msg, hashlib.sha256).hexdigest()


class SignatureTests(unittest.TestCase):
    body = json.dumps({"event": "capture.completed", "data": {"id": "cap_1"}}).encode()

    def verify(self, *, body: bytes | str | None = None, signature=None, timestamp=None, **kw):
        return verify_webhook_signature(
            self.body if body is None else body,
            sign(TS, self.body) if signature is None else signature,
            str(TS) if timestamp is None else timestamp,
            SECRET,
            now=kw.pop("now", NOW),
            **kw,
        )

    def test_signature_shape(self) -> None:
        params = inspect.signature(verify_webhook_signature).parameters
        self.assertEqual(
            list(params),
            ["payload", "signature", "timestamp", "secret", "tolerance_seconds", "now"],
        )
        self.assertEqual(params["tolerance_seconds"].kind, inspect.Parameter.KEYWORD_ONLY)
        self.assertEqual(params["tolerance_seconds"].default, 300)

    def test_valid(self) -> None:
        self.assertTrue(self.verify())
        self.assertTrue(self.verify(timestamp=TS))  # int timestamps work too
        self.assertTrue(self.verify(body=self.body.decode()))  # str payloads are UTF-8 encoded

    def test_header_case_and_whitespace(self) -> None:
        sig = "  " + sign(TS, self.body).upper().replace("SHA256=", "sha256=") + "  "
        self.assertTrue(self.verify(signature=sig))
        self.assertTrue(self.verify(signature=sign(TS, self.body).upper()))
        self.assertTrue(self.verify(timestamp=f" {TS} "))

    def test_rejections(self) -> None:
        good = sign(TS, self.body)
        cases = {
            "wrong secret": sign(TS, self.body, "other"),
            "tampered body": sign(TS, self.body + b" "),
            "swapped timestamp": sign(TS - 1000, self.body),
            "body-only signature": "sha256="
            + hmac.new(SECRET.encode(), self.body, hashlib.sha256).hexdigest(),
            "missing prefix": good[len("sha256=") :],
            "other algorithm": good.replace("sha256", "sha1"),
            "non-hex": "sha256=zz",
            "empty digest": "sha256=",
            "truncated": good[:-2],
            "non-ascii": "sha256=é" + good[8:],
        }
        for name, sig in cases.items():
            with self.subTest(name):
                self.assertFalse(self.verify(signature=sig))

    def test_malformed_timestamps(self) -> None:
        for ts in (
            "12abc",
            "-1",
            "1.5",
            "",
            "1234567890123",
            True,
            # str.isdigit() accepts these, but they are not ASCII.
            "\u00b2",
            "\u0663\u0664",
        ):
            with self.subTest(ts=ts):
                self.assertFalse(self.verify(timestamp=ts))

    def test_payload_with_a_lone_surrogate(self) -> None:
        self.assertFalse(
            verify_webhook_signature("\ud800", sign(TS, self.body), str(TS), SECRET, now=NOW)
        )

    def test_missing_inputs(self) -> None:
        sig = sign(TS, self.body)
        self.assertFalse(verify_webhook_signature(self.body, "", str(TS), SECRET, now=NOW))
        self.assertFalse(verify_webhook_signature(self.body, None, str(TS), SECRET, now=NOW))
        self.assertFalse(verify_webhook_signature(self.body, sig, None, SECRET, now=NOW))
        self.assertFalse(
            verify_webhook_signature(self.body, sign(TS, self.body, ""), str(TS), "", now=NOW)
        )
        self.assertFalse(
            verify_webhook_signature(None, sign(TS, b""), str(TS), SECRET, now=NOW)  # type: ignore[arg-type]
        )

    def test_reserialized_json_fails(self) -> None:
        raw = b'{"b":1,  "a":2}'
        reserialized = json.dumps(json.loads(raw)).encode()
        self.assertFalse(self.verify(body=reserialized, signature=sign(TS, raw)))

    def test_tolerance(self) -> None:
        for ts in (TS - 301, TS + 301):
            with self.subTest(ts=ts):
                self.assertFalse(self.verify(timestamp=str(ts), signature=sign(ts, self.body)))
        for ts in (TS - 300, TS + 300):
            with self.subTest(ts=ts):
                self.assertTrue(self.verify(timestamp=str(ts), signature=sign(ts, self.body)))
        old = TS - 3000
        self.assertTrue(
            self.verify(timestamp=str(old), signature=sign(old, self.body), tolerance_seconds=3600)
        )
        self.assertFalse(
            self.verify(timestamp=str(old), signature=sign(old, self.body), tolerance_seconds=30)
        )

    def test_tolerance_disabled(self) -> None:
        old = 946684800  # 2000-01-01
        for tolerance in (None, 0):
            with self.subTest(tolerance=tolerance):
                self.assertTrue(
                    self.verify(
                        timestamp=str(old),
                        signature=sign(old, self.body),
                        tolerance_seconds=tolerance,
                    )
                )

    @mock.patch("pixelhook.time.time", return_value=NOW)
    def test_defaults_to_current_time(self, _t) -> None:
        self.assertTrue(verify_webhook_signature(self.body, sign(TS, self.body), TS, SECRET))
        stale = TS - 1000
        self.assertFalse(verify_webhook_signature(self.body, sign(stale, self.body), stale, SECRET))


class VerifyWebhookTests(unittest.TestCase):
    body = json.dumps({"event": "capture.completed", "data": {"id": "cap_1"}}).encode()

    def headers(self, ts: int = TS) -> dict[str, str]:
        return {
            "X-Pixelhook-Timestamp": str(ts),
            "X-Pixelhook-Signature-V2": sign(ts, self.body),
            "X-Pixelhook-Delivery-Id": "dlv_1",
            "X-Pixelhook-Event": "capture.completed",
        }

    def test_reads_headers(self) -> None:
        self.assertTrue(verify_webhook(self.body, self.headers(), SECRET, now=NOW))
        lower = {k.lower(): v for k, v in self.headers().items()}
        self.assertTrue(verify_webhook(self.body, lower, SECRET, now=NOW))
        as_lists = {k: [v] for k, v in self.headers().items()}
        self.assertTrue(verify_webhook(self.body, as_lists, SECRET, now=NOW))

    def test_rejects_bad_or_missing_headers(self) -> None:
        bad = dict(self.headers(), **{"X-Pixelhook-Signature-V2": sign(TS - 1, self.body)})
        self.assertFalse(verify_webhook(self.body, bad, SECRET, now=NOW))
        no_ts = {k: v for k, v in self.headers().items() if k != "X-Pixelhook-Timestamp"}
        self.assertFalse(verify_webhook(self.body, no_ts, SECRET, now=NOW))
        body_only = {
            "X-Pixelhook-Signature": "sha256="
            + hmac.new(SECRET.encode(), self.body, hashlib.sha256).hexdigest()
        }
        self.assertFalse(verify_webhook(self.body, body_only, SECRET, now=NOW))
        self.assertFalse(verify_webhook(self.body, {}, SECRET, now=NOW))

    def test_tolerance(self) -> None:
        old = TS - 3000
        self.assertFalse(verify_webhook(self.body, self.headers(old), SECRET, now=NOW))
        self.assertTrue(
            verify_webhook(self.body, self.headers(old), SECRET, tolerance_seconds=3600, now=NOW)
        )
        self.assertTrue(
            verify_webhook(self.body, self.headers(old), SECRET, tolerance_seconds=None, now=NOW)
        )

    def test_signature_shape(self) -> None:
        params = inspect.signature(verify_webhook).parameters
        self.assertEqual(list(params), ["payload", "headers", "secret", "tolerance_seconds", "now"])


if __name__ == "__main__":
    unittest.main()
