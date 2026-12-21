from __future__ import annotations

import logging
from typing import Any
from unittest import mock

import pytest
from llama_index.core.readers.base import BasePydanticReader, BaseReader
from llama_index.core.schema import Document
from pixelhook import PixelhookError

from llama_index.readers.pixelhook import PixelhookWebReader


def make_record(url: str, **overrides: Any) -> dict[str, Any]:
    slug = url.rstrip("/").rsplit("/", 1)[-1]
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


class FakeClient:
    """Stands in for ``pixelhook.PixelhookClient``: no network."""

    def __init__(self, records: dict[str, Any] | None = None) -> None:
        self.records = records or {}
        self.calls: list[dict[str, Any]] = []

    def capture(self, **kwargs: Any) -> dict[str, Any]:
        self.calls.append(kwargs)
        result = self.records.get(kwargs["url"]) or make_record(kwargs["url"])
        if isinstance(result, Exception):
            raise result
        return result


def failure(code: str = "NAVIGATION_FAILED") -> PixelhookError:
    return PixelhookError("net::ERR_NAME_NOT_RESOLVED", 422, code, {"id": "cap_failed"})


def test_class() -> None:
    names_of_base_classes = [b.__name__ for b in PixelhookWebReader.__mro__]
    assert BaseReader.__name__ in names_of_base_classes
    assert BasePydanticReader.__name__ in names_of_base_classes
    assert PixelhookWebReader.class_name() == "PixelhookWebReader"


def test_is_remote() -> None:
    assert PixelhookWebReader(client=FakeClient()).is_remote is True


def test_load_data_success_and_metadata() -> None:
    client = FakeClient()
    docs = PixelhookWebReader(client=client).load_data(["https://a.test/page"])

    assert len(docs) == 1
    assert isinstance(docs[0], Document)
    assert docs[0].text == "# page\n\nBody of page."
    assert docs[0].metadata == {
        "source": "https://a.test/page?redirected=1",
        "title": "Title of page",
        "capture_id": "cap_page",
        "target_url": "https://a.test/page",
        "http_status": 200,
        "credits_charged": 1,
    }
    assert client.calls == [{"url": "https://a.test/page", "formats": ["markdown"]}]


def test_metadata_falls_back_and_drops_missing_values() -> None:
    record = {
        "id": "cap_x",
        "status": "completed",
        "extractedJson": {"markdown": "hi", "metadata": {"httpStatus": 203}},
    }
    docs = PixelhookWebReader(client=FakeClient({"https://b.test/x": record})).load_data(
        ["https://b.test/x"]
    )
    assert docs[0].metadata == {
        "source": "https://b.test/x",
        "capture_id": "cap_x",
        "target_url": "https://b.test/x",
        "http_status": 203,
    }


def test_metadata_has_diagnostics_summary_and_stealth_options_pass_through() -> None:
    summary = "stealth (auto): used, challenge cleared; proxy (de): 1.2 MB"
    diagnostics = {
        "summary": summary,
        "stealth": {"mode": "auto", "used": True, "challengeSeen": True, "challengeCleared": True},
        "network": {"route": "proxy", "country": "de", "proxyBytes": 1258291, "capped": False},
        "warnings": [],
        "challengeDetected": False,
    }
    client = FakeClient(
        {"https://a.test/guarded": make_record("https://a.test/guarded", diagnostics=diagnostics)}
    )
    options = {"stealth": "auto", "proxy_mode": "always", "proxy_country": "de"}
    reader = PixelhookWebReader(client=client, capture_options=options)
    doc = reader.load_data("https://a.test/guarded")[0]

    assert doc.metadata["diagnostics_summary"] == summary
    assert client.calls == [{"url": "https://a.test/guarded", "formats": ["markdown"], **options}]


def test_null_diagnostics_summary_is_left_out() -> None:
    diagnostics = {"summary": None, "stealth": None, "network": None, "warnings": []}
    client = FakeClient(
        {"https://a.test/plain": make_record("https://a.test/plain", diagnostics=diagnostics)}
    )
    doc = PixelhookWebReader(client=client).load_data("https://a.test/plain")[0]
    assert "diagnostics_summary" not in doc.metadata


def test_multiple_urls_in_order() -> None:
    client = FakeClient()
    urls = ["https://a.test/one", "https://a.test/two", "https://a.test/three"]
    docs = PixelhookWebReader(client=client).load_data(urls)
    assert [d.metadata["capture_id"] for d in docs] == ["cap_one", "cap_two", "cap_three"]
    assert [c["url"] for c in client.calls] == urls


def test_single_url_string_is_accepted() -> None:
    docs = PixelhookWebReader(client=FakeClient()).load_data("https://a.test/solo")
    assert [d.metadata["capture_id"] for d in docs] == ["cap_solo"]


def test_lazy_load_data_is_lazy() -> None:
    client = FakeClient()
    it = PixelhookWebReader(client=client).lazy_load_data(["https://a.test/1", "https://a.test/2"])
    assert client.calls == []
    next(iter(it))
    assert len(client.calls) == 1


def test_failure_raises_by_default() -> None:
    reader = PixelhookWebReader(client=FakeClient({"https://a.test/bad": failure()}))
    with pytest.raises(PixelhookError) as exc:
        reader.load_data(["https://a.test/ok", "https://a.test/bad"])
    assert exc.value.code == "NAVIGATION_FAILED"


def test_continue_on_failure_skips_and_logs(caplog: pytest.LogCaptureFixture) -> None:
    reader = PixelhookWebReader(
        client=FakeClient({"https://a.test/bad": failure()}), continue_on_failure=True
    )
    with caplog.at_level(logging.WARNING, logger="llama_index.readers.pixelhook.base"):
        docs = reader.load_data(["https://a.test/ok", "https://a.test/bad", "https://a.test/end"])

    assert [d.metadata["capture_id"] for d in docs] == ["cap_ok", "cap_end"]
    assert "https://a.test/bad" in caplog.text
    assert "NAVIGATION_FAILED" in caplog.text


def test_text_format() -> None:
    client = FakeClient()
    docs = PixelhookWebReader(client=client, formats=["text"]).load_data(["https://a.test/p"])
    assert docs[0].text == "p text"
    assert client.calls[0]["formats"] == ["text"]


def test_missing_content_gives_empty_text() -> None:
    record = make_record("https://a.test/p", extractedJson=None)
    docs = PixelhookWebReader(client=FakeClient({"https://a.test/p": record})).load_data(
        ["https://a.test/p"]
    )
    assert docs[0].text == ""


def test_capture_options_are_passed_through() -> None:
    client = FakeClient()
    PixelhookWebReader(
        client=client,
        formats=["markdown", "png"],
        capture_options={"device_profile": "pixel_8", "full_page": True},
    ).load_data(["https://a.test/p"])
    assert client.calls[0] == {
        "url": "https://a.test/p",
        "formats": ["markdown", "png"],
        "device_profile": "pixel_8",
        "full_page": True,
    }


@pytest.mark.parametrize(
    ("kwargs", "error"),
    [
        ({"formats": ["png"]}, ValueError),
        ({"formats": ["markdown", "png", "webp"]}, ValueError),
        ({"formats": "markdown"}, TypeError),
        ({"capture_options": {"formats": ["text"]}}, ValueError),
        ({"capture_options": {"url": "https://x.test"}}, ValueError),
    ],
)
def test_invalid_arguments(kwargs: dict, error: type) -> None:
    with pytest.raises(error):
        PixelhookWebReader(client=FakeClient(), **kwargs)


def test_api_key_from_env(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("PIXELHOOK_API_KEY", "ph_env")
    with mock.patch("llama_index.readers.pixelhook._common.PixelhookClient") as cls:
        PixelhookWebReader()
    cls.assert_called_once_with(api_key="ph_env")


def test_explicit_api_key_and_base_url_not_serialized(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("PIXELHOOK_API_KEY", raising=False)
    with mock.patch("llama_index.readers.pixelhook._common.PixelhookClient") as cls:
        reader = PixelhookWebReader(api_key="ph_secret", base_url="https://staging.test")
    cls.assert_called_once_with(api_key="ph_secret", base_url="https://staging.test")
    assert "ph_secret" not in repr(reader)
    data = reader.to_dict()
    assert "api_key" not in data
    assert data["base_url"] == "https://staging.test"
    assert data["is_remote"] is True
    assert data["class_name"] == "PixelhookWebReader"


def test_missing_api_key(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("PIXELHOOK_API_KEY", raising=False)
    with pytest.raises(ValueError, match="PIXELHOOK_API_KEY"):
        PixelhookWebReader()


def test_async_load_data() -> None:
    import asyncio

    docs = asyncio.run(PixelhookWebReader(client=FakeClient()).aload_data(["https://a.test/z"]))
    assert docs[0].text.startswith("# z")
