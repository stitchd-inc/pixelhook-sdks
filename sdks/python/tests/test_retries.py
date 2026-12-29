"""Retry policy tests (mock transport, no real sleeping)."""

from __future__ import annotations

import http.client
import socket
import time
import unittest
import urllib.error
from datetime import datetime, timezone
from email.utils import format_datetime
from unittest import mock

from _support import RecordingOpener, request_json

import pixelhook
from pixelhook import PixelhookClient, PixelhookConnectionError, PixelhookError

API_KEY = "ph_live_retry"


class RetryTestCase(unittest.TestCase):
    def make_client(self, max_retries: int = 2) -> PixelhookClient:
        client = PixelhookClient(API_KEY, max_retries=max_retries)
        self.opener = RecordingOpener()
        client._opener = self.opener  # type: ignore[assignment]
        self.delays: list[float] = []
        client._sleep = self.delays.append  # type: ignore[method-assign]
        return client

    def setUp(self) -> None:
        self.client = self.make_client()

    def calls(self) -> list[str]:
        return [f"{r.get_method()} {r.full_url}" for r in self.opener.requests]


class RetryAfterTests(RetryTestCase):
    def test_429_with_retry_after_then_success(self) -> None:
        self.opener.queue_http_error(
            429, '{"error": {"code": "RATE_LIMITED", "message": "slow"}}', {"Retry-After": "2"}
        )
        self.opener.queue_json({"id": "cap_1", "status": "queued"}, 202)
        self.assertEqual(self.client.submit_capture(url="https://a.com")["id"], "cap_1")
        self.assertEqual(self.delays, [2.0])
        self.assertEqual(len(self.opener.requests), 2)
        self.assertEqual(
            request_json(self.opener.requests[0]), request_json(self.opener.requests[1])
        )

    def test_retry_after_http_date(self) -> None:
        now = 1_800_000_000.0
        when = format_datetime(datetime.fromtimestamp(now + 5, timezone.utc), usegmt=True)
        self.opener.queue_http_error(503, "{}", {"Retry-After": when})
        with mock.patch("pixelhook.time.time", return_value=now):
            self.client.capabilities()
        self.assertEqual(self.delays, [5.0])

    def test_retry_after_is_capped_at_60_seconds(self) -> None:
        self.opener.queue_http_error(429, "{}", {"Retry-After": "3600"})
        self.client.capabilities()
        self.assertEqual(self.delays, [60.0])

    def test_parse_retry_after(self) -> None:
        cases = {
            None: None,
            "": None,
            "garbage": None,
            "0": 0.0,
            "1.5": 1.5,
            "120": 60.0,
            "Thu, 01 Jan 1970 00:00:00 GMT": 0.0,
        }
        for value, expected in cases.items():
            with self.subTest(value=value):
                self.assertEqual(pixelhook._parse_retry_after(value), expected)

    @mock.patch("pixelhook.random.uniform", return_value=0.0)
    def test_exponential_backoff_with_jitter(self, _uniform: mock.Mock) -> None:
        client = self.make_client(max_retries=4)
        for _ in range(5):
            self.opener.queue_http_error(502, "{}")
        with self.assertRaises(PixelhookError) as ctx:
            client.capabilities()
        self.assertEqual(ctx.exception.status, 502)
        self.assertEqual(self.delays, [0.5, 1.0, 2.0, 4.0])

    def test_backoff_bounds(self) -> None:
        for attempt, base in ((0, 0.5), (1, 1.0), (3, 4.0), (4, 8.0), (10, 8.0)):
            with self.subTest(attempt=attempt):
                delay = pixelhook._backoff(attempt)
                self.assertTrue(base <= delay <= base + 0.25, delay)


class MaxRetriesTests(RetryTestCase):
    def test_default_is_two_retries(self) -> None:
        for _ in range(3):
            self.opener.queue_http_error(503, '{"error": {"message": "down"}}')
        with self.assertRaises(PixelhookError) as ctx:
            self.client.capabilities()
        self.assertEqual((ctx.exception.status, str(ctx.exception)), (503, "down"))
        self.assertEqual(len(self.opener.requests), 3)
        self.assertEqual(len(self.delays), 2)

    def test_zero_disables_retries(self) -> None:
        client = self.make_client(max_retries=0)
        self.opener.queue_http_error(503, "{}")
        with self.assertRaises(PixelhookError):
            client.capabilities()
        self.assertEqual(len(self.opener.requests), 1)
        self.assertEqual(self.delays, [])


class IdempotentRetryTests(RetryTestCase):
    def test_retryable_statuses(self) -> None:
        for status in (408, 429, 500, 502, 503, 504):
            with self.subTest(status=status):
                self.opener.requests.clear()
                self.opener.queue_http_error(status, "{}")
                self.assertEqual(self.client.capabilities(), {"ok": True})
                self.assertEqual(len(self.opener.requests), 2)

    def test_non_retryable_statuses(self) -> None:
        for status in (400, 401, 403, 404, 409, 422, 501):
            with self.subTest(status=status):
                self.opener.requests.clear()
                self.opener.queue_http_error(status, "{}")
                with self.assertRaises(PixelhookError):
                    self.client.capabilities()
                self.assertEqual(len(self.opener.requests), 1)

    def test_delete_is_retried(self) -> None:
        self.opener.queue_http_error(503, "{}")
        self.client.delete_flow("flow_1")
        self.assertEqual(self.calls(), ["DELETE https://pixelhook.dev/api/v1/flows/flow_1"] * 2)

    _GONE = '{"error": {"code": "CAPTURE_NOT_FOUND", "message": "Capture not found."}}'

    def test_delete_whose_first_response_was_lost_succeeds(self) -> None:
        c = self.client
        for call, expected in (
            (lambda: c.delete_capture("x 1"), {"ok": True, "deletedCaptureId": "x 1"}),
            (lambda: c.delete_flow("x 1"), {"ok": True, "deletedFlowId": "x 1"}),
            (lambda: c.delete_audit("x 1"), {"ok": True, "deletedAuditId": "x 1"}),
            (lambda: c.delete_comparison("x 1"), {"ok": True, "deletedComparisonId": "x 1"}),
            (lambda: c.delete_preset("x 1"), {"ok": True, "deletedPresetId": "x 1"}),
        ):
            with self.subTest(expected=expected):
                self.opener.requests.clear()
                self.opener.queue_exception(ConnectionResetError("reset"))
                self.opener.queue_http_error(404, self._GONE)
                self.assertEqual(call(), expected)
                self.assertEqual(len(self.opener.requests), 2)

    def test_delete_of_a_missing_item_still_raises(self) -> None:
        refused = urllib.error.URLError(ConnectionRefusedError("refused"))
        for name, first in (
            ("no retry", None),
            ("rate limited first", lambda: self.opener.queue_http_error(429, "{}")),
            ("never sent first", lambda: self.opener.queue_exception(refused)),
        ):
            with self.subTest(name):
                if first:
                    first()
                self.opener.queue_http_error(404, self._GONE)
                with self.assertRaises(PixelhookError) as ctx:
                    self.client.delete_capture("cap_1")
                self.assertEqual(ctx.exception.code, "CAPTURE_NOT_FOUND")

    def test_a_proxys_404_does_not_count_as_deleted(self) -> None:
        self.opener.queue_http_error(502, "bad gateway")
        self.opener.queue_http_error(404, '{"code": 404, "message": "Application not found"}')
        with self.assertRaises(PixelhookError) as ctx:
            self.client.delete_capture("cap_1")
        self.assertEqual(ctx.exception.status, 404)

    def test_network_errors_are_retried(self) -> None:
        for exc in (
            urllib.error.URLError(ConnectionResetError("reset")),
            ConnectionResetError("reset"),
            http.client.RemoteDisconnected("closed"),
            urllib.error.URLError(ConnectionRefusedError("refused")),
            socket.timeout("timed out"),
        ):
            with self.subTest(exc=repr(exc)):
                self.opener.requests.clear()
                self.opener.queue_exception(exc)
                self.assertEqual(self.client.capabilities(), {"ok": True})
                self.assertEqual(len(self.opener.requests), 2)

    def test_connection_error_after_retries(self) -> None:
        err = urllib.error.URLError(ConnectionResetError("reset"))
        for _ in range(3):
            self.opener.queue_exception(err)
        with self.assertRaises(PixelhookConnectionError) as ctx:
            self.client.capabilities()
        exc = ctx.exception
        self.assertEqual(
            (exc.code, exc.status, exc.phase, exc.attempts), ("CONNECTION_ERROR", 0, "request", 3)
        )
        self.assertIs(exc.cause, err)
        self.assertIs(exc.__cause__, err)

    def test_body_read_failure_is_retried_and_reported_as_response_phase(self) -> None:
        class BrokenResponse:
            status = 200

            def __enter__(self) -> BrokenResponse:
                return self

            def __exit__(self, *exc: object) -> None:
                pass

            def read(self) -> bytes:
                raise http.client.IncompleteRead(b"par")

        client = self.make_client(max_retries=1)
        self.opener._responses.extend([lambda _r: BrokenResponse()] * 2)  # type: ignore[list-item]
        with self.assertRaises(PixelhookConnectionError) as ctx:
            client.capabilities()
        self.assertEqual((ctx.exception.phase, ctx.exception.attempts), ("response", 2))

    def test_download_artifact_is_retried(self) -> None:
        self.opener.queue_http_error(502, "bad gateway")
        self.opener.queue_bytes(b"\x89PNG")
        self.assertEqual(self.client.download_artifact("cap_1"), b"\x89PNG")
        self.assertEqual(len(self.opener.requests), 2)

    def test_wait_does_not_sleep_past_its_limit(self) -> None:
        self.opener.queue_http_error(429, "{}", {"Retry-After": "6"})
        with self.assertRaises(PixelhookError) as ctx:
            self.client.wait_for_capture("cap_1", wait_timeout=1.0)
        self.assertEqual((ctx.exception.code, ctx.exception.status), ("JOB_TIMEOUT", 0))
        self.assertEqual(self.delays, [])
        self.assertLessEqual(self.opener.timeouts[0], 1.001)

    def test_wait_reports_job_timeout_when_a_poll_hangs(self) -> None:
        def hang(_req: object) -> None:
            time.sleep(0.03)
            raise socket.timeout("timed out")

        self.opener._responses.append(hang)  # type: ignore[arg-type]
        with self.assertRaises(PixelhookError) as ctx:
            self.client.wait_for_capture("cap_1", wait_timeout=0.02)
        self.assertEqual(ctx.exception.code, "JOB_TIMEOUT")

    def test_zero_wait_polls_once(self) -> None:
        self.opener.queue_json({"capture": {"id": "cap_1", "status": "completed"}})
        self.assertEqual(self.client.wait_for_capture("cap_1", wait_timeout=0)["id"], "cap_1")
        self.assertEqual(self.opener.timeouts, [60])

    def test_polling_helpers_retry_their_gets(self) -> None:
        self.opener.queue_json({"id": "cap_1", "status": "queued"}, 202)
        self.opener.queue_http_error(503, "{}")
        self.opener.queue_exception(ConnectionResetError("reset"))
        self.opener.queue_json({"capture": {"id": "cap_1", "status": "completed"}})
        with mock.patch("pixelhook.time.sleep"):
            record = self.client.capture(url="https://a.com", poll_interval=0.001)
        self.assertEqual(record["status"], "completed")
        self.assertEqual(
            self.calls(),
            ["POST https://pixelhook.dev/api/v1/captures"]
            + ["GET https://pixelhook.dev/api/v1/captures/cap_1"] * 3,
        )


class NonIdempotentRetryTests(RetryTestCase):
    """POSTs without an Idempotency-Key (translate_instruction): the conservative rules apply."""

    def test_post_retried_on_429_without_retry_after(self) -> None:
        self.opener.queue_http_error(429, "{}")
        self.client.translate_instruction("full page")
        self.assertEqual(len(self.opener.requests), 2)

    def test_post_retried_on_503_only_with_retry_after(self) -> None:
        self.opener.queue_http_error(503, '{"error": {"message": "busy"}}')
        with self.assertRaises(PixelhookError):
            self.client.translate_instruction("full page")
        self.assertEqual(len(self.opener.requests), 1)

        self.opener.requests.clear()
        self.opener.queue_http_error(503, "{}", {"Retry-After": "1"})
        self.client.translate_instruction("full page")
        self.assertEqual(len(self.opener.requests), 2)
        self.assertEqual(self.delays, [1.0])

    def test_post_never_retried_on_other_statuses(self) -> None:
        for status in (408, 500, 502, 504):
            with self.subTest(status=status):
                self.opener.requests.clear()
                self.opener.queue_http_error(status, "{}", {"Retry-After": "1"})
                with self.assertRaises(PixelhookError):
                    self.client.translate_instruction("full page")
                self.assertEqual(len(self.opener.requests), 1)

    def test_patch_not_retried_on_500(self) -> None:
        self.opener.queue_http_error(500, "{}")
        with self.assertRaises(PixelhookError):
            self.client.update_flow("flow_1", {"name": "x"})
        self.assertEqual(len(self.opener.requests), 1)

    def test_post_never_retried_on_reset(self) -> None:
        for exc in (
            urllib.error.URLError(ConnectionResetError("reset")),
            ConnectionResetError("reset"),
            http.client.RemoteDisconnected("closed"),
            BrokenPipeError("pipe"),
        ):
            with self.subTest(exc=repr(exc)):
                self.opener.requests.clear()
                self.opener.queue_exception(exc)
                with self.assertRaises(PixelhookConnectionError) as ctx:
                    self.client.translate_instruction("full page")
                self.assertEqual((ctx.exception.phase, ctx.exception.attempts), ("request", 1))
                self.assertEqual(len(self.opener.requests), 1)

    def test_post_never_retried_on_timeout(self) -> None:
        for exc in (socket.timeout("timed out"), urllib.error.URLError(TimeoutError("t"))):
            with self.subTest(exc=repr(exc)):
                self.opener.requests.clear()
                self.opener.queue_exception(exc)
                with self.assertRaises(PixelhookError) as ctx:
                    self.client.translate_instruction("full page")
                self.assertEqual(ctx.exception.code, "TIMEOUT")
                self.assertEqual(len(self.opener.requests), 1)

    def test_post_retried_when_nothing_was_sent(self) -> None:
        for exc in (
            urllib.error.URLError(ConnectionRefusedError("refused")),
            urllib.error.URLError(socket.gaierror(socket.EAI_NONAME, "not known")),
            urllib.error.URLError(socket.gaierror(socket.EAI_AGAIN, "try again")),
        ):
            with self.subTest(exc=repr(exc)):
                self.opener.requests.clear()
                self.opener.queue_exception(exc)
                self.assertEqual(self.client.translate_instruction("full page"), {"ok": True})
                self.assertEqual(len(self.opener.requests), 2)


class IdempotentSubmissionTests(RetryTestCase):
    """Job submissions carry an Idempotency-Key and are retried like GET requests."""

    def keys(self) -> list[str | None]:
        return [r.get_header("Idempotency-key") for r in self.opener.requests]

    def test_one_generated_key_per_call_reused_on_retries(self) -> None:
        self.opener.queue_http_error(502, "{}")
        self.opener.queue_exception(ConnectionResetError("reset"))
        self.opener.queue_json({"id": "cap_1", "status": "queued"}, 202)
        self.assertEqual(self.client.submit_capture(url="https://a.com")["id"], "cap_1")
        keys = self.keys()
        self.assertEqual(len(keys), 3)
        self.assertRegex(keys[0] or "", r"^[0-9a-f-]{36}$")
        self.assertEqual(len(set(keys)), 1)

        self.opener.requests.clear()
        self.client.submit_capture(url="https://a.com")
        self.assertNotEqual(self.keys()[0], keys[0])

    def test_caller_supplied_key(self) -> None:
        self.client.submit_capture(url="https://a.com", idempotency_key="order-42")
        self.client.capture_batch(["https://a.com"], idempotency_key="batch-1")
        self.client.submit_audit("https://a.com", idempotency_key="audit-1")
        self.client.submit_comparison("https://a.com", idempotency_key="cmp-1")
        self.client.start_flow_run("flow_1", idempotency_key="run-1")
        self.assertEqual(self.keys(), ["order-42", "batch-1", "audit-1", "cmp-1", "run-1"])

    def test_retried_on_timeout_with_the_same_key(self) -> None:
        self.opener.queue_exception(socket.timeout("timed out"))
        self.opener.queue_json({"id": "aud_1", "status": "queued"}, 202)
        self.assertEqual(self.client.submit_audit("https://a.com")["id"], "aud_1")
        self.assertEqual(len(set(self.keys())), 1)
        self.assertEqual(len(self.opener.requests), 2)

    def test_409_in_use_with_retry_after_is_retried(self) -> None:
        self.opener.queue_http_error(
            409,
            '{"error": {"code": "IDEMPOTENCY_KEY_IN_USE", "message": "busy"}}',
            {"Retry-After": "1"},
        )
        self.opener.queue_json({"id": "cmp_1"}, 202)
        self.assertEqual(self.client.submit_comparison("https://a.com")["id"], "cmp_1")
        self.assertEqual(self.delays, [1.0])

    def test_409_without_retry_after_and_422_reused_are_not_retried(self) -> None:
        self.opener.queue_http_error(409, '{"error": {"code": "STORAGE_UNAVAILABLE"}}')
        with self.assertRaises(PixelhookError):
            self.client.submit_capture(url="https://a.com")
        self.assertEqual(len(self.opener.requests), 1)
        self.opener.requests.clear()
        self.opener.queue_http_error(
            422, '{"error": {"code": "IDEMPOTENCY_KEY_REUSED", "message": "reused"}}'
        )
        with self.assertRaises(PixelhookError) as ctx:
            self.client.submit_capture(url="https://a.com")
        self.assertEqual(ctx.exception.code, "IDEMPOTENCY_KEY_REUSED")
        self.assertEqual(len(self.opener.requests), 1)

    def test_other_posts_send_no_key(self) -> None:
        self.client.translate_instruction("x")
        self.assertEqual(self.keys(), [None])


if __name__ == "__main__":
    unittest.main()
