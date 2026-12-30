"""Unit tests for PixelhookClient using a mock transport (no network)."""

from __future__ import annotations

import base64
import socket
import unittest
import urllib.error
import urllib.parse
from unittest import mock

from _support import RecordingOpener, request_json

import pixelhook
from pixelhook import PixelhookClient, PixelhookConnectionError, PixelhookError

API_KEY = "ph_live_unit"


class ClientTestCase(unittest.TestCase):
    base_url = "https://pixelhook.dev"

    def setUp(self) -> None:
        # Retries are covered in test_retries.py; here every response is final.
        self.client = PixelhookClient(api_key=API_KEY, base_url=self.base_url, max_retries=0)
        self.opener = RecordingOpener()
        self.client._opener = self.opener  # type: ignore[assignment]

    @property
    def req(self):
        return self.opener.last

    def headers(self, req=None) -> dict[str, str]:
        req = req or self.req
        return {k.lower(): v for k, v in req.header_items()}


class ConstructorTests(unittest.TestCase):
    def test_requires_api_key(self) -> None:
        with self.assertRaisesRegex(ValueError, "requires an api_key"):
            PixelhookClient(api_key="")
        with self.assertRaisesRegex(ValueError, "requires an api_key"):
            PixelhookClient(api_key=" \n")

    def test_api_key_is_trimmed(self) -> None:
        c = PixelhookClient(api_key=" pl_live_abc\r\n")
        self.assertEqual(c.api_key, "pl_live_abc")
        self.assertEqual(c._headers()["Authorization"], "Bearer pl_live_abc")

    def test_malformed_api_key_is_refused_without_quoting_it(self) -> None:
        for key in ("pl_SEC\nRET", "pl_SEC\0RET", "pl_SEC RET", "pl_SECR\u00c9T"):
            with self.subTest(key=key):
                with self.assertRaises(ValueError) as ctx:
                    PixelhookClient(api_key=key)
                self.assertNotIn("SEC", str(ctx.exception))
                with self.assertRaises(ValueError) as ctx:
                    PixelhookClient(api_key="pl_x").api_key = key
                self.assertNotIn("SEC", str(ctx.exception))

    def test_defaults(self) -> None:
        c = PixelhookClient(api_key=API_KEY)
        self.assertEqual(c.base_url, "https://pixelhook.dev")
        self.assertEqual(c.timeout, 60)
        self.assertEqual(c.max_retries, 2)
        self.assertEqual(c.api_key, API_KEY)

    def test_rejects_invalid_max_retries(self) -> None:
        for bad in (-1, 1.5, True, "2"):
            with self.subTest(bad=bad), self.assertRaisesRegex(ValueError, "max_retries"):
                PixelhookClient(API_KEY, max_retries=bad)  # type: ignore[arg-type]

    def test_base_url_normalisation(self) -> None:
        cases = {
            "https://api.example.com/": "https://api.example.com",
            "https://api.example.com///": "https://api.example.com",
            "https://api.example.com/proxy/": "https://api.example.com/proxy",
            "http://localhost:3000": "http://localhost:3000",
            "http://127.0.0.1:8080/": "http://127.0.0.1:8080",
            "http://[::1]:8080": "http://[::1]:8080",
            "HTTP://LOCALHOST": "HTTP://LOCALHOST",
        }
        for given, expected in cases.items():
            with self.subTest(given=given):
                self.assertEqual(PixelhookClient(API_KEY, base_url=given).base_url, expected)

    def test_rejects_insecure_base_urls(self) -> None:
        for bad in ("http://pixelhook.dev", "http://10.0.0.5", "ftp://localhost"):
            with self.subTest(bad=bad), self.assertRaisesRegex(ValueError, "https://"):
                PixelhookClient(API_KEY, base_url=bad)

    def test_rejects_relative_base_urls(self) -> None:
        for bad in ("pixelhook.dev", "/api", ""):
            with self.subTest(bad=bad), self.assertRaisesRegex(ValueError, "absolute URL"):
                PixelhookClient(API_KEY, base_url=bad)

    def test_custom_timeout_is_passed_to_transport(self) -> None:
        c = PixelhookClient(API_KEY, timeout=7)
        opener = RecordingOpener()
        c._opener = opener  # type: ignore[assignment]
        c.capabilities()
        c.download_artifact("cap_1")
        self.assertEqual(opener.timeouts, [7, 7])

    def test_error_type(self) -> None:
        err = PixelhookError("boom")
        self.assertIsInstance(err, Exception)
        self.assertEqual((str(err), err.status, err.code), ("boom", 0, None))


class RequestBuildingTests(ClientTestCase):
    def test_auth_and_content_type_headers(self) -> None:
        self.client.submit_capture(url="https://example.com")
        headers = self.headers()
        # Job submissions also carry a generated Idempotency-Key.
        self.assertRegex(headers.pop("idempotency-key"), r"^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-")
        self.assertEqual(
            headers,
            {
                "authorization": f"Bearer {API_KEY}",
                "content-type": "application/json",
                "user-agent": f"pixelhook-python/{pixelhook.__version__}",
                "x-pixelhook-client": f"pixelhook-python/{pixelhook.__version__}",
            },
        )

    def test_ships_py_typed_marker(self) -> None:
        import os

        package_dir = os.path.dirname(pixelhook.__file__)
        self.assertTrue(os.path.isfile(os.path.join(package_dir, "py.typed")))
        with open(os.path.join(os.path.dirname(package_dir), "pyproject.toml")) as fh:
            self.assertIn('pixelhook = ["py.typed"]', fh.read())

    def test_version_matches_pyproject(self) -> None:
        import os
        import re

        sdk_root = os.path.dirname(os.path.dirname(pixelhook.__file__))
        path = os.path.join(sdk_root, "pyproject.toml")
        with open(path, encoding="utf-8") as fh:
            match = re.search(r'^version = "([^"]+)"', fh.read(), re.M)
        self.assertIsNotNone(match)
        self.assertEqual(pixelhook.__version__, match.group(1))  # type: ignore[union-attr]

    def test_trailing_slash_base_url_is_joined_cleanly(self) -> None:
        c = PixelhookClient(API_KEY, base_url="https://api.example.com/v/")
        c._opener = self.opener  # type: ignore[assignment]
        c.capabilities()
        self.assertEqual(self.req.full_url, "https://api.example.com/v/api/v1/capabilities")

    def test_get_has_no_body(self) -> None:
        self.client.get_capture("cap_1")
        self.assertEqual(self.req.get_method(), "GET")
        self.assertIsNone(self.req.data)

    def test_returns_parsed_json(self) -> None:
        self.opener.queue_json({"id": "cap_9", "pageTitle": "Hi"})
        self.assertEqual(self.client.get_capture("cap_9"), {"id": "cap_9", "pageTitle": "Hi"})

    def test_empty_success_body_returns_empty_dict(self) -> None:
        self.opener.queue_bytes(b"")
        self.assertEqual(self.client.delete_flow("flow_1"), {})

    def test_capture_defaults(self) -> None:
        self.client.submit_capture(url="https://example.com")
        self.assertEqual(self.req.full_url, "https://pixelhook.dev/api/v1/captures")
        self.assertEqual(self.req.get_method(), "POST")
        self.assertEqual(
            request_json(self.req),
            {
                "url": "https://example.com",
                "formats": ["png"],
                "deviceProfile": "desktop",
                "fullPage": False,
                "colorScheme": "light",
            },
        )

    def test_capture_maps_every_snake_case_option_to_camel_case(self) -> None:
        self.client.submit_capture(
            html="<h1>x</h1>",
            formats=["pdf", "markdown"],
            device_profile="iphone_15_pro",
            viewport_width=390,
            viewport_height=844,
            device_scale_factor=3.0,
            full_page=True,
            selector="#main",
            clip={"x": 0, "y": 0, "width": 10, "height": 10},
            resize_width=1280,
            quality=80,
            color_scheme="dark",
            locale="de-DE",
            timezone="Europe/Berlin",
            geolocation={"latitude": 1.0, "longitude": 2.0},
            user_agent="UA",
            headers={"X-A": "1"},
            cookies=[{"name": "a", "value": "b"}],
            block_ads_and_banners=False,
            custom_css="body{}",
            custom_js="1",
            wait_for_selector="#ready",
            wait_ms=500,
            timeout_ms=30000,
            pdf_format="A4",
            pdf_landscape=True,
            pdf_print_background=True,
            pdf_margin={"top": "1px"},
            pdf_header_template="<h>",
            pdf_footer_template="<f>",
            video_duration_ms=4000,
            scroll_video=True,
            cache_ttl=60,
            zero_retention=True,
            redaction={
                "emails": True,
                "ssn": True,
                "tokens": True,
                "credit_cards": True,
                "custom_regex": "ORD-\\d+",
                "mask_selectors": [".x"],
                "fail_on_error": True,
            },
            byos_upload_url="https://bucket/upload",
            webhook_url="https://hook",
            webhook_secret="s",
            extract_selectors={"price": ".price"},
            project_id="proj_1",
        )
        self.assertEqual(
            request_json(self.req),
            {
                "html": "<h1>x</h1>",
                "formats": ["pdf", "markdown"],
                "deviceProfile": "iphone_15_pro",
                "viewportWidth": 390,
                "viewportHeight": 844,
                "deviceScaleFactor": 3.0,
                "fullPage": True,
                "selector": "#main",
                "clip": {"x": 0, "y": 0, "width": 10, "height": 10},
                "resizeWidth": 1280,
                "quality": 80,
                "colorScheme": "dark",
                "locale": "de-DE",
                "timezone": "Europe/Berlin",
                "geolocation": {"latitude": 1.0, "longitude": 2.0},
                "userAgent": "UA",
                "headers": {"X-A": "1"},
                "cookies": [{"name": "a", "value": "b"}],
                "blockAdsAndBanners": False,
                "customCss": "body{}",
                "customJs": "1",
                "waitForSelector": "#ready",
                "waitMs": 500,
                "timeoutMs": 30000,
                "pdfFormat": "A4",
                "pdfLandscape": True,
                "pdfPrintBackground": True,
                "pdfMargin": {"top": "1px"},
                "pdfHeaderTemplate": "<h>",
                "pdfFooterTemplate": "<f>",
                "videoDurationMs": 4000,
                "scrollVideo": True,
                "cacheTtl": 60,
                "zeroRetention": True,
                "redaction": {
                    "emails": True,
                    "ssn": True,
                    "tokens": True,
                    "creditCards": True,
                    "customRegex": "ORD-\\d+",
                    "maskSelectors": [".x"],
                    "failOnError": True,
                },
                "byosUploadUrl": "https://bucket/upload",
                "webhookUrl": "https://hook",
                "webhookSecret": "s",
                "extractSelectors": {"price": ".price"},
                "projectId": "proj_1",
            },
        )

    _EXTENDED_OPTIONS_SNAKE = {
        "extract_mode": "detailed",
        "fail_on_4xx": True,
        "fail_on_5xx": False,
        "fail_if_selector_missing": "#app",
        "fail_if_selector_present": ".captcha",
        "fail_if_content_contains": ["Access denied"],
        "fail_if_content_missing": ["Pricing"],
        "fail_if_request_failed": ["*/api/*"],
        "block_urls": ["*doubleclick.net*"],
        "block_resources": list(pixelhook.BLOCKABLE_RESOURCE_TYPES),
        "wait_until": "load",
        "wait_for_function": "return window.ready",
        "wait_for_selector_hidden": ".spinner",
        "best_attempt": True,
        "reduced_motion": True,
        "disable_animations": True,
        "hover": "#menu",
        "click": ["#tab-2"],
        "click_accept": True,
        "hide_selectors": [".chat"],
        "omit_background": True,
        "accept_language": "de-DE",
        "http_auth": {"username": "u", "password": "p"},
        "proxy": {"server": "http://proxy.example.com:8080", "username": "u", "password": "p"},
        "stealth": "auto",
        "proxy_mode": "always",
        "proxy_country": "de",
        "full_page_scroll_delay_ms": 200,
        "full_page_scroll_step_px": 600,
        "full_page_max_height": 8000,
        "watermark": {"text": "DRAFT", "position": "tiled", "opacity": 0.2, "font_size": 32},
    }
    _EXTENDED_OPTIONS_CAMEL = {
        "extractMode": "detailed",
        "failOn4xx": True,
        "failOn5xx": False,
        "failIfSelectorMissing": "#app",
        "failIfSelectorPresent": ".captcha",
        "failIfContentContains": ["Access denied"],
        "failIfContentMissing": ["Pricing"],
        "failIfRequestFailed": ["*/api/*"],
        "blockUrls": ["*doubleclick.net*"],
        "blockResources": list(pixelhook.BLOCKABLE_RESOURCE_TYPES),
        "waitUntil": "load",
        "waitForFunction": "return window.ready",
        "waitForSelectorHidden": ".spinner",
        "bestAttempt": True,
        "reducedMotion": True,
        "disableAnimations": True,
        "hover": "#menu",
        "click": ["#tab-2"],
        "clickAccept": True,
        "hideSelectors": [".chat"],
        "omitBackground": True,
        "acceptLanguage": "de-DE",
        "httpAuth": {"username": "u", "password": "p"},
        "proxy": {"server": "http://proxy.example.com:8080", "username": "u", "password": "p"},
        "stealth": "auto",
        "proxyMode": "always",
        "proxyCountry": "de",
        "fullPageScrollDelayMs": 200,
        "fullPageScrollStepPx": 600,
        "fullPageMaxHeight": 8000,
        "watermark": {"text": "DRAFT", "position": "tiled", "opacity": 0.2, "fontSize": 32},
    }

    def test_capture_maps_the_extended_options(self) -> None:
        self.client.submit_capture(
            url="https://a.com",
            formats=["webp", "mhtml"],
            wait_ms=30000,
            **self._EXTENDED_OPTIONS_SNAKE,
        )
        body = request_json(self.req)
        self.assertEqual(body["formats"], ["webp", "mhtml"])
        self.assertEqual(body["waitMs"], 30000)
        for key, value in self._EXTENDED_OPTIONS_CAMEL.items():
            with self.subTest(key=key):
                self.assertEqual(body[key], value)

    def test_capture_batch_accepts_every_capture_option(self) -> None:
        self.client.capture_batch(
            ["https://a.com"],
            webhook_secret="s",
            byos_upload_urls=["https://bucket/a"],
            wait_for_selector="#ready",
            redaction={"credit_cards": True},
            **self._EXTENDED_OPTIONS_SNAKE,
        )
        body = request_json(self.req)
        self.assertEqual(
            {k: body[k] for k in ("webhookSecret", "byosUploadUrls", "waitForSelector")},
            {
                "webhookSecret": "s",
                "byosUploadUrls": ["https://bucket/a"],
                "waitForSelector": "#ready",
            },
        )
        self.assertEqual(body["redaction"], {"creditCards": True})
        for key, value in self._EXTENDED_OPTIONS_CAMEL.items():
            with self.subTest(key=key):
                self.assertEqual(body[key], value)

    def test_capture_batch_rejects_unknown_options(self) -> None:
        with self.assertRaisesRegex(TypeError, "nope"):
            self.client.capture_batch(["https://a.com"], nope=True)
        self.assertEqual(self.opener.requests, [])

    def test_capture_batch_options_cover_every_shared_capture_option(self) -> None:
        import inspect

        capture = set(inspect.signature(PixelhookClient.submit_capture).parameters)
        batch = set(inspect.signature(PixelhookClient.capture_batch).parameters)
        # config holds one capture's options (it may include url), so batches do not take it.
        single_only = {
            "self",
            "url",
            "html",
            "cache_ttl",
            "byos_upload_url",
            "webhook_secret",
            "config",
        }
        missing = capture - single_only - batch - set(pixelhook._BATCH_EXTRA_OPTIONS)
        self.assertEqual(missing, set())

    def test_download_artifact_mhtml(self) -> None:
        self.client.download_artifact("cap_1", kind="mhtml")
        self.assertEqual(
            self.req.full_url, "https://pixelhook.dev/api/v1/captures/cap_1/artifact?kind=mhtml"
        )

    def test_capture_accepts_a_camel_case_config(self) -> None:
        config = {
            "url": "https://stripe.com/pricing",
            "formats": ["png"],
            "deviceProfile": "iphone_15_pro",
            "colorScheme": "dark",
            "fullPage": True,
            "waitForSelector": "#pricing",
            "redaction": {"emails": True, "creditCards": True},
        }
        self.client.submit_capture(config=config)
        self.assertEqual(request_json(self.req), config)

    def test_capture_config_takes_snake_case_keys_and_keyword_arguments_win(self) -> None:
        self.client.submit_capture(
            config={
                "url": "https://a.com",
                "device_profile": "pixel_8",
                "full_page": True,
                "fail_on_4xx": True,
                "redaction": {"credit_cards": True},
                "watermark": {"text": "x", "font_size": 20},
                "quality": None,
            },
            device_profile="ipad_pro",
            color_scheme="dark",
        )
        self.assertEqual(
            request_json(self.req),
            {
                "url": "https://a.com",
                "formats": ["png"],
                "deviceProfile": "ipad_pro",
                "fullPage": True,
                "colorScheme": "dark",
                "failOn4xx": True,
                "redaction": {"creditCards": True},
                "watermark": {"text": "x", "fontSize": 20},
            },
        )

    def test_capture_config_must_be_a_mapping(self) -> None:
        with self.assertRaisesRegex(TypeError, "config must be a mapping"):
            self.client.submit_capture(config=[("url", "https://a.com")])  # type: ignore[arg-type]
        self.assertEqual(self.opener.requests, [])

    def test_capture_waits_for_a_config_capture(self) -> None:
        self.opener.queue_json({"id": "cap_1", "status": "queued", "statusUrl": "/x"}, 202)
        self.opener.queue_json({"capture": {"id": "cap_1", "status": "completed"}})
        record = self.client.capture(
            config={"url": "https://a.com", "colorScheme": "dark"}, poll_interval=0.001
        )
        self.assertEqual(record["status"], "completed")
        self.assertEqual(request_json(self.opener.requests[0])["colorScheme"], "dark")

    def test_capture_with_a_preset_sends_only_explicit_options(self) -> None:
        # The API defaults would otherwise override the preset's formats, device and colours.
        self.client.submit_capture(url="https://a.com", preset="Mobile dark", full_page=False)
        self.assertEqual(
            request_json(self.req),
            {"url": "https://a.com", "preset": "Mobile dark", "fullPage": False},
        )

    def test_capture_batch_with_a_preset_sends_only_explicit_options(self) -> None:
        self.client.capture_batch(["https://a.com"], preset="pst_1", wait_ms=200)
        self.assertEqual(
            request_json(self.req), {"urls": ["https://a.com"], "preset": "pst_1", "waitMs": 200}
        )

    def test_capture_keeps_falsy_but_explicit_values(self) -> None:
        self.client.submit_capture(url="https://a.com", quality=0, pdf_landscape=False, cache_ttl=0)
        body = request_json(self.req)
        self.assertEqual((body["quality"], body["pdfLandscape"], body["cacheTtl"]), (0, False, 0))

    def test_capture_batch(self) -> None:
        self.client.capture_batch(["https://a.com", "https://b.com"])
        self.assertEqual(self.req.full_url, "https://pixelhook.dev/api/v1/captures/batch")
        self.assertEqual(
            request_json(self.req),
            {
                "urls": ["https://a.com", "https://b.com"],
                "formats": ["png"],
                "deviceProfile": "desktop",
                "fullPage": False,
                "colorScheme": "light",
            },
        )

    def test_capture_batch_all_options(self) -> None:
        self.client.capture_batch(
            ["https://a.com"],
            formats=["avif"],
            device_profile="pixel_8",
            full_page=True,
            color_scheme="dark",
            resize_width=800,
            headers={"X": "1"},
            cookies=[{"name": "c", "value": "d"}],
            user_agent="UA",
            custom_css="a{}",
            custom_js="b",
            zero_retention=False,
            webhook_url="https://hook",
            project_id="p",
            viewport_width=1024,
            viewport_height=768,
            device_scale_factor=2,
            quality=70,
            block_ads_and_banners=False,
        )
        self.assertEqual(
            request_json(self.req),
            {
                "urls": ["https://a.com"],
                "formats": ["avif"],
                "deviceProfile": "pixel_8",
                "fullPage": True,
                "colorScheme": "dark",
                "viewportWidth": 1024,
                "viewportHeight": 768,
                "deviceScaleFactor": 2,
                "quality": 70,
                "blockAdsAndBanners": False,
                "resizeWidth": 800,
                "headers": {"X": "1"},
                "cookies": [{"name": "c", "value": "d"}],
                "userAgent": "UA",
                "customCss": "a{}",
                "customJs": "b",
                "zeroRetention": False,
                "webhookUrl": "https://hook",
                "projectId": "p",
            },
        )

    def test_sign_render_url_defaults_and_options(self) -> None:
        self.client.sign_render_url("https://a.com")
        self.assertEqual(self.req.full_url, "https://pixelhook.dev/api/v1/render/sign")
        self.assertEqual(
            request_json(self.req),
            {
                "url": "https://a.com",
                "format": "png",
                "deviceProfile": "desktop",
                "fullPage": False,
                "colorScheme": "light",
                "cacheTtl": 3600,
            },
        )
        self.client.sign_render_url(
            "https://a.com",
            format="avif",
            resize_width=0,
            project_id="p",
            expires_in_seconds=3600,
            redaction={"emails": True, "credit_cards": True, "ssn": True},
        )
        body = request_json(self.req)
        self.assertEqual(
            (body["format"], body["resizeWidth"], body["projectId"], body["expiresInSeconds"]),
            ("avif", 0, "p", 3600),
        )
        self.assertEqual(body["redaction"], {"emails": True, "creditCards": True, "ssn": True})

    def test_list_runs(self) -> None:
        self.client.list_runs("proj_1")
        self.assertEqual(self.req.full_url, "https://pixelhook.dev/api/v1/runs?projectId=proj_1")
        self.client.list_runs(
            "proj 1", status="failed", flow_id="flow_1", search="home page", limit=10, offset=0
        )
        query = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(self.req.full_url).query))
        self.assertEqual(
            query,
            {
                "projectId": "proj 1",
                "status": "failed",
                "flowId": "flow_1",
                "search": "home page",
                "limit": "10",
                "offset": "0",
            },
        )
        with self.assertRaises(ValueError):
            self.client.list_runs("")

    def test_list_runs_pagination(self) -> None:
        self.opener.queue_json(
            {"runs": [{"id": 1}, {"id": 2}], "summary": {}, "total": 3, "limit": 2, "offset": 0}
        )
        self.opener.queue_json(
            {"runs": [{"id": 3}], "summary": {}, "total": 3, "limit": 2, "offset": 2}
        )
        runs: list = []
        offset = 0
        while True:
            page = self.client.list_runs("p", limit=2, offset=offset)
            runs.extend(page["runs"])
            offset += len(page["runs"])
            if not page["runs"] or offset >= page["total"]:
                break
        self.assertEqual(runs, [{"id": 1}, {"id": 2}, {"id": 3}])


class EndpointMappingTests(ClientTestCase):
    def test_endpoints(self) -> None:
        c = self.client
        cases = [
            (lambda: c.get_batch("bat_1"), "GET", "/api/v1/captures/batch/bat_1", None),
            (lambda: c.get_capture("cap_1"), "GET", "/api/v1/captures/cap_1", None),
            (
                lambda: c.translate_instruction("dark"),
                "POST",
                "/api/v1/captures/translate",
                {"instruction": "dark"},
            ),
            (lambda: c.list_flows(), "GET", "/api/v1/flows", None),
            (lambda: c.list_flows("p 1&x"), "GET", "/api/v1/flows?projectId=p+1%26x", None),
            (
                lambda: c.create_flow({"name": "F", "mode": "crawl"}),
                "POST",
                "/api/v1/flows",
                {"name": "F", "mode": "crawl"},
            ),
            (
                lambda: c.update_flow("flow_1", {"name": "G"}),
                "PATCH",
                "/api/v1/flows/flow_1",
                {"name": "G"},
            ),
            (lambda: c.delete_flow("flow_1"), "DELETE", "/api/v1/flows/flow_1", None),
            (lambda: c.pause_flow("flow_1"), "POST", "/api/v1/flows/flow_1/pause", None),
            (lambda: c.resume_flow("flow_1"), "POST", "/api/v1/flows/flow_1/resume", None),
            (
                lambda: c.create_flow(
                    {"name": "F", "startUrl": "https://a.com", "alertRouteIds": ["int_1"]}
                ),
                "POST",
                "/api/v1/flows",
                {"name": "F", "startUrl": "https://a.com", "alertRouteIds": ["int_1"]},
            ),
            (
                lambda: c.update_flow("flow_1", {"alertRouteIds": []}),
                "PATCH",
                "/api/v1/flows/flow_1",
                {"alertRouteIds": []},
            ),
            (lambda: c.list_alert_routes("prj_1"), "GET", "/api/projects/prj_1/integrations", None),
            (lambda: c.delete_capture("cap 1"), "DELETE", "/api/v1/captures/cap%201", None),
            (lambda: c.list_audits(), "GET", "/api/v1/audits", None),
            (lambda: c.list_audits("p_1"), "GET", "/api/v1/audits?projectId=p_1", None),
            (lambda: c.delete_audit("aud_1"), "DELETE", "/api/v1/audits/aud_1", None),
            (lambda: c.list_comparisons(), "GET", "/api/v1/comparisons", None),
            (lambda: c.list_comparisons("p_1"), "GET", "/api/v1/comparisons?projectId=p_1", None),
            (lambda: c.delete_comparison("cmp_1"), "DELETE", "/api/v1/comparisons/cmp_1", None),
            (lambda: c.list_presets(), "GET", "/api/v1/presets", None),
            (lambda: c.list_presets("p 1&x"), "GET", "/api/v1/presets?projectId=p+1%26x", None),
            (lambda: c.get_preset("pst/1"), "GET", "/api/v1/presets/pst%2F1", None),
            (lambda: c.delete_preset("pst_1"), "DELETE", "/api/v1/presets/pst_1", None),
            (
                lambda: c.create_preset(
                    "Mobile dark",
                    {"device_profile": "iphone_15_pro", "colorScheme": "dark"},
                    description="Phones",
                    project_id="p_1",
                ),
                "POST",
                "/api/v1/presets",
                {
                    "name": "Mobile dark",
                    "options": {"deviceProfile": "iphone_15_pro", "colorScheme": "dark"},
                    "description": "Phones",
                    "projectId": "p_1",
                },
            ),
            (
                lambda: c.update_preset("pst_1", name="Renamed"),
                "PATCH",
                "/api/v1/presets/pst_1",
                {"name": "Renamed"},
            ),
            (
                lambda: c.update_preset(
                    "pst_1", description=None, options={"full_page": True, "wait_ms": 500}
                ),
                "PATCH",
                "/api/v1/presets/pst_1",
                {"description": None, "options": {"fullPage": True, "waitMs": 500}},
            ),
            (
                lambda: c.get_webhook_signing_secret("p_1"),
                "GET",
                "/api/v1/projects/p_1/webhook-signing-secret",
                None,
            ),
            (
                lambda: c.rotate_webhook_signing_secret("p_1"),
                "POST",
                "/api/v1/projects/p_1/webhook-signing-secret/rotate",
                None,
            ),
            (lambda: c.start_flow_run("flow_1"), "POST", "/api/v1/flows/flow_1/run", None),
            (
                lambda: c.get_flow_run("flow_1", "run_1"),
                "GET",
                "/api/v1/flows/flow_1/runs/run_1",
                None,
            ),
            (lambda: c.get_flow_runs("flow_1"), "GET", "/api/v1/flows/flow_1/runs", None),
            (lambda: c.get_flow_alerts("flow_1"), "GET", "/api/v1/flows/flow_1/alerts", None),
            (
                lambda: c.get_flow_alerts("flow_1", limit=5),
                "GET",
                "/api/v1/flows/flow_1/alerts?limit=5",
                None,
            ),
            (
                lambda: c.update_flow("flow_1", {"alertRules": [{"type": "downtime"}]}),
                "PATCH",
                "/api/v1/flows/flow_1",
                {"alertRules": [{"type": "downtime"}]},
            ),
            (
                lambda: c.submit_audit("https://a.com"),
                "POST",
                "/api/v1/audits",
                {"url": "https://a.com"},
            ),
            (
                lambda: c.submit_audit("https://a.com", webhook_url="https://h.example/x"),
                "POST",
                "/api/v1/audits",
                {"url": "https://a.com", "webhookUrl": "https://h.example/x"},
            ),
            (lambda: c.get_audit("aud_1"), "GET", "/api/v1/audits/aud_1", None),
            (lambda: c.get_comparison("cmp_1"), "GET", "/api/v1/comparisons/cmp_1", None),
            (
                lambda: c.submit_comparison("https://a.com"),
                "POST",
                "/api/v1/comparisons",
                {"url": "https://a.com", "profiles": ["desktop", "iphone_15_pro"]},
            ),
            (
                lambda: c.submit_comparison("https://a.com", profiles=["pixel_8"]),
                "POST",
                "/api/v1/comparisons",
                {"url": "https://a.com", "profiles": ["pixel_8"]},
            ),
            (lambda: c.capabilities(), "GET", "/api/v1/capabilities", None),
        ]
        for call, method, path, body in cases:
            with self.subTest(path=path, method=method):
                call()
                self.assertEqual(self.req.full_url, f"https://pixelhook.dev{path}")
                self.assertEqual(self.req.get_method(), method)
                self.assertEqual(request_json(self.req), body)
                self.assertEqual(self.headers()["authorization"], f"Bearer {API_KEY}")

    def test_path_ids_are_fully_percent_encoded(self) -> None:
        c = self.client
        cases = [
            (lambda: c.get_batch("a/b?c#d"), "/api/v1/captures/batch/a%2Fb%3Fc%23d"),
            (lambda: c.get_capture("../x"), "/api/v1/captures/..%2Fx"),
            (lambda: c.update_flow("f/1", {}), "/api/v1/flows/f%2F1"),
            (lambda: c.delete_flow("f 1"), "/api/v1/flows/f%201"),
            (lambda: c.pause_flow("f/1"), "/api/v1/flows/f%2F1/pause"),
            (lambda: c.resume_flow("f/1"), "/api/v1/flows/f%2F1/resume"),
            (lambda: c.start_flow_run("f/1"), "/api/v1/flows/f%2F1/run"),
            (lambda: c.get_flow_run("f/1", "r/2"), "/api/v1/flows/f%2F1/runs/r%2F2"),
            (lambda: c.get_audit("a/1"), "/api/v1/audits/a%2F1"),
            (lambda: c.get_flow_runs("f/1"), "/api/v1/flows/f%2F1/runs"),
            (lambda: c.get_flow_alerts("f/1"), "/api/v1/flows/f%2F1/alerts"),
            (lambda: c.list_alert_routes("p/1"), "/api/projects/p%2F1/integrations"),
            (lambda: c.download_artifact("c/1"), "/api/v1/captures/c%2F1/artifact"),
            (lambda: c.get_capture("ünï"), "/api/v1/captures/%C3%BCn%C3%AF"),
        ]
        for call, path in cases:
            with self.subTest(path=path):
                call()
                self.assertEqual(self.req.full_url, f"https://pixelhook.dev{path}")


class AlertRouteTests(ClientTestCase):
    def test_list_alert_routes_returns_the_integrations_list(self) -> None:
        route = {
            "id": "int_1",
            "provider": "slack",
            "name": "#alerts",
            "enabled": True,
            "lastTriggeredAt": None,
            "lastStatus": None,
            "lastError": None,
        }
        self.opener.queue_json({"integrations": [route]})
        self.assertEqual(self.client.list_alert_routes("prj_1"), [route])

    def test_list_alert_routes_empty(self) -> None:
        self.opener.queue_json({"integrations": []})
        self.assertEqual(self.client.list_alert_routes("prj_1"), [])


class KeywordOnlyTests(ClientTestCase):
    def test_capture_options_are_keyword_only(self) -> None:
        with self.assertRaises(TypeError):
            self.client.submit_capture("https://a.com", None)  # type: ignore[misc]
        with self.assertRaises(TypeError):
            self.client.capture_batch(["https://a.com"], ["png"])  # type: ignore[misc]
        self.assertEqual(self.opener.requests, [])


class QueryStringTests(ClientTestCase):
    def query(self) -> dict[str, str]:
        return dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(self.req.full_url).query))

    def test_list_captures_default_limit(self) -> None:
        self.client.list_captures()
        self.assertEqual(self.req.full_url, "https://pixelhook.dev/api/v1/captures?limit=25")

    def test_list_captures_sends_cursor(self) -> None:
        self.client.list_captures(limit=2, cursor="cap_1")
        self.assertEqual(
            self.req.full_url, "https://pixelhook.dev/api/v1/captures?limit=2&cursor=cap_1"
        )

    def test_iter_captures_follows_next_cursor(self) -> None:
        self.opener.queue_json({"captures": [{"id": "a"}, {"id": "b"}], "nextCursor": "b"})
        self.opener.queue_json({"captures": [{"id": "c"}], "nextCursor": None})
        ids = [c["id"] for c in self.client.iter_captures(limit=2, project_id="p")]
        self.assertEqual(ids, ["a", "b", "c"])
        self.assertEqual(
            [r.full_url for r in self.opener.requests],
            [
                "https://pixelhook.dev/api/v1/captures?limit=2&projectId=p",
                "https://pixelhook.dev/api/v1/captures?limit=2&projectId=p&cursor=b",
            ],
        )

    def test_iter_captures_lets_the_loop_delete_every_capture(self) -> None:
        stored = ["a", "b", "c", "d", "e"]

        def list_page(limit, project_id=None, cursor=None, status=None):
            # Like the API: the cursor must be a capture that still exists.
            if cursor and cursor not in stored:
                raise PixelhookError("deleted", 400, "INVALID_CURSOR")
            rest = stored[stored.index(cursor) + 1 if cursor else 0 :]
            return {
                "captures": [{"id": i} for i in rest[:limit]],
                "nextCursor": rest[limit - 1] if len(rest) > limit else None,
            }

        ids = []
        with mock.patch.object(self.client, "list_captures", side_effect=list_page):
            for capture in self.client.iter_captures(limit=2):
                ids.append(capture["id"])
                stored.remove(capture["id"])
        self.assertEqual(ids, ["a", "b", "c", "d", "e"])

    def test_iter_captures_requests_the_next_page_late(self) -> None:
        self.opener.queue_json({"captures": [{"id": "a"}, {"id": "b"}], "nextCursor": "b"})
        self.assertEqual(next(self.client.iter_captures(limit=2)), {"id": "a"})
        self.assertEqual(len(self.opener.requests), 1)

    def test_status_filter(self) -> None:
        self.client.list_captures(status="failed")
        self.assertTrue(self.req.full_url.endswith("?limit=25&status=failed"))
        self.opener.queue_json({"captures": [], "nextCursor": None})
        self.assertEqual(list(self.client.iter_captures(status=["failed", "blocked"])), [])
        self.assertTrue(self.req.full_url.endswith("?limit=100&status=failed%2Cblocked"))

    def test_empty_status_list_is_refused_without_a_request(self) -> None:
        for status in ([], [""], ()):
            with self.assertRaisesRegex(ValueError, "empty list"):
                self.client.list_captures(status=status)
            with self.assertRaisesRegex(ValueError, "empty list"):
                next(self.client.iter_captures(status=status))
        self.assertEqual(self.opener.requests, [])

    def test_cancel(self) -> None:
        self.client.cancel_capture("cap 1")
        self.assertEqual(self.req.get_method(), "POST")
        self.assertTrue(self.req.full_url.endswith("/api/v1/captures/cap%201/cancel"))
        self.client.cancel_flow_run("flow_1", "run_1")
        self.assertEqual(self.req.get_method(), "POST")
        self.assertTrue(self.req.full_url.endswith("/api/v1/flows/flow_1/runs/run_1/cancel"))

    def test_visual_review_builds(self) -> None:
        base = "/api/v1/visual-reviews"
        self.client.list_visual_review_builds("proj 1")
        self.assertTrue(self.req.full_url.endswith(f"{base}/builds?projectId=proj+1"))
        self.client.get_visual_review_build("vb 1")
        self.assertEqual(self.req.get_method(), "GET")
        self.assertTrue(self.req.full_url.endswith(f"{base}/builds/vb%201"))
        self.client.cancel_visual_review_build("vb_1")
        self.assertEqual(self.req.get_method(), "POST")
        self.assertTrue(self.req.full_url.endswith(f"{base}/builds/vb_1/cancel"))
        self.assertIsInstance(self.client.download_visual_review_image("vs_1"), bytes)
        self.assertTrue(self.req.full_url.endswith(f"{base}/snapshots/vs_1/image"))
        self.client.download_visual_review_image("vs_1", "diff")
        self.assertTrue(self.req.full_url.endswith(f"{base}/snapshots/vs_1/diff"))

    def test_empty_and_dot_ids_are_refused(self) -> None:
        for bad in ("", ".", ".."):
            with self.subTest(id=bad), self.assertRaisesRegex(ValueError, "An id must not be"):
                self.client.get_capture(bad)
        self.assertEqual(self.opener.requests, [])

    def test_list_captures_encodes_params(self) -> None:
        self.client.list_captures(limit=5, project_id="p 1&a=b")
        self.assertEqual(
            self.req.full_url, "https://pixelhook.dev/api/v1/captures?limit=5&projectId=p+1%26a%3Db"
        )
        self.assertEqual(self.query(), {"limit": "5", "projectId": "p 1&a=b"})

    def test_list_captures_omits_empty_project(self) -> None:
        self.client.list_captures(project_id="")
        self.assertEqual(self.query(), {"limit": "25"})

    def test_download_artifact_kind(self) -> None:
        self.opener.queue_bytes(b"x")
        self.client.download_artifact("cap_1", kind="pdf")
        self.assertEqual(
            self.req.full_url, "https://pixelhook.dev/api/v1/captures/cap_1/artifact?kind=pdf"
        )


class ErrorMappingTests(ClientTestCase):
    def test_error_envelope(self) -> None:
        self.opener.queue_http_error(
            429, '{"error": {"code": "quota_exceeded", "message": "Monthly quota exceeded"}}'
        )
        with self.assertRaises(PixelhookError) as ctx:
            self.client.submit_capture(url="https://a.com")
        err = ctx.exception
        self.assertEqual(
            (err.status, err.code, str(err)), (429, "quota_exceeded", "Monthly quota exceeded")
        )
        self.assertIsInstance(err.__cause__, urllib.error.HTTPError)

    def test_various_statuses(self) -> None:
        for status in (400, 401, 403, 404, 422, 500, 503):
            with self.subTest(status=status):
                self.opener.queue_http_error(status, '{"error": {"message": "nope"}}')
                with self.assertRaises(PixelhookError) as ctx:
                    self.client.capabilities()
                self.assertEqual((ctx.exception.status, str(ctx.exception)), (status, "nope"))
                self.assertIsNone(ctx.exception.code)

    def test_envelope_without_message_uses_raw_body(self) -> None:
        self.opener.queue_http_error(500, "{}")
        with self.assertRaises(PixelhookError) as ctx:
            self.client.capabilities()
        self.assertEqual((ctx.exception.status, str(ctx.exception)), (500, "{}"))

    def test_non_json_error_body(self) -> None:
        self.opener.queue_http_error(502, "<html>Bad Gateway</html>")
        with self.assertRaises(PixelhookError) as ctx:
            self.client.capabilities()
        self.assertEqual(
            (ctx.exception.status, str(ctx.exception)), (502, "<html>Bad Gateway</html>")
        )

    def test_non_object_error_payloads(self) -> None:
        for raw in ('{"error": "boom"}', '["a"]', '"str"', '{"error": null}'):
            with self.subTest(raw=raw):
                self.opener.queue_http_error(400, raw)
                with self.assertRaises(PixelhookError) as ctx:
                    self.client.capabilities()
                self.assertEqual((ctx.exception.status, str(ctx.exception)), (400, raw))
                self.assertIsNone(ctx.exception.code)

    def test_download_error(self) -> None:
        self.opener.queue_http_error(404, '{"error": {"message": "gone"}}')
        with self.assertRaises(PixelhookError) as ctx:
            self.client.download_artifact("cap_1", kind="video")
        self.assertEqual((ctx.exception.status, str(ctx.exception)), (404, "gone"))
        self.opener.queue_http_error(502, "<h1>Bad gateway</h1>")
        with self.assertRaises(PixelhookError) as ctx:
            self.client.download_artifact("cap_1")
        self.assertEqual(
            (ctx.exception.status, str(ctx.exception)), (502, "Failed to download artifact (502)")
        )

    def test_network_errors_are_wrapped(self) -> None:
        err = urllib.error.URLError(ConnectionRefusedError("refused"))
        self.opener.queue_exception(err)
        with self.assertRaises(PixelhookConnectionError) as ctx:
            self.client.capabilities()
        exc = ctx.exception
        self.assertIsInstance(exc, PixelhookError)
        self.assertEqual((exc.status, exc.code), (0, "CONNECTION_ERROR"))
        self.assertEqual((exc.phase, exc.attempts), ("request", 1))
        self.assertIs(exc.__cause__, err)
        self.assertIs(exc.cause, err)

    def test_timeouts_are_wrapped(self) -> None:
        for exc in (
            socket.timeout("timed out"),
            urllib.error.URLError(socket.timeout("timed out")),
        ):
            with self.subTest(exc=repr(exc)):
                self.opener.queue_exception(exc)
                with self.assertRaises(PixelhookError) as ctx:
                    self.client.capabilities()
                self.assertEqual(ctx.exception.code, "TIMEOUT")

    def test_download_network_errors_are_wrapped(self) -> None:
        self.opener.queue_exception(socket.timeout("timed out"))
        with self.assertRaises(PixelhookError) as ctx:
            self.client.download_artifact("cap_1")
        self.assertEqual(ctx.exception.code, "TIMEOUT")

    def test_non_json_success_body_is_wrapped(self) -> None:
        self.opener.queue_bytes(b"<html>proxy</html>")
        with self.assertRaises(PixelhookError) as ctx:
            self.client.capabilities()
        self.assertEqual((ctx.exception.status, ctx.exception.code), (200, "INVALID_RESPONSE"))

    def test_failed_capture_raises_with_the_record(self) -> None:
        failed = {
            "id": "cap_f",
            "status": "failed",
            "errorCode": "FLOW_STEP_FAILED",
            "errorMessage": "Step 3 failed",
            "creditsCharged": 1,
        }
        self.opener.queue_json(
            {"id": "cap_f", "status": "queued", "statusUrl": "/api/v1/captures/cap_f"}, 202
        )
        self.opener.queue_json({"capture": failed})
        with self.assertRaises(PixelhookError) as ctx:
            self.client.capture(url="https://a.com", poll_interval=0.001)
        err = ctx.exception
        self.assertEqual(
            (err.status, err.code, str(err)), (422, "FLOW_STEP_FAILED", "Step 3 failed")
        )
        self.assertEqual(err.body, failed)

    def test_no_retries_with_max_retries_zero(self) -> None:
        self.opener.queue_http_error(503, '{"error": {"message": "down"}}')
        with self.assertRaises(PixelhookError):
            self.client.capabilities()
        self.assertEqual(len(self.opener.requests), 1)


class DownloadArtifactTests(ClientTestCase):
    def test_returns_raw_bytes_and_auth_only(self) -> None:
        data = bytes(range(256))
        self.opener.queue_bytes(data)
        out = self.client.download_artifact("cap_1")
        self.assertEqual(out, data)
        self.assertEqual(base64.b64decode(base64.b64encode(out)), data)
        self.assertEqual(
            self.headers(),
            {
                "authorization": f"Bearer {API_KEY}",
                "user-agent": f"pixelhook-python/{pixelhook.__version__}",
                "x-pixelhook-client": f"pixelhook-python/{pixelhook.__version__}",
            },
        )
        self.assertEqual(self.req.get_method(), "GET")


class ModuleSurfaceTests(unittest.TestCase):
    def test_public_api(self) -> None:
        for name in (
            "PixelhookClient",
            "PixelhookError",
            "PixelhookConnectionError",
            "create_signed_render_url",
            "CAPTURE_FORMATS",
            "BLOCKABLE_RESOURCE_TYPES",
            "CAPTURE_ERROR_CODES",
            "MANAGED_PROXY_COUNTRIES",
            "verify_webhook_signature",
            "verify_webhook",
            "__version__",
        ):
            self.assertTrue(hasattr(pixelhook, name), name)

    def test_accessibility_is_a_capture_format(self) -> None:
        self.assertIn("accessibility", pixelhook.CAPTURE_FORMATS)

    def test_zero_runtime_dependencies(self) -> None:
        import ast

        with open(pixelhook.__file__, encoding="utf-8") as fh:
            tree = ast.parse(fh.read())
        imported = set()
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                imported.update(a.name.split(".")[0] for a in node.names)
            elif isinstance(node, ast.ImportFrom) and node.module:
                imported.add(node.module.split(".")[0])
        stdlib = {
            "__future__",
            "email",
            "http",
            "random",
            "hashlib",
            "hmac",
            "json",
            "socket",
            "collections",
            "time",
            "urllib",
            "uuid",
            "datetime",
            "typing",
        }
        self.assertLessEqual(imported, stdlib)


if __name__ == "__main__":
    unittest.main()


class AsyncJobTests(ClientTestCase):
    def _accepted(self, job_id: str, path: str) -> None:
        self.opener.queue_json({"id": job_id, "status": "queued", "statusUrl": path}, 202)

    def test_capture_polls_until_the_capture_finishes(self) -> None:
        self._accepted("cap_1", "/api/v1/captures/cap_1")
        self.opener.queue_json({"capture": {"id": "cap_1", "status": "queued"}})
        self.opener.queue_json({"capture": {"id": "cap_1", "status": "running"}})
        self.opener.queue_json(
            {"capture": {"id": "cap_1", "status": "completed", "pageTitle": "Hi"}}
        )
        record = self.client.capture(url="https://a.com", poll_interval=0.001)
        self.assertEqual(record["pageTitle"], "Hi")
        self.assertEqual(
            [f"{r.get_method()} {r.full_url}" for r in self.opener.requests],
            ["POST https://pixelhook.dev/api/v1/captures"]
            + ["GET https://pixelhook.dev/api/v1/captures/cap_1"] * 3,
        )

    def test_wait_timeout_raises_job_timeout(self) -> None:
        self._accepted("cap_2", "/api/v1/captures/cap_2")
        for _ in range(50):
            self.opener.queue_json({"capture": {"id": "cap_2", "status": "running"}})
        with self.assertRaises(PixelhookError) as ctx:
            self.client.capture(url="https://a.com", wait_timeout=0.03, poll_interval=0.01)
        self.assertEqual(ctx.exception.code, "JOB_TIMEOUT")

    def test_rejected_submission_is_not_polled(self) -> None:
        self.opener.queue_http_error(
            400, '{"error": {"code": "ZERO_RETENTION_DELIVERY_REQUIRED", "message": "x"}}'
        )
        with self.assertRaises(PixelhookError) as ctx:
            self.client.capture(url="https://a.com", zero_retention=True)
        self.assertEqual(ctx.exception.code, "ZERO_RETENTION_DELIVERY_REQUIRED")
        self.assertEqual(len(self.opener.requests), 1)

    def test_audit_waits_and_raises_on_failure(self) -> None:
        self._accepted("aud_1", "/api/v1/audits/aud_1")
        self.opener.queue_json(
            {"audit": {"id": "aud_1", "status": "completed", "scores": {"seo": 9}}}
        )
        self.assertEqual(
            self.client.audit("https://a.com", poll_interval=0.001)["scores"], {"seo": 9}
        )
        self._accepted("aud_2", "/api/v1/audits/aud_2")
        self.opener.queue_json(
            {
                "audit": {
                    "id": "aud_2",
                    "status": "failed",
                    "error": {"code": "QUOTA", "message": "no"},
                }
            }
        )
        with self.assertRaises(PixelhookError) as ctx:
            self.client.audit("https://a.com", poll_interval=0.001)
        self.assertEqual(ctx.exception.code, "QUOTA")

    def test_run_flow_returns_a_failed_run(self) -> None:
        self._accepted("run_1", "/api/v1/flows/flow_1/runs/run_1")
        self.opener.queue_json({"run": {"id": "run_1", "status": "failed"}, "captures": []})
        res = self.client.run_flow("flow_1", poll_interval=0.001)
        self.assertEqual(res["run"]["status"], "failed")
        self.assertEqual(self.req.full_url, "https://pixelhook.dev/api/v1/flows/flow_1/runs/run_1")
