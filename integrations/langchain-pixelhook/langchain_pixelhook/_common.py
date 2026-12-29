"""Helpers shared by the Pixelhook loader and tools. Not part of the public API."""

from __future__ import annotations

import os
import re
import urllib.parse
from collections.abc import Mapping, Sequence
from typing import Any, Optional

from pixelhook import PixelhookClient

API_KEY_ENV = "PIXELHOOK_API_KEY"

#: One capture produces at most one image; the API refuses two image formats.
IMAGE_FORMATS = frozenset({"png", "jpeg", "avif", "webp", "tiff", "gif"})

#: Text formats that can become a document's content, in order of preference.
CONTENT_FORMATS = ("markdown", "text")

#: Capture options the integration sets itself; callers may not override them.
RESERVED_CAPTURE_OPTIONS = frozenset({"url", "html", "formats"})

UNTRUSTED_TAG = "untrusted_page_content"
# Invisible characters (Unicode category Cf), which Python's `re` has no class for.
_FORMAT_CHARS = (
    "\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890\u0891\u08e2\u180e\u200b-\u200f"
    "\u202a-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd"
    "\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001"
    "\U000e0020-\U000e007f"
)
# An opening or closing delimiter as a page could spell it for a model to misread: any case, with
# spaces, line breaks or invisible characters inside the tag, and lookalike angle brackets (the
# same rule as Pixelhook's MCP server).
_DELIMITER_LOOKALIKE = re.compile(
    rf"[<\uff1c\ufe64](?=[\s/{_FORMAT_CHARS}]*"
    + rf"[\s{_FORMAT_CHARS}]*".join(UNTRUSTED_TAG)
    + ")",
    re.IGNORECASE,
)


def resolve_client(
    client: Optional[PixelhookClient],
    api_key: Optional[str],
    base_url: Optional[str],
) -> PixelhookClient:
    """Return ``client``, or build one from ``api_key`` (or ``$PIXELHOOK_API_KEY``)."""
    if client is not None:
        return client
    key = api_key or os.environ.get(API_KEY_ENV)
    if not key:
        raise ValueError(
            f"No Pixelhook API key: pass api_key=... or set the {API_KEY_ENV} environment variable."
        )
    kwargs: dict[str, Any] = {"api_key": key}
    if base_url:
        kwargs["base_url"] = base_url
    return PixelhookClient(**kwargs)


def normalize_urls(urls: Any) -> list[str]:
    if isinstance(urls, str):
        return [urls]
    if not isinstance(urls, Sequence) or not all(isinstance(u, str) for u in urls):
        raise TypeError("urls must be a string or a list of strings")
    return list(urls)


def validate_formats(formats: Optional[Sequence[str]]) -> tuple[list[str], str]:
    """Check ``formats`` and return ``(formats, content_format)``.

    ``content_format`` is ``"markdown"`` when requested, else ``"text"``. At least one of them is
    required, and at most one image format is allowed.
    """
    if isinstance(formats, str):
        raise TypeError('formats must be a list of strings, for example ["markdown"]')
    fmts = list(formats) if formats is not None else ["markdown"]
    content_format = next((f for f in CONTENT_FORMATS if f in fmts), None)
    if content_format is None:
        raise ValueError('formats must include "markdown" or "text" to produce page content')
    images = [f for f in fmts if f in IMAGE_FORMATS]
    if len(images) > 1:
        raise ValueError(f"Request at most one image format per capture, got {images}")
    return fmts, content_format


def check_capture_options(options: Optional[Mapping[str, Any]]) -> dict[str, Any]:
    """Copy ``capture_options``, refusing keys that the integration sets itself."""
    if options is None:
        return {}
    if not isinstance(options, Mapping):
        raise TypeError("capture_options must be a dict of PixelhookClient.capture() keywords")
    reserved = sorted(RESERVED_CAPTURE_OPTIONS.intersection(options))
    if reserved:
        raise ValueError(
            f"capture_options may not set {reserved}: pass urls and formats to the integration"
        )
    return dict(options)


def page_content(record: Mapping[str, Any], content_format: str) -> str:
    extracted = record.get("extractedJson") or {}
    value = extracted.get(content_format)
    return value if isinstance(value, str) else ""


def diagnostics_summary(record: Mapping[str, Any]) -> Optional[str]:
    """The capture's ``diagnostics.summary``: one line about what stealth and the managed proxy
    did, or that the final page was a bot challenge. ``None`` when there is nothing to report."""
    diagnostics = record.get("diagnostics")
    if not isinstance(diagnostics, Mapping):
        return None
    summary = diagnostics.get("summary")
    return summary if isinstance(summary, str) and summary else None


def record_metadata(record: Mapping[str, Any], url: str) -> dict[str, Any]:
    """Document metadata for a capture record. Keys whose value is unknown are left out, because
    several vector stores refuse ``None`` metadata values."""
    extracted = record.get("extractedJson") or {}
    page_meta = extracted.get("metadata") if isinstance(extracted, Mapping) else None
    http_status = record.get("httpStatus")
    if http_status is None and isinstance(page_meta, Mapping):
        http_status = page_meta.get("httpStatus")
    metadata = {
        "source": record.get("finalUrl") or url,
        "title": record.get("pageTitle"),
        "capture_id": record.get("id"),
        "target_url": record.get("targetUrl") or url,
        "http_status": http_status,
        "credits_charged": record.get("creditsCharged"),
        "diagnostics_summary": diagnostics_summary(record),
    }
    return {k: v for k, v in metadata.items() if v is not None}


def artifact_path(capture_id: str) -> str:
    """API path of a capture's stored artifact (downloading it needs the API key)."""
    return f"/api/v1/captures/{urllib.parse.quote(capture_id, safe='')}/artifact"


def truncate(text: str, max_chars: Optional[int]) -> tuple[str, bool]:
    if max_chars is None or len(text) <= max_chars:
        return text, False
    return text[:max_chars], True


def wrap_untrusted(text: str) -> str:
    """Wrap page content in delimiters so a model can tell it apart from instructions. Any
    delimiter inside the page, or a lookalike, is defused: the page cannot end the block early."""
    safe = _DELIMITER_LOOKALIKE.sub("&lt;", text)
    return f"<{UNTRUSTED_TAG}>\n{safe}\n</{UNTRUSTED_TAG}>"
