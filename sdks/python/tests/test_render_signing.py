"""Locally signed render URLs (v2): contract test vector, defaults and validation."""

from __future__ import annotations

import calendar
import hashlib
import hmac
import unittest
import urllib.parse
from datetime import datetime, timezone

from _support import RecordingOpener

from pixelhook import PixelhookClient, create_signed_render_url

SECRET = "prs_test_secret"
KID = "rsk_testkey000000001"
PROJECT = "proj_123"
URL = "https://example.com/"
EXP = 1893456000
CANONICAL = (
    "v2|rsk_testkey000000001|proj_123|https://example.com/|png|desktop|0|light|86400|1893456000"
)
EXPECTED_SIG = "9c89898199c42119244550dfbbaf2e5cb0f0cfa70681c7ef6a227e5b0802befa"
# 2029-06-01: the vector's exp (2030-01-01) is in the future and within 400 days.
NOW = calendar.timegm((2029, 6, 1, 0, 0, 0))

CREDS = {"project_id": PROJECT, "key_id": KID, "signing_secret": SECRET}


def _sig(canonical: str) -> str:
    return hmac.new(SECRET.encode(), canonical.encode(), hashlib.sha256).hexdigest()


def _query(signed_url: str) -> dict[str, str]:
    return dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(signed_url).query))


class TestVector(unittest.TestCase):
    def test_contract_vector(self) -> None:
        self.assertEqual(_sig(CANONICAL), EXPECTED_SIG)
        out = create_signed_render_url(URL, expires_at=EXP, now=NOW, **CREDS)
        parts = urllib.parse.urlsplit(out["signedUrl"])
        self.assertEqual(
            f"{parts.scheme}://{parts.netloc}{parts.path}", "https://pixelhook.dev/api/v1/render"
        )
        self.assertEqual(
            _query(out["signedUrl"]),
            {
                "projectId": "proj_123",
                "url": "https://example.com/",
                "format": "png",
                "deviceProfile": "desktop",
                "fullPage": "0",
                "colorScheme": "light",
                "cacheTtl": "86400",
                "exp": "1893456000",
                "sv": "2",
                "kid": KID,
                "sig": EXPECTED_SIG,
            },
        )
        self.assertEqual(out["relativePath"], f"/api/v1/render?{parts.query}")
        self.assertEqual(out["exp"], EXP)
        self.assertEqual(out["expiresAt"], "2030-01-01T00:00:00.000Z")
        self.assertIn(out["signedUrl"].replace("&", "&amp;"), out["htmlEmbed"])

    def test_explicit_defaults_give_the_same_signature(self) -> None:
        out = create_signed_render_url(
            URL,
            format="png",
            device_profile="desktop",
            full_page=False,
            color_scheme="light",
            cache_ttl=86400,
            expires_at=datetime(2030, 1, 1, tzinfo=timezone.utc),
            now=NOW,
            **CREDS,
        )
        self.assertEqual(_query(out["signedUrl"])["sig"], EXPECTED_SIG)

    def test_naive_datetime_is_utc(self) -> None:
        out = create_signed_render_url(URL, expires_at=datetime(2030, 1, 1), now=NOW, **CREDS)
        self.assertEqual(out["exp"], EXP)


class DefaultsAndOptions(unittest.TestCase):
    def test_default_expiry_is_30_days(self) -> None:
        out = create_signed_render_url(URL, now=NOW, **CREDS)
        self.assertEqual(out["exp"], NOW + 30 * 86400)
        self.assertEqual(
            _query(out["signedUrl"])["sig"],
            _sig(f"v2|{KID}|proj_123|https://example.com/|png|desktop|0|light|86400|{out['exp']}"),
        )

    def test_expires_in_seconds(self) -> None:
        out = create_signed_render_url(URL, expires_in_seconds=3600, now=NOW, **CREDS)
        self.assertEqual(out["exp"], NOW + 3600)

    def test_all_options_with_resize_and_redact_in_fixed_order(self) -> None:
        target = "https://example.com/a b?x=1&y=ü"
        out = create_signed_render_url(
            target,
            format="avif",
            device_profile="iphone_15_pro",
            full_page=True,
            color_scheme="dark",
            cache_ttl=0,
            resize_width=1200,
            # Out of order, mixed snake/camel case, one disabled key.
            redaction={
                "tokens": True,
                "emails": True,
                "phones": False,
                "ssn": True,
                "credit_cards": True,
            },
            expires_at=EXP,
            base_url="https://render.example.com/",
            now=NOW,
            project_id=PROJECT,
            key_id=KID,
            signing_secret=SECRET,
        )
        self.assertTrue(out["signedUrl"].startswith("https://render.example.com/api/v1/render?"))
        q = _query(out["signedUrl"])
        self.assertEqual(q["url"], target)
        self.assertEqual(q["redact"], "emails,creditCards,ssn,tokens")
        self.assertEqual(q["resizeWidth"], "1200")
        self.assertEqual(
            q["sig"],
            _sig(
                f"v2|{KID}|proj_123|{target}|avif|iphone_15_pro|1|dark|0|1893456000"
                "|w=1200|r=emails,creditCards,ssn,tokens"
            ),
        )

    def test_all_redact_keys_in_order(self) -> None:
        out = create_signed_render_url(
            URL,
            redaction={
                "ssn": True,
                "tokens": True,
                "creditCards": True,
                "phones": True,
                "emails": True,
            },
            expires_at=EXP,
            now=NOW,
            **CREDS,
        )
        self.assertEqual(_query(out["signedUrl"])["redact"], "emails,phones,creditCards,ssn,tokens")

    def test_no_enabled_redaction_omits_redact(self) -> None:
        out = create_signed_render_url(
            URL, redaction={"emails": False}, expires_at=EXP, now=NOW, **CREDS
        )
        q = _query(out["signedUrl"])
        self.assertNotIn("redact", q)
        self.assertEqual(q["sig"], EXPECTED_SIG)


class Validation(unittest.TestCase):
    def test_invalid_options(self) -> None:
        cases = [
            ({"url": "ftp://example.com/"}, "http"),
            ({"url": "javascript:alert(1)"}, "http"),
            ({"url": "/relative"}, "http"),
            ({"url": ""}, "url"),
            ({"url": "https://example.com/?a=1|2"}, "%7C"),
            ({"url": "https://example.com/" + "a" * 1981}, "at most 2000"),
            # Two UTF-16 units each, as the API counts them.
            ({"url": "https://example.com/" + "\U0001f600" * 991}, "at most 2000"),
            ({"device_profile": "desktop|1"}, "device_profile"),
            ({"project_id": "proj|1"}, "project_id"),
            ({"format": "webp"}, "format"),
            ({"color_scheme": "blue"}, "color_scheme"),
            ({"cache_ttl": -1}, "cache_ttl"),
            ({"resize_width": 8}, "resize_width"),
            ({"expires_in_seconds": 0}, "expires_in_seconds"),
            ({"expires_in_seconds": 401 * 86400}, "expires_in_seconds"),
            ({"expires_at": NOW - 1}, "future"),
            ({"expires_at": NOW}, "future"),
            ({"expires_at": NOW + 400 * 86400 + 1}, "400 days"),
            ({"expires_at": 1.5}, "expires_at"),
            ({"project_id": ""}, "project_id"),
            ({"key_id": ""}, "key_id"),
            ({"signing_secret": ""}, "signing_secret"),
            ({"key_id": "prs_swapped"}, "key id"),
            ({"base_url": "http://pixelhook.dev"}, "https"),
        ]
        for override, message in cases:
            kwargs = {"url": URL, "now": NOW, **CREDS, **override}
            with self.subTest(override=override), self.assertRaisesRegex(ValueError, message):
                create_signed_render_url(**kwargs)  # type: ignore[arg-type]

    def test_longest_url_is_allowed(self) -> None:
        url = "https://example.com/" + "a" * 1980
        self.assertIn("sig=", create_signed_render_url(url, now=NOW, **CREDS)["signedUrl"])

    def test_exactly_400_days_is_allowed(self) -> None:
        exp = NOW + 400 * 86400
        self.assertEqual(
            create_signed_render_url(URL, expires_at=exp, now=NOW, **CREDS)["exp"], exp
        )


class ClientMethod(unittest.TestCase):
    def test_signs_with_render_signing_key_and_base_url(self) -> None:
        client = PixelhookClient(
            "ph_live_x",
            base_url="http://localhost:3000/",
            render_signing_key={"key_id": KID, "secret": SECRET},
        )
        opener = RecordingOpener()
        client._opener = opener  # type: ignore[assignment]
        out = client.create_signed_render_url(URL, project_id=PROJECT, expires_at=EXP, now=NOW)
        self.assertTrue(out["signedUrl"].startswith("http://localhost:3000/api/v1/render?"))
        self.assertEqual(_query(out["signedUrl"])["sig"], EXPECTED_SIG)
        self.assertEqual(opener.requests, [])  # local: no network request

    def test_project_id_from_key_and_camel_case_keys(self) -> None:
        client = PixelhookClient(
            "ph_live_x", render_signing_key={"keyId": KID, "secret": SECRET, "projectId": PROJECT}
        )
        out = client.create_signed_render_url(URL, expires_at=EXP, now=NOW)
        self.assertEqual(_query(out["signedUrl"])["sig"], EXPECTED_SIG)

    def test_errors(self) -> None:
        with self.assertRaisesRegex(ValueError, "render_signing_key"):
            PixelhookClient("k").create_signed_render_url(URL, project_id="p")
        with self.assertRaisesRegex(ValueError, "project_id"):
            PixelhookClient(
                "k", render_signing_key={"key_id": KID, "secret": SECRET}
            ).create_signed_render_url(URL)
        with self.assertRaisesRegex(ValueError, "key_id"):
            PixelhookClient("k", render_signing_key={"key_id": "", "secret": SECRET})


if __name__ == "__main__":
    unittest.main()
