from __future__ import annotations

import logging
from unittest import mock

import pytest
from conftest import DIAGNOSTICS, FakeClient, failure, make_record
from langchain_core.document_loaders import BaseLoader
from langchain_core.documents import Document
from pixelhook import PixelhookError

from langchain_pixelhook import PixelhookLoader


def test_is_a_base_loader(fake_client: FakeClient) -> None:
    assert isinstance(PixelhookLoader("https://a.test", client=fake_client), BaseLoader)


def test_single_url_success(fake_client: FakeClient) -> None:
    docs = PixelhookLoader("https://a.test/page", client=fake_client).load()

    assert len(docs) == 1
    assert isinstance(docs[0], Document)
    assert docs[0].page_content == "# page\n\nBody of page."
    assert fake_client.capture_calls == [{"url": "https://a.test/page", "formats": ["markdown"]}]


def test_metadata(fake_client: FakeClient) -> None:
    doc = PixelhookLoader("https://a.test/page", client=fake_client).load()[0]

    assert doc.metadata == {
        "source": "https://a.test/page?redirected=1",
        "title": "Title of page",
        "capture_id": "cap_page",
        "target_url": "https://a.test/page",
        "http_status": 200,
        "credits_charged": 1,
    }


def test_metadata_falls_back_and_drops_missing_values() -> None:
    record = {
        "id": "cap_x",
        "status": "completed",
        "extractedJson": {"markdown": "hi", "metadata": {"httpStatus": 203}},
    }
    client = FakeClient({"https://b.test/x": record})
    doc = PixelhookLoader("https://b.test/x", client=client).load()[0]

    assert doc.metadata == {
        "source": "https://b.test/x",
        "capture_id": "cap_x",
        "target_url": "https://b.test/x",
        "http_status": 203,
    }


def test_metadata_has_diagnostics_summary_and_stealth_options_pass_through() -> None:
    record = make_record("https://a.test/guarded", diagnostics=DIAGNOSTICS)
    client = FakeClient({"https://a.test/guarded": record})
    options = {"stealth": "auto", "proxy_mode": "always", "proxy_country": "de"}
    loader = PixelhookLoader("https://a.test/guarded", client=client, capture_options=options)
    doc = loader.load()[0]

    assert doc.metadata["diagnostics_summary"] == DIAGNOSTICS["summary"]
    assert client.capture_calls == [
        {"url": "https://a.test/guarded", "formats": ["markdown"], **options}
    ]


def test_null_diagnostics_summary_is_left_out() -> None:
    diagnostics = {"summary": None, "stealth": None, "network": None, "warnings": []}
    record = make_record("https://a.test/plain", diagnostics=diagnostics)
    doc = PixelhookLoader(
        "https://a.test/plain", client=FakeClient({"https://a.test/plain": record})
    ).load()[0]
    assert "diagnostics_summary" not in doc.metadata


def test_multiple_urls_in_order(fake_client: FakeClient) -> None:
    urls = ["https://a.test/one", "https://a.test/two", "https://a.test/three"]
    docs = PixelhookLoader(urls, client=fake_client).load()

    assert [d.metadata["capture_id"] for d in docs] == ["cap_one", "cap_two", "cap_three"]
    assert [c["url"] for c in fake_client.capture_calls] == urls


def test_lazy_load_is_lazy(fake_client: FakeClient) -> None:
    it = PixelhookLoader(["https://a.test/1", "https://a.test/2"], client=fake_client).lazy_load()
    assert fake_client.capture_calls == []
    next(it)
    assert len(fake_client.capture_calls) == 1


def test_failure_raises_by_default() -> None:
    client = FakeClient({"https://a.test/bad": failure()})
    loader = PixelhookLoader(["https://a.test/ok", "https://a.test/bad"], client=client)

    with pytest.raises(PixelhookError) as exc:
        loader.load()
    assert exc.value.code == "NAVIGATION_FAILED"


def test_continue_on_failure_skips_and_logs(caplog: pytest.LogCaptureFixture) -> None:
    client = FakeClient({"https://a.test/bad": failure()})
    loader = PixelhookLoader(
        ["https://a.test/ok", "https://a.test/bad", "https://a.test/last"],
        client=client,
        continue_on_failure=True,
    )

    with caplog.at_level(logging.WARNING, logger="langchain_pixelhook.document_loaders"):
        docs = loader.load()

    assert [d.metadata["capture_id"] for d in docs] == ["cap_ok", "cap_last"]
    assert "https://a.test/bad" in caplog.text
    assert "NAVIGATION_FAILED" in caplog.text


def test_non_pixelhook_errors_propagate_even_with_continue_on_failure() -> None:
    client = FakeClient({"https://a.test/bad": RuntimeError("bug")})
    loader = PixelhookLoader("https://a.test/bad", client=client, continue_on_failure=True)
    with pytest.raises(RuntimeError):
        loader.load()


def test_text_format_sets_page_content(fake_client: FakeClient) -> None:
    docs = PixelhookLoader("https://a.test/p", client=fake_client, formats=["text"]).load()
    assert docs[0].page_content == "p text"
    assert fake_client.capture_calls[0]["formats"] == ["text"]


def test_markdown_wins_over_text(fake_client: FakeClient) -> None:
    loader = PixelhookLoader(
        "https://a.test/p", client=fake_client, formats=["png", "text", "markdown"]
    )
    assert loader.load()[0].page_content.startswith("# p")


def test_missing_content_gives_empty_string() -> None:
    client = FakeClient({"https://a.test/p": make_record("https://a.test/p", extractedJson=None)})
    assert PixelhookLoader("https://a.test/p", client=client).load()[0].page_content == ""


def test_capture_options_are_passed_through(fake_client: FakeClient) -> None:
    PixelhookLoader(
        "https://a.test/p",
        client=fake_client,
        capture_options={"device_profile": "iphone_15_pro", "wait_for_selector": "main"},
    ).load()
    assert fake_client.capture_calls[0] == {
        "url": "https://a.test/p",
        "formats": ["markdown"],
        "device_profile": "iphone_15_pro",
        "wait_for_selector": "main",
    }


@pytest.mark.parametrize(
    ("kwargs", "error"),
    [
        ({"formats": ["png"]}, ValueError),
        ({"formats": ["markdown", "png", "jpeg"]}, ValueError),
        ({"formats": "markdown"}, TypeError),
        ({"capture_options": {"formats": ["text"]}}, ValueError),
        ({"capture_options": {"url": "https://x.test"}}, ValueError),
    ],
)
def test_invalid_arguments(fake_client: FakeClient, kwargs: dict, error: type) -> None:
    with pytest.raises(error):
        PixelhookLoader("https://a.test", client=fake_client, **kwargs)


def test_api_key_from_env(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("PIXELHOOK_API_KEY", "ph_env")
    with mock.patch("langchain_pixelhook._common.PixelhookClient") as cls:
        PixelhookLoader("https://a.test")
    cls.assert_called_once_with(api_key="ph_env")


def test_explicit_api_key_and_base_url(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("PIXELHOOK_API_KEY", "ph_env")
    with mock.patch("langchain_pixelhook._common.PixelhookClient") as cls:
        PixelhookLoader("https://a.test", api_key="ph_arg", base_url="https://staging.test")
    cls.assert_called_once_with(api_key="ph_arg", base_url="https://staging.test")


def test_missing_api_key(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("PIXELHOOK_API_KEY", raising=False)
    with pytest.raises(ValueError, match="PIXELHOOK_API_KEY"):
        PixelhookLoader("https://a.test")
