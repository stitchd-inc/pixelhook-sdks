"""Official Python SDK for the Pixelhook Website Capture & Intelligence API."""

from __future__ import annotations

import email.utils
import hashlib
import hmac
import http.client
import json
import random
import socket
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from collections.abc import Iterator, Mapping
from datetime import datetime, timezone
from typing import Any, Callable, NamedTuple

__version__ = "3.6.0"
_CLIENT_ID = f"pixelhook-python/{__version__}"
_DEFAULT_BASE_URL = "https://pixelhook.dev"

_TERMINAL_STATUSES = {"completed", "failed", "blocked"}
_DEFAULT_WAIT_TIMEOUT = 600.0

#: Every capture format. One capture produces one image: request at most one image format
#: (the API refuses several with VALIDATION_ERROR). ``mhtml`` is an MHTML web archive
#: (``multipart/related``), downloaded with ``download_artifact(id, kind="mhtml")``.
#: ``accessibility`` checks the rendered page against WCAG 2.2 A and AA (+1 credit).
CAPTURE_FORMATS = (
    "png",
    "jpeg",
    "avif",
    "webp",
    "tiff",
    "gif",
    "pdf",
    "video",
    "html",
    "mhtml",
    "markdown",
    "text",
    "metadata",
    "elements",
    "json",
    "audit",
    "accessibility",
)

#: Resource types ``block_resources`` accepts (Chromium / Playwright resource type names).
BLOCKABLE_RESOURCE_TYPES = (
    "image",
    "media",
    "font",
    "stylesheet",
    "script",
    "xhr",
    "fetch",
    "websocket",
    "eventsource",
    "manifest",
    "texttrack",
    "other",
)

#: Stored artifacts ``download_artifact(id, kind)`` can fetch besides the image.
ARTIFACT_KINDS = ("pdf", "video", "html", "mhtml")

#: Error codes a capture can fail with (the record's ``errorCode``; ``PixelhookError.code`` from
#: :meth:`PixelhookClient.capture`). Failed captures are charged 0 credits. Not exhaustive: other
#: codes (for example ``NAVIGATION_FAILED``) can appear.
#:
#: * ``TARGET_HTTP_ERROR``: ``fail_on_4xx`` / ``fail_on_5xx`` matched (the message has the status).
#: * ``SELECTOR_MISSING`` / ``SELECTOR_PRESENT``: ``fail_if_selector_missing`` / ``..._present``.
#: * ``CONTENT_MATCHED`` / ``CONTENT_MISSING``: ``fail_if_content_contains`` / ``..._missing``.
#: * ``REQUEST_FAILED``: a request matching ``fail_if_request_failed`` failed.
#: * ``WAIT_FOR_SELECTOR_TIMEOUT``, ``WAIT_FOR_SELECTOR_HIDDEN_TIMEOUT``,
#:   ``WAIT_FOR_FUNCTION_TIMEOUT``, ``CLICK_SELECTOR_NOT_FOUND``, ``HOVER_SELECTOR_NOT_FOUND``: a
#:   wait or click failed; with ``best_attempt=True`` they become ``diagnostics.warnings`` entries.
#: * ``PROXY_INVALID`` (bad or non-public proxy server) and ``PROXY_CONNECTION_FAILED``.
#: * ``PROXY_UNAVAILABLE`` (the managed proxy could not serve the capture; 0 credits) and
#:   ``PROXY_BUDGET_EXCEEDED`` (more than 40 MB through the managed proxy), with
#:   ``proxy_mode="always"``.
CAPTURE_ERROR_CODES = (
    "TARGET_HTTP_ERROR",
    "SELECTOR_MISSING",
    "SELECTOR_PRESENT",
    "CONTENT_MATCHED",
    "CONTENT_MISSING",
    "REQUEST_FAILED",
    "WAIT_FOR_SELECTOR_TIMEOUT",
    "WAIT_FOR_SELECTOR_HIDDEN_TIMEOUT",
    "WAIT_FOR_FUNCTION_TIMEOUT",
    "CLICK_SELECTOR_NOT_FOUND",
    "HOVER_SELECTOR_NOT_FOUND",
    "PROXY_INVALID",
    "PROXY_CONNECTION_FAILED",
    "PROXY_UNAVAILABLE",
    "PROXY_BUDGET_EXCEEDED",
)

#: Countries the managed proxy can exit in (``proxy_country``). ``capabilities()["managedProxy"]``
#: has the live list and whether the proxy is available.
MANAGED_PROXY_COUNTRIES = (
    "us",
    "ca",
    "mx",
    "br",
    "ar",
    "gb",
    "ie",
    "fr",
    "de",
    "nl",
    "be",
    "ch",
    "at",
    "es",
    "pt",
    "it",
    "se",
    "no",
    "dk",
    "fi",
    "pl",
    "au",
    "nz",
    "jp",
    "kr",
    "in",
    "sg",
    "ae",
    "za",
)

_LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1"}
_CREDENTIAL_HEADERS = {"authorization", "x-api-key"}


def _origin(url: str) -> tuple[str, str, int | None]:
    parsed = urllib.parse.urlsplit(url)
    scheme = parsed.scheme.lower()
    port = parsed.port or {"http": 80, "https": 443}.get(scheme)
    return scheme, (parsed.hostname or "").lower(), port


def _quote(segment: str) -> str:
    """Percent-encode a single path segment (``/``, ``?`` and ``#`` included). An empty, ``.`` or
    ``..`` id is refused: the request could go to another endpoint."""
    if segment in ("", ".", ".."):
        raise ValueError('An id must not be empty, "." or ".."')
    return urllib.parse.quote(segment, safe="")


def _validate_base_url(base_url: str) -> str:
    parsed = urllib.parse.urlsplit(base_url)
    scheme = parsed.scheme.lower()
    host = (parsed.hostname or "").lower()
    if not host:
        raise ValueError("base_url must be an absolute URL, e.g. https://pixelhook.dev")
    if scheme == "https" or (scheme == "http" and host in _LOCAL_HOSTS):
        return base_url.rstrip("/")
    raise ValueError("base_url must use https:// (http:// is only allowed for localhost/127.0.0.1)")


class _CredentialSafeRedirectHandler(urllib.request.HTTPRedirectHandler):
    """Follows redirects but never forwards API credentials to a different origin."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):  # type: ignore[override]
        new_req = super().redirect_request(req, fp, code, msg, headers, newurl)
        if new_req is not None and _origin(req.full_url) != _origin(new_req.full_url):
            for store in (new_req.headers, new_req.unredirected_hdrs):
                for name in list(store):
                    if name.lower() in _CREDENTIAL_HEADERS:
                        del store[name]
        return new_req


def _parse_signature(header: str | None) -> str | None:
    if not header or not isinstance(header, str):
        return None
    value = header.strip()
    if not value.lower().startswith("sha256="):
        return None
    return value[len("sha256=") :].strip().lower()


def _hmac_matches(secret: str, message: bytes, provided_hex: str) -> bool:
    expected = hmac.new(secret.encode("utf-8"), message, hashlib.sha256).hexdigest()
    return hmac.compare_digest(provided_hex.encode("ascii", "replace"), expected.encode("ascii"))


def verify_webhook_signature(
    payload: bytes | str,
    signature: str | None,
    timestamp: str | int | None,
    secret: str,
    *,
    tolerance_seconds: int | None = 300,
    now: float | None = None,
) -> bool:
    """Verify a Pixelhook webhook delivery.

    Pixelhook signs every delivery with
    ``X-Pixelhook-Signature-V2: sha256=<hex HMAC-SHA256 of "<timestamp>.<raw body>">`` and sends
    ``X-Pixelhook-Timestamp: <unix seconds>``. The timestamp is covered by the signature and must
    be within ``tolerance_seconds`` (default 300) of now, which blocks replays.

    ``payload`` is the raw request body exactly as received (bytes, or a ``str`` that is encoded
    as UTF-8), not re-serialized JSON. ``signature`` is the ``X-Pixelhook-Signature-V2`` header
    value and ``timestamp`` the ``X-Pixelhook-Timestamp`` header value. Pass
    ``tolerance_seconds=None`` (or ``0``) to skip the freshness check. ``now`` overrides the
    current time (unix seconds) for tests.

    Returns ``True`` only if the signature is valid (compared in constant time) and the delivery
    is fresh.
    """
    if not secret or payload is None or timestamp is None:
        return False
    ts_text = str(timestamp).strip()
    # isdigit() alone also accepts digits such as "\u00b2" and "\u0663".
    if not (ts_text.isascii() and ts_text.isdigit()) or len(ts_text) > 12:
        return False
    provided = _parse_signature(signature)
    if provided is None:
        return False
    if isinstance(payload, str):
        try:
            payload = payload.encode("utf-8")
        except UnicodeEncodeError:  # a lone surrogate: not a body Pixelhook sent
            return False
    if not _hmac_matches(secret, ts_text.encode("ascii") + b"." + payload, provided):
        return False
    if tolerance_seconds:
        current = time.time() if now is None else now
        if abs(current - int(ts_text)) > tolerance_seconds:
            return False
    return True


def _header(headers: Mapping[str, Any], name: str) -> str | None:
    getter = getattr(headers, "get", None)
    if getter is not None:
        value = getter(name)
        if value is None:
            lowered = name.lower()
            for key in list(headers.keys()):
                if str(key).lower() == lowered:
                    value = headers[key]
                    break
        if isinstance(value, (list, tuple)):
            value = value[0] if value else None
        return None if value is None else str(value)
    return None


def verify_webhook(
    payload: bytes | str,
    headers: Mapping[str, Any],
    secret: str,
    *,
    tolerance_seconds: int | None = 300,
    now: float | None = None,
) -> bool:
    """Verify a webhook straight from its request headers (any case-insensitive or plain
    mapping): reads ``X-Pixelhook-Signature-V2`` and ``X-Pixelhook-Timestamp`` and calls
    :func:`verify_webhook_signature`. Also verifies Capture Flow alerts sent to a Custom Webhook
    alert route (pass the route's secret)."""
    return verify_webhook_signature(
        payload,
        _header(headers, "X-Pixelhook-Signature-V2"),
        _header(headers, "X-Pixelhook-Timestamp"),
        secret,
        tolerance_seconds=tolerance_seconds,
        now=now,
    )


class PixelhookError(Exception):
    """Raised for API errors, network failures, timeouts and malformed responses.

    ``status`` is the HTTP status (``0`` when no response was received), ``code`` the API error
    code (``"TIMEOUT"``, ``"CONNECTION_ERROR"`` or ``"INVALID_RESPONSE"`` for client-side
    failures) and ``body`` the parsed JSON error response when there was one (a failed capture
    keeps its ``id`` and partial ``outputs`` there).
    """

    def __init__(self, message: str, status: int = 0, code: str | None = None, body: Any = None):
        super().__init__(message)
        self.status = status
        self.code = code
        self.body = body


class PixelhookConnectionError(PixelhookError):
    """Pixelhook could not be reached, or the connection broke (code ``CONNECTION_ERROR``,
    status 0). Raised after all retries are used up.

    ``phase`` is ``"request"`` when no response arrived and ``"response"`` when the response broke
    off while it was read; ``attempts`` counts every attempt, retries included; ``cause`` (also
    ``__cause__``) is the underlying exception.
    """

    def __init__(self, message: str, *, phase: str, attempts: int, cause: BaseException | None):
        super().__init__(message, 0, "CONNECTION_ERROR")
        self.phase = phase
        self.attempts = attempts
        self.cause = cause


class _Deadline(NamedTuple):
    """The end of a wait: requests and retry delays stop at ``at`` (``time.monotonic()``) and
    raise ``error``."""

    at: float
    error: PixelhookError


def _is_timeout(exc: BaseException) -> bool:
    if isinstance(exc, (socket.timeout, TimeoutError)):
        return True
    reason = getattr(exc, "reason", None)
    return isinstance(reason, (socket.timeout, TimeoutError))


# --------------------------------------------------------------------------- retries

_RETRY_STATUSES_IDEMPOTENT = {408, 429, 500, 502, 503, 504}
_MAX_RETRY_AFTER = 60.0
_TRANSPORT_ERRORS = (urllib.error.URLError, OSError, http.client.HTTPException)


def _is_pre_send_failure(exc: BaseException) -> bool:
    """True for connection failures before any byte of the request was sent (refused, DNS)."""
    reason = getattr(exc, "reason", exc)
    return isinstance(reason, (ConnectionRefusedError, socket.gaierror))


def _parse_retry_after(value: Any, now: float | None = None) -> float | None:
    """``Retry-After`` in seconds (delta seconds or HTTP date), capped at 60; ``None`` if absent."""
    if value is None:
        return None
    text = str(value).strip()
    if not text:
        return None
    if text.isascii() and text.replace(".", "", 1).isdigit():
        return min(float(text), _MAX_RETRY_AFTER)
    try:
        when = email.utils.parsedate_to_datetime(text)
    except (TypeError, ValueError, IndexError):
        return None
    if when is None:
        return None
    if when.tzinfo is None:
        when = when.replace(tzinfo=timezone.utc)
    current = time.time() if now is None else now
    return min(max(0.0, when.timestamp() - current), _MAX_RETRY_AFTER)


def _backoff(attempt: int) -> float:
    """Delay before retry ``attempt`` (0-based): ``min(0.5 s * 2^n, 8 s)`` + 0-0.25 s jitter."""
    return min(0.5 * 2**attempt, 8.0) + random.uniform(0.0, 0.25)


# --------------------------------------------------------------------------- signed render URLs

_RENDER_FORMATS = ("png", "jpeg", "avif", "pdf")
#: Order of the ``redact`` parameter (fixed by the signing contract); snake_case aliases accepted.
_RENDER_REDACT_KEYS = (
    ("emails", "emails"),
    ("phones", "phones"),
    ("creditCards", "credit_cards"),
    ("ssn", "ssn"),
    ("tokens", "tokens"),
)
_DEFAULT_RENDER_EXPIRY = 30 * 86_400
_MAX_RENDER_EXPIRY = 400 * 86_400
_MAX_RENDER_URL_LENGTH = 2000


def _check_int(name: str, value: Any, low: int, high: int) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or not low <= value <= high:
        raise ValueError(f"{name} must be an integer from {low} to {high}")
    return value


def _check_str(name: str, value: Any) -> str:
    if not isinstance(value, str) or not value:
        raise ValueError(f"{name} must be a non-empty string")
    return value


def _check_no_separator(name: str, value: str) -> None:
    """The API joins the signed fields with ``|``, so it refuses a URL with one inside a field."""
    if "|" in value:
        raise ValueError(f'{name} must not contain "|" (percent-encode it as %7C)')


def create_signed_render_url(
    url: str,
    *,
    project_id: str,
    key_id: str,
    signing_secret: str,
    base_url: str = _DEFAULT_BASE_URL,
    format: str = "png",
    device_profile: str = "desktop",
    full_page: bool = False,
    color_scheme: str = "light",
    cache_ttl: int = 86_400,
    resize_width: int | None = None,
    redaction: Mapping[str, Any] | None = None,
    expires_in_seconds: int | None = None,
    expires_at: datetime | int | None = None,
    now: float | None = None,
) -> dict[str, Any]:
    """Build a signed render URL (v2) locally with the project's render signing key.

    No network request is made. Returns ``{"signedUrl", "relativePath", "expiresAt", "exp",
    "htmlEmbed"}`` (``exp`` is unix seconds, ``expiresAt`` ISO 8601).

    The URL expires after ``expires_in_seconds`` (default 30 days) or at ``expires_at`` (an aware
    ``datetime``, a naive one is read as UTC, or unix seconds); at most 400 days ahead.
    ``redaction`` takes ``emails``, ``phones``, ``credit_cards``/``creditCards``, ``ssn`` and
    ``tokens``. ``now`` overrides the current time (unix seconds) for tests.

    The signing secret must stay on your server: anyone who has it can create render URLs that
    spend your project's credits. Rotating the key invalidates every URL signed with the old one.
    """
    _check_str("project_id", project_id)
    _check_no_separator("project_id", project_id)
    _check_str("key_id", key_id)
    _check_str("signing_secret", signing_secret)
    if key_id.startswith("prs_"):
        raise ValueError("key_id looks like a signing secret (prs_...); pass the key id (rsk_...)")
    base = _validate_base_url(base_url)

    _check_str("url", url)
    _check_no_separator("url", url)
    # Counted in UTF-16 units, like the API does.
    if len(url.encode("utf-16-le", "surrogatepass")) // 2 > _MAX_RENDER_URL_LENGTH:
        raise ValueError(f"url must be at most {_MAX_RENDER_URL_LENGTH} characters")
    parsed = urllib.parse.urlsplit(url)
    if parsed.scheme.lower() not in ("http", "https") or not parsed.netloc:
        raise ValueError("url must be an absolute http:// or https:// URL")
    if format not in _RENDER_FORMATS:
        raise ValueError("format must be png, jpeg, avif or pdf")
    _check_str("device_profile", device_profile)
    _check_no_separator("device_profile", device_profile)
    if color_scheme not in ("light", "dark"):
        raise ValueError("color_scheme must be light or dark")
    _check_int("cache_ttl", cache_ttl, 0, 2_592_000)
    if resize_width is not None:
        _check_int("resize_width", resize_width, 16, 3840)

    now_seconds = int(time.time() if now is None else now)
    if expires_at is not None:
        if isinstance(expires_at, datetime):
            when = expires_at if expires_at.tzinfo else expires_at.replace(tzinfo=timezone.utc)
            exp = int(when.timestamp())
        elif isinstance(expires_at, int) and not isinstance(expires_at, bool):
            exp = expires_at
        else:
            raise ValueError("expires_at must be a datetime or integer unix seconds")
    else:
        expires_in = _DEFAULT_RENDER_EXPIRY if expires_in_seconds is None else expires_in_seconds
        exp = now_seconds + _check_int("expires_in_seconds", expires_in, 1, _MAX_RENDER_EXPIRY)
    if exp <= now_seconds:
        raise ValueError("The render URL expiry must be in the future")
    if exp > now_seconds + _MAX_RENDER_EXPIRY:
        raise ValueError("The render URL expiry must be at most 400 days ahead")

    redact = ""
    if redaction:
        redact = ",".join(
            camel
            for camel, snake in _RENDER_REDACT_KEYS
            if redaction.get(camel) or redaction.get(snake)
        )

    fields = [
        ("projectId", project_id),
        ("url", url),
        ("format", format),
        ("deviceProfile", device_profile),
        ("fullPage", "1" if full_page else "0"),
        ("colorScheme", color_scheme),
        ("cacheTtl", str(cache_ttl)),
        ("exp", str(exp)),
    ]
    canonical = "|".join(["v2", key_id, *(value for _, value in fields)])
    if resize_width is not None:
        fields.append(("resizeWidth", str(resize_width)))
        canonical += f"|w={resize_width}"
    if redact:
        fields.append(("redact", redact))
        canonical += f"|r={redact}"
    sig = hmac.new(
        signing_secret.encode("utf-8"), canonical.encode("utf-8"), hashlib.sha256
    ).hexdigest()
    query = urllib.parse.urlencode([*fields, ("sv", "2"), ("kid", key_id), ("sig", sig)])
    relative_path = f"/api/v1/render?{query}"
    signed_url = f"{base}{relative_path}"
    embed_src = signed_url.replace("&", "&amp;")
    return {
        "signedUrl": signed_url,
        "relativePath": relative_path,
        "expiresAt": datetime.fromtimestamp(exp, timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z"),
        "exp": exp,
        "htmlEmbed": f'<img src="{embed_src}" alt="Website screenshot" loading="lazy" />',
    }


_REDACTION_KEYS = {
    "credit_cards": "creditCards",
    "custom_regex": "customRegex",
    "mask_selectors": "maskSelectors",
    "fail_on_error": "failOnError",
}


def _redaction_payload(redaction: dict[str, Any] | None) -> dict[str, Any] | None:
    """Accept snake_case or camelCase redaction keys and send camelCase."""
    if redaction is None:
        return None
    return {_REDACTION_KEYS.get(key, key): value for key, value in redaction.items()}


_WATERMARK_KEYS = {"font_size": "fontSize"}


def _watermark_payload(watermark: dict[str, Any] | None) -> dict[str, Any] | None:
    """Accept ``font_size`` or ``fontSize`` and send camelCase."""
    if watermark is None:
        return None
    return {_WATERMARK_KEYS.get(key, key): value for key, value in watermark.items()}


_VALUE_MAPPERS: dict[str, Callable[[Any], Any]] = {
    "redaction": _redaction_payload,
    "watermark": _watermark_payload,
}

#: Sent with a capture or batch that names no preset (the API's own defaults). A capture that
#: names a preset leaves them out, so the preset's values apply.
_CAPTURE_DEFAULTS: dict[str, Any] = {
    "formats": ["png"],
    "deviceProfile": "desktop",
    "fullPage": False,
    "colorScheme": "light",
}


def _camel_case(key: str) -> str:
    """``wait_for_selector`` -> ``waitForSelector``; camelCase keys are returned unchanged."""
    head, *rest = key.split("_")
    return head + "".join(part[:1].upper() + part[1:] for part in rest)


def _options_payload(options: Mapping[str, Any] | None, what: str) -> dict[str, Any]:
    """Capture options as API fields. Keys may be camelCase (as in
    ``translate_instruction()["config"]`` or a preset's ``options``) or this SDK's snake_case
    parameter names; ``redaction`` and ``watermark`` keys are converted too. ``None`` values are
    dropped."""
    if options is None:
        return {}
    if not isinstance(options, Mapping):
        raise TypeError(f"{what} must be a mapping of capture options")
    payload: dict[str, Any] = {}
    for key, value in options.items():
        if not isinstance(key, str):
            raise TypeError(f"{what} keys must be strings")
        if value is None:
            continue
        field = _camel_case(key)
        mapper = _VALUE_MAPPERS.get(field)
        payload[field] = mapper(value) if mapper else value
    return payload


#: Marks an argument that was not passed (where ``None`` is a meaningful value).
_UNSET: Any = object()

#: Capture options shared by single and batch captures that ``capture_batch`` takes as
#: ``**options`` (snake_case name -> API field).
_BATCH_EXTRA_OPTIONS = {
    "selector": "selector",
    "clip": "clip",
    "locale": "locale",
    "timezone": "timezone",
    "geolocation": "geolocation",
    "wait_for_selector": "waitForSelector",
    "wait_ms": "waitMs",
    "timeout_ms": "timeoutMs",
    "extract_selectors": "extractSelectors",
    "extract_mode": "extractMode",
    "redaction": "redaction",
    "pdf_format": "pdfFormat",
    "pdf_landscape": "pdfLandscape",
    "pdf_print_background": "pdfPrintBackground",
    "pdf_margin": "pdfMargin",
    "pdf_header_template": "pdfHeaderTemplate",
    "pdf_footer_template": "pdfFooterTemplate",
    "video_duration_ms": "videoDurationMs",
    "scroll_video": "scrollVideo",
    "fail_on_4xx": "failOn4xx",
    "fail_on_5xx": "failOn5xx",
    "fail_if_selector_missing": "failIfSelectorMissing",
    "fail_if_selector_present": "failIfSelectorPresent",
    "fail_if_content_contains": "failIfContentContains",
    "fail_if_content_missing": "failIfContentMissing",
    "fail_if_request_failed": "failIfRequestFailed",
    "block_urls": "blockUrls",
    "block_resources": "blockResources",
    "wait_until": "waitUntil",
    "wait_for_function": "waitForFunction",
    "wait_for_selector_hidden": "waitForSelectorHidden",
    "best_attempt": "bestAttempt",
    "reduced_motion": "reducedMotion",
    "disable_animations": "disableAnimations",
    "hover": "hover",
    "click": "click",
    "click_accept": "clickAccept",
    "hide_selectors": "hideSelectors",
    "omit_background": "omitBackground",
    "accept_language": "acceptLanguage",
    "http_auth": "httpAuth",
    "proxy": "proxy",
    "stealth": "stealth",
    "proxy_mode": "proxyMode",
    "proxy_country": "proxyCountry",
    "full_page_scroll_delay_ms": "fullPageScrollDelayMs",
    "full_page_scroll_step_px": "fullPageScrollStepPx",
    "full_page_max_height": "fullPageMaxHeight",
    "watermark": "watermark",
}


def _signing_key(value: Mapping[str, Any] | None) -> dict[str, str] | None:
    if value is None:
        return None
    if not isinstance(value, Mapping):
        raise ValueError("render_signing_key must be a mapping with key_id and secret")
    key = {
        "key_id": value.get("key_id") or value.get("keyId"),
        "secret": value.get("secret"),
        "project_id": value.get("project_id") or value.get("projectId"),
    }
    _check_str("render_signing_key key_id", key["key_id"])
    _check_str("render_signing_key secret", key["secret"])
    return key


def _validate_api_key(api_key: Any) -> str:
    """The key without surrounding whitespace. A key that cannot go in a header is refused here,
    with a message that leaves it out: ``http.client`` would quote the whole header, key included,
    in its error."""
    key = api_key.strip() if isinstance(api_key, str) else ""
    if not key:
        raise ValueError("PixelhookClient requires an api_key")
    if not all("!" <= char <= "~" for char in key):
        raise ValueError(
            "PixelhookClient api_key contains a space, line break or other character that API "
            "keys never have"
        )
    return key


class PixelhookClient:
    """Pixelhook API client.

    Spaces and line breaks around ``api_key`` (for example from a secret file) are removed.

    ``timeout`` (seconds, default 60) applies to each attempt. It limits every wait on the
    connection (connecting, and each read of the response), not the attempt as a whole: a response
    that keeps arriving slowly can take longer. ``max_retries`` (default 2, ``0``
    disables) retries failed requests: GET and DELETE on network errors, timeouts and HTTP 408,
    429, 500, 502, 503 and 504. When a repeated DELETE finds nothing to delete, the first attempt
    did it, so the call succeeds. Job submissions (captures, batches, audits, comparisons, flow
    runs) send an ``Idempotency-Key`` header (a new UUID per call, reused on its retries, or your
    own ``idempotency_key``), so they are retried like GET, and on 409
    ``IDEMPOTENCY_KEY_IN_USE``, without creating a second job. Other POST, PATCH and PUT requests
    are retried only on HTTP 429, HTTP 503 with ``Retry-After`` and connection failures before
    the request was sent (refused, DNS), never after a connection reset or a timeout. Delays:
    ``min(0.5 s * 2^n, 8 s)`` plus up to 0.25 s jitter, or ``Retry-After`` (capped at 60 s).

    ``render_signing_key`` (``{"key_id": "rsk_...", "secret": "prs_...", "project_id": ...}``)
    enables :meth:`create_signed_render_url`. Keep it server-side.
    """

    def __init__(
        self,
        api_key: str,
        base_url: str = _DEFAULT_BASE_URL,
        timeout: float = 60,
        max_retries: int = 2,
        render_signing_key: Mapping[str, Any] | None = None,
    ):
        if isinstance(max_retries, bool) or not isinstance(max_retries, int) or max_retries < 0:
            raise ValueError("max_retries must be a non-negative integer")
        self.api_key = api_key
        self.base_url = _validate_base_url(base_url)
        self.timeout = timeout
        self.max_retries = max_retries
        self._render_signing_key = _signing_key(render_signing_key)
        self._opener = urllib.request.build_opener(_CredentialSafeRedirectHandler())
        self._sleep: Callable[[float], None] = time.sleep

    @property
    def api_key(self) -> str:
        return self._api_key

    @api_key.setter
    def api_key(self, value: str) -> None:
        self._api_key = _validate_api_key(value)

    def _headers(self, json_body: bool = True) -> dict[str, str]:
        headers = {
            "Authorization": f"Bearer {self.api_key}",
            "User-Agent": _CLIENT_ID,
            "X-Pixelhook-Client": _CLIENT_ID,
        }
        if json_body:
            headers["Content-Type"] = "application/json"
        return headers

    def _send(
        self, req: urllib.request.Request, deadline: _Deadline | None = None
    ) -> tuple[int, bytes, urllib.error.HTTPError | None, bool]:
        """Send ``req`` with the retry policy. Returns ``(status, body, http_error, repeated)``; an
        HTTP error status is returned (with its body), not raised. ``repeated`` is true when the
        server may have processed an earlier attempt. Raises ``PixelhookError`` code
        ``TIMEOUT`` or :class:`PixelhookConnectionError` once retries are used up, or the error of
        ``deadline`` as soon as the next retry would start after it."""
        has_idempotency_key = req.has_header("Idempotency-key")
        # A POST with an Idempotency-Key is deduplicated by the server: a retry gets the first
        # attempt's response instead of creating a second job, so it is as safe as a GET.
        idempotent = req.get_method().upper() in ("GET", "DELETE", "HEAD") or has_idempotency_key

        def pause(seconds: float) -> None:
            if deadline is not None and time.monotonic() + seconds > deadline.at:
                raise deadline.error
            self._sleep(seconds)

        attempt = 0
        repeated = False
        while True:
            attempts = attempt + 1
            can_retry = attempt < self.max_retries
            timeout = self.timeout
            if deadline is not None:
                # A little more than is left, so that the deadline has passed when it fires.
                remaining = max(0.0, deadline.at - time.monotonic()) + 0.001
                timeout = min(timeout, remaining) if timeout is not None else remaining
            try:
                resp_cm = self._opener.open(req, timeout=timeout)
            except urllib.error.HTTPError as e:
                try:
                    raw = e.read()
                except _TRANSPORT_ERRORS:
                    raw = b""
                headers = getattr(e, "headers", None)
                retry_after = _parse_retry_after(headers.get("Retry-After") if headers else None)
                if idempotent:
                    retryable = e.code in _RETRY_STATUSES_IDEMPOTENT or (
                        # IDEMPOTENCY_KEY_IN_USE: the first attempt is still running.
                        has_idempotency_key and e.code == 409 and retry_after is not None
                    )
                else:
                    retryable = e.code == 429 or (e.code == 503 and retry_after is not None)
                if can_retry and retryable:
                    # A 429 was refused before it did anything.
                    repeated = repeated or e.code != 429
                    pause(retry_after if retry_after is not None else _backoff(attempt))
                    attempt += 1
                    continue
                return e.code, raw, e, repeated
            except _TRANSPORT_ERRORS as e:
                if deadline is not None and time.monotonic() >= deadline.at:
                    raise deadline.error from e
                timed_out = _is_timeout(e)
                # A POST is retried only when it certainly never left this machine.
                unsent = not timed_out and _is_pre_send_failure(e)
                if can_retry and (idempotent or unsent):
                    repeated = repeated or not unsent
                    pause(_backoff(attempt))
                    attempt += 1
                    continue
                raise self._transport_error(e, "request", attempts) from e
            try:
                with resp_cm as resp:
                    status = getattr(resp, "status", 200)
                    raw_body = resp.read()
            except _TRANSPORT_ERRORS as e:
                if deadline is not None and time.monotonic() >= deadline.at:
                    raise deadline.error from e
                if can_retry and idempotent:
                    repeated = True
                    pause(_backoff(attempt))
                    attempt += 1
                    continue
                raise self._transport_error(e, "response", attempts) from e
            return status, raw_body, None, repeated

    def _request(
        self,
        path: str,
        method: str = "GET",
        body: dict[str, Any] | None = None,
        idempotency_key: str | None = None,
        deadline: _Deadline | None = None,
        gone: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        """``gone`` is the result when an earlier attempt of this call already deleted the item."""
        data = json.dumps(body).encode("utf-8") if body is not None else None
        headers = self._headers(json_body=True)
        if idempotency_key:
            headers["Idempotency-Key"] = idempotency_key
        req = urllib.request.Request(
            f"{self.base_url}{path}",
            data=data,
            method=method,
            headers=headers,
        )
        status, raw_body, http_error, repeated = self._send(req, deadline)
        if http_error is not None:
            e = http_error
            raw = raw_body.decode("utf-8", errors="replace")
            try:
                err_json = json.loads(raw)
            except json.JSONDecodeError:
                raise PixelhookError(raw or f"Pixelhook API error ({e.code})", e.code) from e
            err_obj = err_json.get("error") if isinstance(err_json, dict) else None
            if not isinstance(err_obj, dict):
                err_obj = {}
            # Only the API's own 404: a proxy also answers 404 while the API restarts.
            if (
                gone is not None
                and repeated
                and e.code == 404
                and str(err_obj.get("code")).endswith("NOT_FOUND")
            ):
                return gone
            raise PixelhookError(
                err_obj.get("message", raw), e.code, err_obj.get("code"), err_json
            ) from e
        if not raw_body:
            return {}
        try:
            return json.loads(raw_body.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as e:
            raise PixelhookError(
                f"Pixelhook API returned a non-JSON response ({status})", status, "INVALID_RESPONSE"
            ) from e

    def _submit_job(
        self, path: str, body: dict[str, Any] | None, idempotency_key: str | None
    ) -> dict[str, Any]:
        """POST a job submission with an ``Idempotency-Key``: the caller's, or a new UUID that is
        reused on this call's retries. The API replays the first response for 24 hours."""
        return self._request(path, "POST", body, idempotency_key or str(uuid.uuid4()))

    def _transport_error(self, exc: BaseException, phase: str, attempts: int) -> PixelhookError:
        if _is_timeout(exc):
            return PixelhookError(
                f"Pixelhook request timed out after {self.timeout}s", 0, "TIMEOUT"
            )
        reason = getattr(exc, "reason", exc)
        if phase == "request":
            message = f"Could not connect to Pixelhook: {reason}"
        else:
            message = f"The connection to Pixelhook broke while reading the response: {reason}"
        return PixelhookConnectionError(message, phase=phase, attempts=attempts, cause=exc)

    # --- Captures & Artifacts ---

    def _wait_for(
        self, path: str, key: str, wait_timeout: float, poll_interval: float
    ) -> dict[str, Any]:
        """Poll ``path`` until ``body[key]["status"]`` is final. Raises ``PixelhookError`` code
        ``JOB_TIMEOUT`` (status 0) after ``wait_timeout`` seconds, retries of a poll included; the
        job keeps running. With ``wait_timeout=0`` it polls once."""
        deadline = _Deadline(
            time.monotonic() + wait_timeout,
            PixelhookError(f"Job still running after {wait_timeout}s: {path}", 0, "JOB_TIMEOUT"),
        )
        delay = max(0.05, poll_interval)
        while True:
            body = self._request(path, "GET", deadline=deadline if wait_timeout > 0 else None)
            status = (body.get(key) or {}).get("status")
            if status in _TERMINAL_STATUSES:
                return body
            if time.monotonic() + delay > deadline.at:
                raise deadline.error
            time.sleep(delay)
            delay = min(delay * 1.5, 5.0)

    @staticmethod
    def _job_error(
        record: dict[str, Any], default_code: str, default_message: str
    ) -> PixelhookError:
        error = record.get("error") or {}
        code = record.get("errorCode") or error.get("code") or default_code
        message = record.get("errorMessage") or error.get("message") or default_message
        return PixelhookError(message, 422, code, record)

    def capture(
        self,
        *args: Any,
        wait_timeout: float = _DEFAULT_WAIT_TIMEOUT,
        poll_interval: float = 1.0,
        **kwargs: Any,
    ) -> dict[str, Any]:
        """Submit a capture and wait until it finishes; returns the stored capture record.

        Takes the same arguments as :meth:`submit_capture`. Text outputs are in
        ``extractedJson``; download files with :meth:`download_artifact`. A capture that ran but
        failed raises ``PixelhookError`` (status 422, ``code`` = the capture's ``errorCode``,
        ``body`` = the record). Zero-retention captures are not stored: use
        :meth:`submit_capture` with ``webhook_url`` or ``byos_upload_url`` for them.
        """
        accepted = self.submit_capture(*args, **kwargs)
        return self.wait_for_capture(
            accepted["id"], wait_timeout=wait_timeout, poll_interval=poll_interval
        )

    def wait_for_capture(
        self,
        capture_id: str,
        wait_timeout: float = _DEFAULT_WAIT_TIMEOUT,
        poll_interval: float = 1.0,
    ) -> dict[str, Any]:
        """Poll a capture until it finishes; same result and errors as :meth:`capture`."""
        body = self._wait_for(
            f"/api/v1/captures/{_quote(capture_id)}", "capture", wait_timeout, poll_interval
        )
        record = body["capture"]
        if record.get("status") != "completed":
            raise self._job_error(record, "CAPTURE_FAILED", f"Capture {record.get('status')}")
        return record

    def submit_capture(
        self,
        url: str | None = None,
        *,
        html: str | None = None,
        formats: list[str] | None = None,
        device_profile: str | None = None,
        viewport_width: int | None = None,
        viewport_height: int | None = None,
        device_scale_factor: float | None = None,
        full_page: bool | None = None,
        selector: str | None = None,
        clip: dict[str, float] | None = None,
        resize_width: int | None = None,
        quality: int | None = None,
        color_scheme: str | None = None,
        locale: str | None = None,
        timezone: str | None = None,
        geolocation: dict[str, float] | None = None,
        user_agent: str | None = None,
        headers: dict[str, str] | None = None,
        cookies: list[dict[str, Any]] | None = None,
        block_ads_and_banners: bool | None = None,
        custom_css: str | None = None,
        custom_js: str | None = None,
        wait_for_selector: str | None = None,
        wait_ms: int | None = None,
        timeout_ms: int | None = None,
        pdf_format: str | None = None,
        pdf_landscape: bool | None = None,
        pdf_print_background: bool | None = None,
        pdf_margin: dict[str, str] | None = None,
        pdf_header_template: str | None = None,
        pdf_footer_template: str | None = None,
        video_duration_ms: int | None = None,
        scroll_video: bool | None = None,
        cache_ttl: int | None = None,
        zero_retention: bool | None = None,
        redaction: dict[str, Any] | None = None,
        byos_upload_url: str | None = None,
        webhook_url: str | None = None,
        webhook_secret: str | None = None,
        extract_selectors: dict[str, str] | None = None,
        project_id: str | None = None,
        extract_mode: str | None = None,
        fail_on_4xx: bool | None = None,
        fail_on_5xx: bool | None = None,
        fail_if_selector_missing: str | None = None,
        fail_if_selector_present: str | None = None,
        fail_if_content_contains: list[str] | None = None,
        fail_if_content_missing: list[str] | None = None,
        fail_if_request_failed: list[str] | None = None,
        block_urls: list[str] | None = None,
        block_resources: list[str] | None = None,
        wait_until: str | None = None,
        wait_for_function: str | None = None,
        wait_for_selector_hidden: str | None = None,
        best_attempt: bool | None = None,
        reduced_motion: bool | None = None,
        disable_animations: bool | None = None,
        hover: str | None = None,
        click: list[str] | None = None,
        click_accept: bool | None = None,
        hide_selectors: list[str] | None = None,
        omit_background: bool | None = None,
        accept_language: str | None = None,
        http_auth: dict[str, str] | None = None,
        proxy: dict[str, str] | None = None,
        stealth: str | None = None,
        proxy_mode: str | None = None,
        proxy_country: str | None = None,
        full_page_scroll_delay_ms: int | None = None,
        full_page_scroll_step_px: int | None = None,
        full_page_max_height: int | None = None,
        watermark: dict[str, Any] | None = None,
        idempotency_key: str | None = None,
        preset: str | None = None,
        config: Mapping[str, Any] | None = None,
    ) -> dict[str, Any]:
        """Submit a capture job; returns the 202 body (``id``, ``status``, ``statusUrl``,
        ``estimatedCredits``). Poll with :meth:`get_capture`, or receive the full result at
        ``webhook_url``. Zero-retention captures need ``webhook_url`` or ``byos_upload_url``.

        ``formats``: see :data:`CAPTURE_FORMATS`. ``wait_ms`` accepts up to 30000.
        ``"accessibility"`` (+1 credit) puts ``counts``, ``violations`` and ``needsReview`` in the
        record's ``extractedJson["accessibility"]``.

        Failure conditions (the capture fails with 0 credits, see :data:`CAPTURE_ERROR_CODES`):
        ``fail_on_4xx`` / ``fail_on_5xx`` (main document status), ``fail_if_selector_missing``,
        ``fail_if_selector_present``, ``fail_if_content_contains`` / ``fail_if_content_missing``
        (visible text, case-insensitive, max 20) and ``fail_if_request_failed`` (URL globs).

        Request blocking (never the page itself): ``block_urls`` (globs, ``*`` matches any run of
        characters, case-insensitive, max 50) and ``block_resources``
        (:data:`BLOCKABLE_RESOURCE_TYPES`).

        Waiting: ``wait_until`` (``"domcontentloaded"``, ``"load"`` or ``"networkidle"``, the
        default), ``wait_for_function`` (JavaScript function body polled until truthy),
        ``wait_for_selector_hidden`` and ``best_attempt`` (a wait or click that times out is
        reported in ``diagnostics.warnings`` instead of failing the capture).

        Page state: ``reduced_motion``, ``disable_animations``, ``hover``, ``click`` (selectors,
        in order, max 10), ``click_accept`` (click cookie-consent "accept" buttons),
        ``hide_selectors``, ``omit_background`` (transparent PNG/WebP/AVIF/TIFF/GIF),
        ``accept_language``, ``http_auth`` (``{"username", "password"}``) and ``proxy``
        (``{"server", "username", "password"}``; must resolve to a public IP). Credentials in
        ``headers``, ``http_auth`` and ``proxy`` are never stored or echoed.

        Bot-protected sites: ``stealth`` (paid plans; ``PLAN_UPGRADE_REQUIRED`` on Free).
        ``"auto"`` acts like a person while a challenge page runs (up to 15 s), then retries once
        in a fresh browser context; ``"always"`` also pauses and moves the mouse on every page.
        +1 credit when stealth was used (``"auto"``: only when a challenge was met); a capture that
        stays blocked is free. It never solves CAPTCHAs. ``diagnostics["stealth"]`` reports
        ``used``, ``challengeSeen``, ``challengeCleared`` and ``attempts``.
        Stealth needs ``url``: a raw ``html`` capture that sets it is refused with
        ``VALIDATION_ERROR``.

        Managed proxy: ``proxy_mode="always"`` loads the page through Pixelhook's managed
        residential proxy (Pro plan and up), exiting in ``proxy_country``
        (:data:`MANAGED_PROXY_COUNTRIES`, default ``"us"``). The capture gets that country's
        locale, time zone and geolocation unless you set them. It adds 5 credits for the first
        5 MB through the proxy, then 2 per further started MB (at most 75 more), billed by
        ``diagnostics["network"]["proxyBytes"]``. A proxy outage fails as the free
        ``PROXY_UNAVAILABLE``; unpaid proxy traffic is limited per organization
        (``429 PROXY_RATE_LIMITED``). It cannot be combined with ``proxy``. With your own
        ``proxy``, set ``locale`` and ``timezone`` to match where it exits.

        The finished record's ``diagnostics`` holds ``summary`` (one line, for example
        ``"stealth (auto): used, challenge cleared after retry; proxy (us): 1.2 MB"``),
        ``stealth``, ``network`` (managed proxy only), ``warnings`` and ``challengeDetected``.

        Full page: ``full_page_scroll_delay_ms`` (0-3000), ``full_page_scroll_step_px``
        (100-5000) and ``full_page_max_height`` (320-20000).

        Output: ``watermark`` (``{"text", "position", "opacity", "font_size"/"fontSize",
        "color"}``; positions ``center``, ``top-left``, ``top-right``, ``bottom-left``,
        ``bottom-right``, ``tiled``) and ``extract_mode`` (``"text"`` or ``"detailed"``: each
        ``json`` value becomes a list of ``{"text", "html", "attributes", "bbox"}``).

        ``byos_upload_url`` is optional when the project has a storage destination (Project
        Settings): Pixelhook then signs a fresh URL for each capture and reports the object in the
        record's ``byosDelivery["location"]``.

        ``redaction`` accepts ``emails``, ``phones``, ``credit_cards``/``creditCards``, ``ssn``,
        ``tokens``, ``custom_regex``/``customRegex``, ``mask_selectors``/``maskSelectors`` and
        ``fail_on_error``/``failOnError``. When ``custom_regex`` cannot be applied (invalid pattern,
        time limit, too much text), the capture completes with a warning in its ``diagnostics``, and
        the pattern did not redact the text. With ``fail_on_error`` it fails with
        ``REDACTION_FAILED`` instead and is not charged.

        ``idempotency_key`` is sent as the ``Idempotency-Key`` header (1-255 printable ASCII
        characters). Without it the SDK uses a new UUID per call, so its retries never create a
        second capture; pass your own to make a submission safe to repeat across processes.

        ``preset`` names a capture preset (id or name, see :meth:`create_preset`): the capture
        starts from the preset's options, and options passed here win. Without a preset,
        ``formats``, ``device_profile``, ``full_page`` and ``color_scheme`` default to
        ``["png"]``, ``"desktop"``, ``False`` and ``"light"``.

        ``config`` is a mapping of capture options with the API's camelCase names (snake_case
        works too), for example ``translate_instruction(...)["config"]``. Keyword arguments
        passed alongside it win.
        """
        payload: dict[str, Any] = {} if preset is not None else dict(_CAPTURE_DEFAULTS)
        payload.update(_options_payload(config, "config"))
        optional_fields = {
            "formats": formats or None,
            "deviceProfile": device_profile,
            "fullPage": full_page,
            "colorScheme": color_scheme,
            "preset": preset,
            "url": url,
            "html": html,
            "viewportWidth": viewport_width,
            "viewportHeight": viewport_height,
            "deviceScaleFactor": device_scale_factor,
            "selector": selector,
            "clip": clip,
            "resizeWidth": resize_width,
            "quality": quality,
            "locale": locale,
            "timezone": timezone,
            "geolocation": geolocation,
            "userAgent": user_agent,
            "headers": headers,
            "cookies": cookies,
            "blockAdsAndBanners": block_ads_and_banners,
            "customCss": custom_css,
            "customJs": custom_js,
            "waitForSelector": wait_for_selector,
            "waitMs": wait_ms,
            "timeoutMs": timeout_ms,
            "pdfFormat": pdf_format,
            "pdfLandscape": pdf_landscape,
            "pdfPrintBackground": pdf_print_background,
            "pdfMargin": pdf_margin,
            "pdfHeaderTemplate": pdf_header_template,
            "pdfFooterTemplate": pdf_footer_template,
            "videoDurationMs": video_duration_ms,
            "scrollVideo": scroll_video,
            "cacheTtl": cache_ttl,
            "zeroRetention": zero_retention,
            "redaction": _redaction_payload(redaction),
            "byosUploadUrl": byos_upload_url,
            "webhookUrl": webhook_url,
            "webhookSecret": webhook_secret,
            "extractSelectors": extract_selectors,
            "projectId": project_id,
            "extractMode": extract_mode,
            "failOn4xx": fail_on_4xx,
            "failOn5xx": fail_on_5xx,
            "failIfSelectorMissing": fail_if_selector_missing,
            "failIfSelectorPresent": fail_if_selector_present,
            "failIfContentContains": fail_if_content_contains,
            "failIfContentMissing": fail_if_content_missing,
            "failIfRequestFailed": fail_if_request_failed,
            "blockUrls": block_urls,
            "blockResources": block_resources,
            "waitUntil": wait_until,
            "waitForFunction": wait_for_function,
            "waitForSelectorHidden": wait_for_selector_hidden,
            "bestAttempt": best_attempt,
            "reducedMotion": reduced_motion,
            "disableAnimations": disable_animations,
            "hover": hover,
            "click": click,
            "clickAccept": click_accept,
            "hideSelectors": hide_selectors,
            "omitBackground": omit_background,
            "acceptLanguage": accept_language,
            "httpAuth": http_auth,
            "proxy": proxy,
            "stealth": stealth,
            "proxyMode": proxy_mode,
            "proxyCountry": proxy_country,
            "fullPageScrollDelayMs": full_page_scroll_delay_ms,
            "fullPageScrollStepPx": full_page_scroll_step_px,
            "fullPageMaxHeight": full_page_max_height,
            "watermark": _watermark_payload(watermark),
        }
        for key, value in optional_fields.items():
            if value is not None:
                payload[key] = value
        return self._submit_job("/api/v1/captures", payload, idempotency_key)

    def capture_batch(
        self,
        urls: list[str],
        *,
        formats: list[str] | None = None,
        device_profile: str | None = None,
        full_page: bool | None = None,
        color_scheme: str | None = None,
        resize_width: int | None = None,
        headers: dict[str, str] | None = None,
        cookies: list[dict[str, Any]] | None = None,
        user_agent: str | None = None,
        custom_css: str | None = None,
        custom_js: str | None = None,
        zero_retention: bool | None = None,
        webhook_url: str | None = None,
        project_id: str | None = None,
        viewport_width: int | None = None,
        viewport_height: int | None = None,
        device_scale_factor: float | None = None,
        quality: int | None = None,
        block_ads_and_banners: bool | None = None,
        webhook_secret: str | None = None,
        byos_upload_urls: list[str] | None = None,
        idempotency_key: str | None = None,
        preset: str | None = None,
        **options: Any,
    ) -> dict[str, Any]:
        """Queue a batch; returns ``{"batchId", "status", "total", "statusUrl"}``.

        Batches accept every capture option of :meth:`submit_capture` as a keyword argument
        (for example ``wait_for_selector``, ``fail_on_4xx``, ``block_resources``,
        ``watermark``, ``extract_mode``); they apply to every URL. ``byos_upload_urls`` gives one
        presigned PUT URL per URL (same order).

        With ``webhook_url`` each page's full result is POSTed as it finishes
        (``capture.completed`` / ``capture.failed`` with ``batchId``, ``batchIndex`` and ``url``),
        then a ``batch.completed`` summary. A zero-retention batch needs ``webhook_url`` or a
        ``byos_upload_urls`` entry for every URL.

        ``preset`` (id or name) applies a capture preset to every URL; options passed here win.
        Without a preset, ``formats``, ``device_profile``, ``full_page`` and ``color_scheme``
        default as in :meth:`submit_capture`.
        """
        unknown = sorted(set(options) - set(_BATCH_EXTRA_OPTIONS))
        if unknown:
            raise TypeError(f"capture_batch() got unexpected keyword argument(s): {unknown}")
        payload: dict[str, Any] = {"urls": urls}
        if preset is None:
            payload.update(_CAPTURE_DEFAULTS)
        optional_fields = {
            "formats": formats or None,
            "deviceProfile": device_profile,
            "fullPage": full_page,
            "colorScheme": color_scheme,
            "preset": preset,
            "viewportWidth": viewport_width,
            "viewportHeight": viewport_height,
            "deviceScaleFactor": device_scale_factor,
            "resizeWidth": resize_width,
            "quality": quality,
            "blockAdsAndBanners": block_ads_and_banners,
            "headers": headers,
            "cookies": cookies,
            "userAgent": user_agent,
            "customCss": custom_css,
            "customJs": custom_js,
            "zeroRetention": zero_retention,
            "webhookUrl": webhook_url,
            "webhookSecret": webhook_secret,
            "byosUploadUrls": byos_upload_urls,
            "projectId": project_id,
        }
        for name, value in options.items():
            mapper = _VALUE_MAPPERS.get(name)
            optional_fields[_BATCH_EXTRA_OPTIONS[name]] = mapper(value) if mapper else value
        for key, value in optional_fields.items():
            if value is not None:
                payload[key] = value
        return self._submit_job("/api/v1/captures/batch", payload, idempotency_key)

    def get_batch(self, batch_id: str) -> dict[str, Any]:
        """``{"batch": ...}``: the batch's ``status`` (``"queued"``, ``"running"``, ``"completed"``,
        or ``"failed"`` when every page failed) and its ``items``."""
        return self._request(f"/api/v1/captures/batch/{_quote(batch_id)}", "GET")

    def list_captures(
        self,
        limit: int = 25,
        project_id: str | None = None,
        cursor: str | None = None,
        status: str | list[str] | None = None,
    ) -> dict[str, Any]:
        """One page of the project's captures, newest first: ``{"captures": [...], "nextCursor"}``.
        ``limit`` is 1-200. Pass ``nextCursor`` back as ``cursor`` for the next page (it is
        ``None`` on the last page), or use :meth:`iter_captures`. ``status`` keeps only captures
        that are ``"completed"``, ``"failed"`` or ``"blocked"`` (one of these or a list); queued
        and running captures are not listed. An empty list raises ``ValueError``: it would list
        every capture."""
        params: dict[str, Any] = {"limit": limit}
        if project_id:
            params["projectId"] = project_id
        if status is not None and not isinstance(status, str):
            status = ",".join(status)
            if not status:
                raise ValueError(
                    "status must not be an empty list: leave it out to list every capture"
                )
        if status:
            params["status"] = status
        if cursor:
            params["cursor"] = cursor
        return self._request(f"/api/v1/captures?{urllib.parse.urlencode(params)}", "GET")

    def iter_captures(
        self,
        limit: int = 100,
        project_id: str | None = None,
        status: str | list[str] | None = None,
    ) -> Iterator[dict[str, Any]]:
        """Every capture of the project, newest first, fetched page by page. ``status`` filters as
        in :meth:`list_captures`.

        The loop can delete the captures it gets: the next page is requested before the last
        capture of a page is handed out, because the cursor is that capture's id and the API
        refuses the id of a deleted capture. If something else deletes that capture first, the
        iteration still raises ``INVALID_CURSOR``."""
        page = self.list_captures(limit, project_id, status=status)
        while True:
            captures = page.get("captures", [])
            cursor = page.get("nextCursor")
            yield from captures[:-1]
            if cursor:
                page = self.list_captures(limit, project_id, cursor, status)
            yield from captures[-1:]
            if not cursor:
                return

    def get_capture(self, capture_id: str) -> dict[str, Any]:
        """``{"capture": ...}``: the job status while queued or running, then the stored record.
        The record's ``diagnostics`` tells what happened (``summary``, ``stealth``, ``network``,
        ``warnings``, ``challengeDetected``); prefer it to ``diagnosticsJson``, whose fields can
        change. Zero-retention dashboard captures also carry ``result`` once."""
        return self._request(f"/api/v1/captures/{_quote(capture_id)}", "GET")

    def download_artifact(self, capture_id: str, kind: str | None = None) -> bytes:
        """Download a stored artifact: the image by default, or ``kind`` (``"pdf"``,
        ``"video"``, ``"html"``, ``"mhtml"``)."""
        qs = f"?{urllib.parse.urlencode({'kind': kind})}" if kind else ""
        return self._download(f"/api/v1/captures/{_quote(capture_id)}/artifact{qs}", "artifact")

    def cancel_capture(self, capture_id: str) -> dict[str, Any]:
        """Cancel a queued or running capture and refund its credits; returns ``{"capture"}`` (its
        job status). It ends with status ``"failed"`` and ``errorCode`` ``CANCELLED``. A capture
        that has finished raises ``PixelhookError`` 409 ``CAPTURE_FINISHED``."""
        return self._request(f"/api/v1/captures/{_quote(capture_id)}/cancel", "POST")

    def delete_capture(self, capture_id: str) -> dict[str, Any]:
        """Delete a capture and its stored artifacts: ``{"ok": True, "deletedCaptureId"}``."""
        return self._request(
            f"/api/v1/captures/{_quote(capture_id)}",
            "DELETE",
            gone={"ok": True, "deletedCaptureId": capture_id},
        )

    def _download(self, path: str, what: str) -> bytes:
        """GET a binary body. Errors keep the API's error code and message when the body is
        JSON."""
        req = urllib.request.Request(
            f"{self.base_url}{path}", method="GET", headers=self._headers(json_body=False)
        )
        _status, body, http_error, _repeated = self._send(req)
        if http_error is not None:
            message = f"Failed to download {what} ({http_error.code})"
            code = None
            try:
                err = json.loads(body.decode("utf-8")).get("error")
            except (UnicodeDecodeError, json.JSONDecodeError, AttributeError):
                err = None
            if isinstance(err, dict):
                message = err.get("message") or message
                code = err.get("code")
            raise PixelhookError(message, http_error.code, code) from http_error
        return body

    # --- Signed Render URLs ---

    def sign_render_url(
        self,
        url: str,
        format: str = "png",
        device_profile: str = "desktop",
        full_page: bool = False,
        color_scheme: str = "light",
        resize_width: int | None = None,
        cache_ttl: int = 3600,
        expires_in_seconds: int | None = None,
        project_id: str | None = None,
        redaction: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        """Ask the API to create an HMAC-signed render URL (v1, one network request). See
        :meth:`create_signed_render_url` to sign locally.

        ``expires_in_seconds`` defaults to the server default (30 days); the documented maximum is
        30 days (2592000). ``redaction`` supports ``emails``, ``phones``, ``credit_cards``,
        ``ssn`` and ``tokens``.
        """
        payload: dict[str, Any] = {
            "url": url,
            "format": format,
            "deviceProfile": device_profile,
            "fullPage": full_page,
            "colorScheme": color_scheme,
            "cacheTtl": cache_ttl,
        }
        if expires_in_seconds is not None:
            payload["expiresInSeconds"] = expires_in_seconds
        if resize_width is not None:
            payload["resizeWidth"] = resize_width
        if redaction is not None:
            payload["redaction"] = _redaction_payload(redaction)
        if project_id:
            payload["projectId"] = project_id
        return self._request("/api/v1/render/sign", "POST", payload)

    def create_signed_render_url(
        self, url: str, project_id: str | None = None, **options: Any
    ) -> dict[str, Any]:
        """Sign a render URL (v2) locally with the client's ``render_signing_key``: no network
        request. Takes the keyword arguments of :func:`create_signed_render_url` (``format``,
        ``device_profile``, ``full_page``, ``color_scheme``, ``cache_ttl``, ``resize_width``,
        ``redaction``, ``expires_in_seconds``, ``expires_at``). ``project_id`` defaults to the
        key's ``project_id``; the URL points at this client's ``base_url``. Server-side only."""
        key = self._render_signing_key
        if key is None:
            raise ValueError("create_signed_render_url needs render_signing_key in PixelhookClient")
        project = project_id or key.get("project_id")
        if not project:
            raise ValueError(
                "create_signed_render_url needs a project_id (argument or render_signing_key)"
            )
        return create_signed_render_url(
            url,
            project_id=project,
            key_id=key["key_id"],
            signing_secret=key["secret"],
            base_url=self.base_url,
            **options,
        )

    # --- Capture Presets ---

    def list_presets(self, project_id: str | None = None) -> dict[str, Any]:
        """``{"presets": [...]}``, oldest first. ``project_id`` defaults to the API key's
        project."""
        qs = f"?{urllib.parse.urlencode({'projectId': project_id})}" if project_id else ""
        return self._request(f"/api/v1/presets{qs}", "GET")

    def create_preset(
        self,
        name: str,
        options: Mapping[str, Any],
        description: str | None = None,
        project_id: str | None = None,
    ) -> dict[str, Any]:
        """Save a named set of capture options (at most 20 per project); returns
        ``{"preset": {...}}``. Use it with ``capture(url=..., preset="<id or name>")``.

        ``options`` takes the API's camelCase names or this SDK's snake_case names. Presets never
        store ``url``, ``html``, delivery options or secrets (``headers``, ``cookies``,
        ``http_auth``, ``proxy``); the API rejects them with 400 ``VALIDATION_ERROR``.
        """
        payload: dict[str, Any] = {"name": name, "options": _options_payload(options, "options")}
        if description is not None:
            payload["description"] = description
        if project_id is not None:
            payload["projectId"] = project_id
        return self._request("/api/v1/presets", "POST", payload)

    def get_preset(self, preset_id: str) -> dict[str, Any]:
        """``{"preset": {...}}``."""
        return self._request(f"/api/v1/presets/{_quote(preset_id)}", "GET")

    def update_preset(
        self,
        preset_id: str,
        *,
        name: str | None = None,
        description: str | None = _UNSET,
        options: Mapping[str, Any] | None = None,
    ) -> dict[str, Any]:
        """Rename a preset, change its description (``None`` clears it) or replace its options;
        returns ``{"preset": {...}}``."""
        patch: dict[str, Any] = {}
        if name is not None:
            patch["name"] = name
        if description is not _UNSET:
            patch["description"] = description
        if options is not None:
            patch["options"] = _options_payload(options, "options")
        return self._request(f"/api/v1/presets/{_quote(preset_id)}", "PATCH", patch)

    def delete_preset(self, preset_id: str) -> dict[str, Any]:
        """``{"ok": True, "deletedPresetId"}``."""
        return self._request(
            f"/api/v1/presets/{_quote(preset_id)}",
            "DELETE",
            gone={"ok": True, "deletedPresetId": preset_id},
        )

    # --- Capture Flows ---

    def list_flows(self, project_id: str | None = None) -> dict[str, Any]:
        qs = f"?{urllib.parse.urlencode({'projectId': project_id})}" if project_id else ""
        return self._request(f"/api/v1/flows{qs}", "GET")

    def create_flow(self, payload: dict[str, Any]) -> dict[str, Any]:
        """Create a Capture Flow. ``payload`` uses the API's field names.

        ``payload["alertRules"]`` (at most 10) are checked on every run, for example
        ``[{"type": "downtime"}, {"type": "visual_change", "thresholdPct": 2},
        {"type": "selector_text", "selector": "#price", "match": "changed"},
        {"type": "score_drop", "category": "performance", "dropPoints": 10}]``.
        ``payload["alertEmails"]`` lists who receives alert emails (verified organization members
        only). ``payload["alertRouteIds"]`` lists the project alert routes (Slack channel, Linear
        team, webhook) that receive the flow's alerts, by route id (see
        :meth:`list_alert_routes`). Routes are opt-in: only listed routes get alerts, and the
        default ``[]`` sends to none. Alerts can go to ``alertEmails``, to routes, or to both.
        Slack and Linear alerts link the run; change alerts (``visual_change``,
        ``content_change``, ``selector_text``) attach before, after and difference screenshots.

        ``payload["captureOptions"]`` sets more capture options for every page, with their
        camelCase API names (``waitForSelector``, ``failOn4xx``, ``hideSelectors``, ``watermark``,
        ``locale``, ``timezone``, ``geolocation``, ``stealth``, ``proxyMode``, ``proxyCountry``,
        ``videoDurationMs``, ``scrollVideo``, ...); ``None`` clears one.
        ``goal`` (at most 500 characters) says in plain language what the whole flow is for:
        self-healing reads it when a step's selector stops matching. The managed proxy
        (``proxyMode: "always"``) needs the Pro plan and is not available for ``audit`` and
        ``comparison`` flows; ``locale``, ``timezone`` and ``geolocation`` replace the proxy
        country's defaults. An interactive flow
        captures its formats from the final page, and its ``video`` records the whole run, billed
        by its recorded length: it refuses ``videoDurationMs`` and ``scrollVideo`` with
        ``400 VALIDATION_ERROR``.

        ``daily`` and ``weekly`` schedules can run at a local time: set
        ``payload["scheduleTimeOfDay"]`` (``"09:30"``, 24-hour) and
        ``payload["scheduleTimezone"]`` (an IANA name such as ``"America/New_York"``) together;
        ``None`` runs every 24 hours / 7 days from the first run.

        Flow runs upload to the project's storage destination (Project Settings), if it has one.
        """
        return self._request("/api/v1/flows", "POST", payload)

    def update_flow(self, flow_id: str, patch: dict[str, Any]) -> dict[str, Any]:
        """Update a Capture Flow. ``patch["alertRules"]`` replaces the flow's alert rules: send a
        rule's existing ``id`` to keep its baseline. ``patch["alertEmails"]`` and
        ``patch["alertRouteIds"]`` replace the flow's alert recipients (``[]`` sends to none).
        ``patch["captureOptions"]`` is merged into the stored options (``None`` clears them all).
        ``patch["enabled"]`` pauses (``False``) or resumes (``True``) the schedule. When moving a
        flow to ``"interactive"``, set ``captureOptions.videoDurationMs`` and ``scrollVideo`` to
        ``None`` in the same patch. See :meth:`create_flow`."""
        return self._request(f"/api/v1/flows/{_quote(flow_id)}", "PATCH", patch)

    def list_alert_routes(self, project_id: str) -> list[dict[str, Any]]:
        """The project's alert routes (Slack channels, Linear teams, webhooks), newest first.

        Each route has ``id`` (put it in a flow's ``alertRouteIds``), ``provider`` (``"slack"``,
        ``"linear"`` or ``"webhook"``), ``name``, ``enabled`` (paused routes receive nothing),
        ``lastTriggeredAt``, ``lastStatus`` (``"ok"``, ``"error"`` or ``None``) and
        ``lastError``. Routes are set up in the dashboard.
        """
        body = self._request(f"/api/projects/{_quote(project_id)}/integrations", "GET")
        return body.get("integrations", [])

    def delete_flow(self, flow_id: str) -> dict[str, Any]:
        return self._request(
            f"/api/v1/flows/{_quote(flow_id)}",
            "DELETE",
            gone={"ok": True, "deletedFlowId": flow_id},
        )

    def pause_flow(self, flow_id: str) -> dict[str, Any]:
        """Pause a Capture Flow without deleting it; returns ``{"flow"}``. A paused flow
        (``enabled`` False) does not run on its schedule, and starting a run raises
        ``PixelhookError`` with code ``FLOW_PAUSED`` (409) until it is resumed. A run already in
        progress finishes. The flow's ``pausedBy`` is ``"user"``, or ``"failures"`` when Pixelhook
        paused it after 5 failed runs in a row (``pausedReason`` says why)."""
        return self._request(f"/api/v1/flows/{_quote(flow_id)}/pause", "POST")

    def resume_flow(self, flow_id: str) -> dict[str, Any]:
        """Resume a paused Capture Flow; returns ``{"flow"}``. The schedule is checked against the
        plan again and the next run is set from now. Resuming does not reset
        ``consecutiveFailures``: a flow paused for failures that fails again is paused again, until
        an edit of what it captures resets the count."""
        return self._request(f"/api/v1/flows/{_quote(flow_id)}/resume", "POST")

    def start_flow_run(self, flow_id: str, idempotency_key: str | None = None) -> dict[str, Any]:
        """Start a flow run; returns the 202 body (``id`` is the run id)."""
        return self._submit_job(f"/api/v1/flows/{_quote(flow_id)}/run", None, idempotency_key)

    def get_flow_run(self, flow_id: str, run_id: str) -> dict[str, Any]:
        """``{"run", "captures"}`` for one run; captures are listed once it has finished."""
        return self._request(f"/api/v1/flows/{_quote(flow_id)}/runs/{_quote(run_id)}", "GET")

    def cancel_flow_run(self, flow_id: str, run_id: str) -> dict[str, Any]:
        """Ask a queued or running flow run to stop, which takes a moment: poll
        :meth:`get_flow_run`. Returns ``{"id", "statusUrl"}``. The run ends with status
        ``"failed"`` and sends no alerts. Pages captured before it stopped are kept and charged. A
        run that has finished raises ``PixelhookError`` 409 ``RUN_FINISHED``."""
        return self._request(
            f"/api/v1/flows/{_quote(flow_id)}/runs/{_quote(run_id)}/cancel", "POST"
        )

    def run_flow(
        self,
        flow_id: str,
        wait_timeout: float = _DEFAULT_WAIT_TIMEOUT,
        poll_interval: float = 1.0,
        idempotency_key: str | None = None,
    ) -> dict[str, Any]:
        """Run a flow and wait until the run finishes. Returns ``{"run", "captures"}``; a failed
        run is returned normally, so check ``run["status"]``."""
        accepted = self.start_flow_run(flow_id, idempotency_key)
        return self._wait_for(
            f"/api/v1/flows/{_quote(flow_id)}/runs/{_quote(accepted['id'])}",
            "run",
            wait_timeout,
            poll_interval,
        )

    def get_flow_runs(self, flow_id: str) -> dict[str, Any]:
        return self._request(f"/api/v1/flows/{_quote(flow_id)}/runs", "GET")

    def get_run_diff(self, flow_id: str, run_id: str) -> bytes:
        """The visual diff image (PNG bytes) of a flow run against the previous run. A run records
        one when the flow has an enabled change rule (``visual_change``, ``content_change`` or
        ``selector_text``) and captured an image format. Raises ``PixelhookError`` status 404,
        code ``NO_DIFF``, when the run recorded no diff (the first run only starts the baseline,
        or no pixel changed)."""
        return self._download(
            f"/api/v1/flows/{_quote(flow_id)}/runs/{_quote(run_id)}/diff", "run diff"
        )

    def get_flow_alerts(self, flow_id: str, limit: int | None = None) -> dict[str, Any]:
        """Alerts raised by the flow's rules, newest first: ``{"alerts": [...]}`` (``limit``
        1-200, default 50)."""
        qs = f"?{urllib.parse.urlencode({'limit': limit})}" if limit is not None else ""
        return self._request(f"/api/v1/flows/{_quote(flow_id)}/alerts{qs}", "GET")

    def list_runs(
        self,
        project_id: str,
        status: str | None = None,
        flow_id: str | None = None,
        search: str | None = None,
        limit: int | None = None,
        offset: int | None = None,
    ) -> dict[str, Any]:
        """List flow runs and standalone captures of a project, newest first.

        Returns ``{"runs", "summary", "total", "limit", "offset"}``. Filters are applied by the
        server; page with ``limit`` (default 50, max 200) and ``offset`` until
        ``offset >= total``.
        """
        if not project_id:
            raise ValueError("list_runs requires a project_id")
        params: dict[str, Any] = {"projectId": project_id}
        optional = {
            "status": status,
            "flowId": flow_id,
            "search": search,
            "limit": limit,
            "offset": offset,
        }
        for key, value in optional.items():
            if value is not None and value != "":
                params[key] = value
        return self._request(f"/api/v1/runs?{urllib.parse.urlencode(params)}", "GET")

    # --- Audits & Comparisons ---

    @staticmethod
    def _delivery(
        project_id: str | None, webhook_url: str | None, webhook_secret: str | None
    ) -> dict[str, Any]:
        fields = {
            "projectId": project_id,
            "webhookUrl": webhook_url,
            "webhookSecret": webhook_secret,
        }
        return {k: v for k, v in fields.items() if v is not None}

    def submit_audit(
        self,
        url: str,
        *,
        project_id: str | None = None,
        webhook_url: str | None = None,
        webhook_secret: str | None = None,
        idempotency_key: str | None = None,
    ) -> dict[str, Any]:
        """Submit a website audit job; returns the 202 body."""
        payload = {"url": url, **self._delivery(project_id, webhook_url, webhook_secret)}
        return self._submit_job("/api/v1/audits", payload, idempotency_key)

    def get_audit(self, audit_id: str) -> dict[str, Any]:
        """``{"audit": ...}``: the job status while queued or running, then the stored report.
        A zero-retention audit (``zeroRetention: True``) has no stored report: only the job
        status."""
        return self._request(f"/api/v1/audits/{_quote(audit_id)}", "GET")

    def list_audits(self, project_id: str | None = None) -> dict[str, Any]:
        """Stored audits of a project, newest first (at most 100): ``{"audits": [...]}``.
        ``project_id`` defaults to the API key's project."""
        qs = f"?{urllib.parse.urlencode({'projectId': project_id})}" if project_id else ""
        return self._request(f"/api/v1/audits{qs}", "GET")

    def delete_audit(self, audit_id: str) -> dict[str, Any]:
        """``{"ok": True, "deletedAuditId"}``."""
        return self._request(
            f"/api/v1/audits/{_quote(audit_id)}",
            "DELETE",
            gone={"ok": True, "deletedAuditId": audit_id},
        )

    def audit(
        self,
        url: str,
        *,
        project_id: str | None = None,
        webhook_url: str | None = None,
        webhook_secret: str | None = None,
        wait_timeout: float = _DEFAULT_WAIT_TIMEOUT,
        poll_interval: float = 1.0,
        idempotency_key: str | None = None,
    ) -> dict[str, Any]:
        """Run a website audit and wait for the report. A failed audit raises
        ``PixelhookError``.

        When the organization, project or API key requires zero retention, ``webhook_url`` is
        required and receives the report. The result here then has ``zeroRetention: True`` and no
        ``scores`` or ``findings``."""
        accepted = self.submit_audit(
            url,
            project_id=project_id,
            webhook_url=webhook_url,
            webhook_secret=webhook_secret,
            idempotency_key=idempotency_key,
        )
        body = self._wait_for(
            f"/api/v1/audits/{_quote(accepted['id'])}", "audit", wait_timeout, poll_interval
        )
        report = body["audit"]
        if report.get("status") != "completed":
            raise self._job_error(report, "AUDIT_FAILED", "Audit failed")
        return report

    def submit_comparison(
        self,
        url: str,
        *,
        profiles: list[str] | None = None,
        project_id: str | None = None,
        webhook_url: str | None = None,
        webhook_secret: str | None = None,
        idempotency_key: str | None = None,
    ) -> dict[str, Any]:
        """Submit a viewport comparison job; returns the 202 body."""
        payload = {
            "url": url,
            "profiles": profiles or ["desktop", "iphone_15_pro"],
            **self._delivery(project_id, webhook_url, webhook_secret),
        }
        return self._submit_job("/api/v1/comparisons", payload, idempotency_key)

    def get_comparison(self, comparison_id: str) -> dict[str, Any]:
        """``{"comparison": ...}``: the job status while queued or running, then the results."""
        return self._request(f"/api/v1/comparisons/{_quote(comparison_id)}", "GET")

    def compare(
        self,
        url: str,
        *,
        profiles: list[str] | None = None,
        project_id: str | None = None,
        webhook_url: str | None = None,
        webhook_secret: str | None = None,
        wait_timeout: float = _DEFAULT_WAIT_TIMEOUT,
        poll_interval: float = 1.0,
        idempotency_key: str | None = None,
    ) -> dict[str, Any]:
        """Compare a URL across 2-4 device profiles and wait for the results. Zero-retention
        comparisons store nothing: use :meth:`submit_comparison` with ``webhook_url``."""
        accepted = self.submit_comparison(
            url,
            profiles=profiles,
            project_id=project_id,
            webhook_url=webhook_url,
            webhook_secret=webhook_secret,
            idempotency_key=idempotency_key,
        )
        body = self._wait_for(
            f"/api/v1/comparisons/{_quote(accepted['id'])}",
            "comparison",
            wait_timeout,
            poll_interval,
        )
        if body.get("result"):
            return body["result"]
        comparison = body["comparison"]
        if comparison.get("status") != "completed" or "results" not in comparison:
            raise self._job_error(
                comparison,
                "COMPARISON_FAILED",
                "Comparison did not return results (zero-retention results go to webhook_url)",
            )
        return comparison

    def list_comparisons(self, project_id: str | None = None) -> dict[str, Any]:
        """Stored comparisons of a project, newest first (at most 100):
        ``{"comparisons": [...]}``. ``project_id`` defaults to the API key's project."""
        qs = f"?{urllib.parse.urlencode({'projectId': project_id})}" if project_id else ""
        return self._request(f"/api/v1/comparisons{qs}", "GET")

    def delete_comparison(self, comparison_id: str) -> dict[str, Any]:
        """``{"ok": True, "deletedComparisonId"}``."""
        return self._request(
            f"/api/v1/comparisons/{_quote(comparison_id)}",
            "DELETE",
            gone={"ok": True, "deletedComparisonId": comparison_id},
        )

    # --- Visual Reviews ---

    def list_visual_review_builds(self, project_id: str) -> dict[str, Any]:
        """The newest Visual Reviews build of each branch, newest first: ``{"builds": [...]}``.
        Builds are uploaded from GitHub Actions, and only a signed-in person can approve changes:
        an API key can read and cancel."""
        qs = urllib.parse.urlencode({"projectId": project_id})
        return self._request(f"/api/v1/visual-reviews/builds?{qs}", "GET")

    def get_visual_review_build(self, build_id: str) -> dict[str, Any]:
        """``{"build", "snapshots"}``: a build and its screenshots, with the decisions and notes of
        reviewers. Story names and notes are untrusted text."""
        return self._request(f"/api/v1/visual-reviews/builds/{_quote(build_id)}", "GET")

    def cancel_visual_review_build(self, build_id: str) -> dict[str, Any]:
        """Cancel a build that has not finished; returns ``{"build", "snapshots"}``. A finished
        one raises ``PixelhookError`` 409."""
        return self._request(f"/api/v1/visual-reviews/builds/{_quote(build_id)}/cancel", "POST")

    def download_visual_review_image(self, snapshot_id: str, kind: str = "image") -> bytes:
        """The PNG of a screenshot, or with ``kind="diff"`` the image of what changed."""
        return self._download(
            f"/api/v1/visual-reviews/snapshots/{_quote(snapshot_id)}/{_quote(kind)}", "image"
        )

    # --- Webhook signing ---

    def get_webhook_signing_secret(self, project_id: str) -> dict[str, Any]:
        """The project's webhook signing secret (``signingSecret``), used for webhooks sent
        without their own ``webhook_secret``. Needs a project admin's dashboard session token
        (``sess_...``) as ``api_key``: API keys get 403 ``FORBIDDEN_ADMIN_ACTION``."""
        return self._request(f"/api/v1/projects/{_quote(project_id)}/webhook-signing-secret", "GET")

    def rotate_webhook_signing_secret(self, project_id: str) -> dict[str, Any]:
        """Rotate the project's webhook signing secret. The old secret stops working at once.
        Needs a project admin's session token, like :meth:`get_webhook_signing_secret`."""
        return self._request(
            f"/api/v1/projects/{_quote(project_id)}/webhook-signing-secret/rotate", "POST"
        )

    def translate_instruction(self, instruction: str) -> dict[str, Any]:
        """Turn a plain-English instruction into a capture config.

        Returns ``config`` (camelCase capture parameters; add a ``url`` if ``warnings`` says none
        was found), ``summary``, ``warnings``, ``method`` (``"llm"`` when a language model read the
        instruction, ``"heuristic"`` for the keyword rules only), ``model`` (with ``"llm"``),
        ``fallbackReason`` (why the keyword rules were used for this caller: ``"free_plan"``,
        ``"email_not_verified"``, ``"rate_limited"`` or ``"project_required"``) and
        ``estimatedCredits``.
        """
        return self._request("/api/v1/captures/translate", "POST", {"instruction": instruction})

    def capabilities(self) -> dict[str, Any]:
        """Live capability metadata (no API key needed), including ``stealth`` (modes, credits,
        plans) and ``managedProxy`` (``available`` and ``countries``)."""
        return self._request("/api/v1/capabilities", "GET")
