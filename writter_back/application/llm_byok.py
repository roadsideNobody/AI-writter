"""Tenant BYOK API encryption, SSRF validation, adapter building, and connectivity probing."""

from __future__ import annotations

import base64
import hashlib
import hmac
import ipaddress
import secrets
import socket
import time
from typing import Any
from urllib.parse import urlparse

from config import settings
from infrastructure.llm import AnthropicAdapter, DeepSeekAdapter, OpenAIAdapter

_TOKEN_PREFIX = "enc:v1:"
_BLOCKED_HOSTS = frozenset({"localhost", "127.0.0.1", "0.0.0.0", "::1", "metadata.google.internal"})
DEFAULT_PRICING: dict[str, Any] = {
    "currency": "CNY",
    "input_per_1m": 2.0,
    "output_per_1m": 3.0,
    "cached_input_per_1m": 0.5,
}


def _master_secret() -> bytes:
    raw = (settings.BYOK_ENCRYPTION_KEY or settings.JWT_SECRET or "").strip()
    if len(raw) < 16:
        raise RuntimeError("BYOK encryption secret is not configured")
    return raw.encode("utf-8")


def _derive_keys(secret: bytes, nonce: bytes) -> tuple[bytes, bytes]:
    enc_key = hmac.new(secret, b"byok-enc:" + nonce, hashlib.sha256).digest()
    mac_key = hmac.new(secret, b"byok-mac:" + nonce, hashlib.sha256).digest()
    return enc_key, mac_key


def _keystream(enc_key: bytes, nonce: bytes, length: int) -> bytes:
    blocks = bytearray()
    counter = 0
    while len(blocks) < length:
        blocks.extend(hmac.new(enc_key, nonce + counter.to_bytes(4, "big"), hashlib.sha256).digest())
        counter += 1
    return bytes(blocks[:length])


def encrypt_api_key(plaintext: str, *, secret: bytes | None = None) -> str:
    """Encrypt an API key using Encrypt-then-MAC (HMAC-SHA256 + SHA256-CTR)."""
    clean = plaintext.strip()
    if not clean:
        return ""
    key = secret or _master_secret()
    nonce = secrets.token_bytes(16)
    enc_key, mac_key = _derive_keys(key, nonce)
    data = clean.encode("utf-8")
    stream = _keystream(enc_key, nonce, len(data))
    cipher = bytes(a ^ b for a, b in zip(data, stream))
    mac = hmac.new(mac_key, nonce + cipher, hashlib.sha256).digest()
    return _TOKEN_PREFIX + base64.urlsafe_b64encode(nonce + cipher + mac).decode("ascii")


def decrypt_api_key(token: str | None, *, secret: bytes | None = None) -> str:
    """Verify MAC and decrypt a stored BYOK API key."""
    if not token or not token.startswith(_TOKEN_PREFIX):
        return ""
    raw = base64.urlsafe_b64decode(token[len(_TOKEN_PREFIX):].encode("ascii"))
    if len(raw) < 49:
        raise ValueError("Invalid encrypted API key payload")
    nonce, cipher, mac = raw[:16], raw[16:-32], raw[-32:]
    key = secret or _master_secret()
    enc_key, mac_key = _derive_keys(key, nonce)
    expected = hmac.new(mac_key, nonce + cipher, hashlib.sha256).digest()
    if not hmac.compare_digest(mac, expected):
        raise ValueError("API key integrity check failed")
    stream = _keystream(enc_key, nonce, len(cipher))
    return bytes(a ^ b for a, b in zip(cipher, stream)).decode("utf-8")


def mask_api_key(plaintext: str | None) -> str:
    clean = (plaintext or "").strip()
    if not clean:
        return ""
    if len(clean) <= 8:
        return clean[:2] + "****"
    return f"{clean[:4]}****{clean[-4:]}"


def _is_disallowed_ip(raw_ip: str) -> bool:
    try:
        addr = ipaddress.ip_address(raw_ip)
    except ValueError:
        return False
    return bool(
        addr.is_private or addr.is_loopback or addr.is_link_local
        or addr.is_multicast or addr.is_reserved or addr.is_unspecified
    )


def validate_base_url(base_url: str | None, *, resolve_dns: bool = True) -> str | None:
    """Validate custom LLM base URL and block SSRF to loopback/private hosts."""
    clean = (base_url or "").strip().rstrip("/")
    if not clean:
        return None
    parsed = urlparse(clean)
    if parsed.scheme != "https" or not parsed.hostname:
        raise ValueError("Base URL 必须是有效的 https:// 地址")
    host = parsed.hostname.lower()
    if host in _BLOCKED_HOSTS or host.endswith((".local", ".internal")) or _is_disallowed_ip(host):
        raise ValueError("不允许配置本机或内网 Base URL")
    if resolve_dns:
        _check_dns_targets(host, parsed.port or 443)
    return clean


def _check_dns_targets(host: str, port: int) -> None:
    try:
        infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except OSError:
        return
    for info in infos:
        ip_text = str(info[4][0])
        if _is_disallowed_ip(ip_text):
            raise ValueError("目标域名解析到内网地址，已拦截")


def build_byok_adapter(
    *,
    provider: str,
    api_key: str,
    model: str,
    base_url: str | None = None,
    timeout: float = 180.0,
) -> Any:
    """Instantiate an LLM adapter for a tenant BYOK configuration."""
    clean_provider = (provider or "deepseek").strip().lower()
    clean_model = (model or "deepseek-chat").strip()
    clean_url = validate_base_url(base_url, resolve_dns=False)
    if clean_provider == "anthropic":
        return AnthropicAdapter(api_key, clean_model, timeout, max_retries=0)
    if clean_provider == "deepseek" and not clean_url:
        return DeepSeekAdapter(api_key, clean_model, timeout, max_retries=0)
    if clean_provider == "deepseek" and clean_url:
        return OpenAIAdapter(api_key, clean_model, timeout, base_url=clean_url, max_retries=0)
    return OpenAIAdapter(api_key, clean_model, timeout, base_url=clean_url, max_retries=0)


async def probe_llm_connection(
    *,
    provider: str,
    api_key: str,
    model: str,
    base_url: str | None = None,
) -> dict[str, Any]:
    """Send a minimal probe request to verify API key, base URL, and model latency."""
    validate_base_url(base_url, resolve_dns=True)
    adapter = build_byok_adapter(
        provider=provider, api_key=api_key, model=model, base_url=base_url, timeout=25.0,
    )
    started = time.monotonic()
    reply = await adapter.generate("请只回复两个字母：OK", temperature=0.0)
    latency_ms = max(1, round((time.monotonic() - started) * 1000))
    return {
        "ok": True,
        "provider": provider,
        "model": model,
        "latency_ms": latency_ms,
        "reply_preview": str(reply or "").strip()[:80],
    }


def normalize_pricing(raw: Any) -> dict[str, Any]:
    source = raw if isinstance(raw, dict) else {}
    currency = "USD" if str(source.get("currency") or "").upper() == "USD" else "CNY"
    def _num(key: str, default: float) -> float:
        try:
            val = float(source.get(key, default))
            return max(0.0, round(val, 4))
        except (TypeError, ValueError):
            return default
    return {
        "currency": currency,
        "input_per_1m": _num("input_per_1m", DEFAULT_PRICING["input_per_1m"]),
        "output_per_1m": _num("output_per_1m", DEFAULT_PRICING["output_per_1m"]),
        "cached_input_per_1m": _num("cached_input_per_1m", DEFAULT_PRICING["cached_input_per_1m"]),
    }


def estimate_cost(
    prompt_tokens: int,
    completion_tokens: int,
    cached_tokens: int,
    pricing: dict[str, Any],
) -> float:
    billable_cached = min(max(0, cached_tokens), max(0, prompt_tokens))
    billable_uncached = max(0, prompt_tokens - billable_cached)
    cost = (
        (billable_uncached / 1_000_000) * float(pricing.get("input_per_1m", 0.0))
        + (billable_cached / 1_000_000) * float(pricing.get("cached_input_per_1m", 0.0))
        + (max(0, completion_tokens) / 1_000_000) * float(pricing.get("output_per_1m", 0.0))
    )
    return round(cost, 6)
