from __future__ import annotations

from typing import Any

import pytest
from pixelhook import PixelhookError


def make_record(url: str, **overrides: Any) -> dict[str, Any]:
    slug = url.rstrip("/").rsplit("/", 1)[-1] or "home"
    record: dict[str, Any] = {
        "id": f"cap_{slug}",
        "status": "completed",
        "targetUrl": url,
        "finalUrl": url + "?redirected=1",
        "pageTitle": f"Title of {slug}",
        "httpStatus": 200,
        "creditsCharged": 1,
        "extractedJson": {"markdown": f"# {slug}\n\nBody of {slug}.", "text": f"{slug} text"},
    }
    record.update(overrides)
    return record


#: A capture's ``diagnostics`` after stealth cleared a challenge through the managed proxy.
DIAGNOSTICS: dict[str, Any] = {
    "summary": "stealth (auto): used, challenge cleared; proxy (de): 1.2 MB",
    "stealth": {"mode": "auto", "used": True, "challengeSeen": True, "challengeCleared": True},
    "network": {"route": "proxy", "country": "de", "proxyBytes": 1258291, "capped": False},
    "warnings": [],
    "challengeDetected": False,
}


class FakeClient:
    """Stands in for ``pixelhook.PixelhookClient``: no network."""

    def __init__(self, records: dict[str, Any] | None = None, image: bytes = b"\x89PNG") -> None:
        # url -> record dict, or an Exception instance to raise
        self.records = records or {}
        self.image = image
        self.capture_calls: list[dict[str, Any]] = []
        self.download_calls: list[tuple[str, Any]] = []

    def capture(self, **kwargs: Any) -> dict[str, Any]:
        self.capture_calls.append(kwargs)
        result = self.records.get(kwargs["url"])
        if result is None:
            result = make_record(kwargs["url"])
        if isinstance(result, Exception):
            raise result
        return result

    def download_artifact(self, capture_id: str, kind: Any = None) -> bytes:
        self.download_calls.append((capture_id, kind))
        return self.image


@pytest.fixture
def fake_client() -> FakeClient:
    return FakeClient()


def failure(code: str = "NAVIGATION_FAILED", message: str = "net::ERR_NAME_NOT_RESOLVED"):
    return PixelhookError(message, 422, code, {"id": "cap_failed"})
