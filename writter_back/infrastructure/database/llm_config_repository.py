"""Async repository for tenant BYOK LLM settings and token usage metering."""

from __future__ import annotations

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
import logging
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy import desc, select
from sqlalchemy.ext.asyncio import async_sessionmaker

from application.llm_byok import (
    DEFAULT_PRICING,
    decrypt_api_key,
    encrypt_api_key,
    estimate_cost,
    mask_api_key,
    normalize_pricing,
    validate_base_url,
)
from infrastructure.database.models import LlmUsageRecordModel, TenantLlmConfigModel
from service.ports.model_meter import active_model_meter

logger = logging.getLogger(__name__)


def _extract_tokens(usage: dict[str, Any]) -> tuple[int, int, int]:
    prompt = int(usage.get("prompt_tokens") or usage.get("input_tokens") or 0)
    completion = int(usage.get("completion_tokens") or usage.get("output_tokens") or 0)
    details = usage.get("prompt_tokens_details")
    cached = int(
        usage.get("prompt_cache_hit_tokens")
        or usage.get("cache_read_input_tokens")
        or (details.get("cached_tokens") if isinstance(details, dict) else 0)
        or 0
    )
    return max(0, prompt), max(0, completion), max(0, cached)


def _public_config(row: TenantLlmConfigModel | None) -> dict[str, Any]:
    if row is None:
        return {
            "enabled": False,
            "provider": "deepseek",
            "base_url": "",
            "has_api_key": False,
            "api_key_hint": "",
            "model_name": "deepseek-chat",
            "writer_provider": "",
            "writer_base_url": "",
            "has_writer_api_key": False,
            "writer_api_key_hint": "",
            "writer_model_name": "",
            "writer_temperature": 0.85,
            "pricing": dict(DEFAULT_PRICING),
        }
    return {
        "enabled": bool(row.enabled),
        "provider": row.provider or "deepseek",
        "base_url": row.base_url or "",
        "has_api_key": bool(row.api_key_encrypted),
        "api_key_hint": row.api_key_hint or "",
        "model_name": row.model_name or "deepseek-chat",
        "writer_provider": row.writer_provider or "",
        "writer_base_url": row.writer_base_url or "",
        "has_writer_api_key": bool(row.writer_api_key_encrypted),
        "writer_api_key_hint": row.writer_api_key_hint or "",
        "writer_model_name": row.writer_model_name or "",
        "writer_temperature": float(row.writer_temperature or 0.85),
        "pricing": normalize_pricing(row.pricing),
    }


def _aggregate_usage(rows: list[LlmUsageRecordModel], pricing: dict[str, Any]) -> dict[str, Any]:
    by_action: dict[str, dict[str, Any]] = {}
    totals = {"calls": 0, "prompt_tokens": 0, "completion_tokens": 0, "cached_tokens": 0, "total_tokens": 0, "elapsed_ms": 0}
    for row in rows:
        totals["calls"] += 1
        totals["prompt_tokens"] += row.prompt_tokens
        totals["completion_tokens"] += row.completion_tokens
        totals["cached_tokens"] += row.cached_tokens
        totals["total_tokens"] += row.total_tokens
        totals["elapsed_ms"] += row.elapsed_ms
        bucket = by_action.setdefault(
            row.action,
            {"action": row.action, "calls": 0, "prompt_tokens": 0, "completion_tokens": 0, "cached_tokens": 0, "total_tokens": 0},
        )
        bucket["calls"] += 1
        bucket["prompt_tokens"] += row.prompt_tokens
        bucket["completion_tokens"] += row.completion_tokens
        bucket["cached_tokens"] += row.cached_tokens
        bucket["total_tokens"] += row.total_tokens
    breakdown = [
        {**b, "estimated_cost": estimate_cost(b["prompt_tokens"], b["completion_tokens"], b["cached_tokens"], pricing)}
        for b in sorted(by_action.values(), key=lambda x: x["total_tokens"], reverse=True)
    ]
    recent = [
        {
            "id": str(row.id), "novel_id": str(row.novel_id) if row.novel_id else None,
            "action": row.action, "provider": row.provider, "model": row.model, "source": row.source,
            "prompt_tokens": row.prompt_tokens, "completion_tokens": row.completion_tokens,
            "cached_tokens": row.cached_tokens, "total_tokens": row.total_tokens,
            "estimated": bool(row.estimated), "elapsed_ms": row.elapsed_ms, "status": row.status,
            "estimated_cost": estimate_cost(row.prompt_tokens, row.completion_tokens, row.cached_tokens, pricing),
            "created_at": row.created_at.isoformat(),
        }
        for row in rows[:25]
    ]
    return {
        "pricing": pricing,
        "summary": {
            **totals,
            "avg_elapsed_ms": round(totals["elapsed_ms"] / totals["calls"]) if totals["calls"] else 0,
            "estimated_cost": estimate_cost(
                totals["prompt_tokens"], totals["completion_tokens"], totals["cached_tokens"], pricing,
            ),
        },
        "by_action": breakdown,
        "recent": recent,
    }


class _DbUsageMeter:
    def __init__(self, repo: "LlmConfigRepository", meta: dict[str, Any]):
        self.repo = repo
        self.meta = meta
        self._recorded = False

    async def reserve(self) -> str:
        return str(uuid4())

    async def finish(self, request_id: str, usage: dict[str, Any]) -> None:
        prompt, completion, cached = _extract_tokens(usage)
        elapsed_ms = int(usage.get("elapsed_ms") or 0)
        estimated = False
        if prompt == 0 and completion == 0:
            prompt = int(self.meta.get("fallback_prompt_tokens") or 0)
            completion = int(self.meta.get("fallback_completion_tokens") or 0)
            estimated = bool(prompt or completion)
        self._recorded = True
        await self.repo.record_usage(
            tenant_id=self.meta["tenant_id"],
            novel_id=self.meta.get("novel_id"),
            action=self.meta["action"],
            provider=self.meta["provider"],
            model=self.meta["model"],
            source=self.meta["source"],
            prompt_tokens=prompt,
            completion_tokens=completion,
            cached_tokens=cached,
            elapsed_ms=elapsed_ms,
            status="error" if usage.get("status") == "unknown" else "ok",
            estimated=estimated,
        )


class LlmConfigRepository:
    def __init__(self, session_factory: async_sessionmaker):
        self.session_factory = session_factory

    async def get_public_config(self, tenant_id: str | UUID) -> dict[str, Any]:
        async with self.session_factory() as session:
            row = await session.get(TenantLlmConfigModel, UUID(str(tenant_id)))
            return _public_config(row)

    async def get_runtime_config(self, tenant_id: str | UUID) -> dict[str, Any] | None:
        async with self.session_factory() as session:
            row = await session.get(TenantLlmConfigModel, UUID(str(tenant_id)))
            if row is None or not row.enabled or not row.api_key_encrypted:
                return None
            return {
                "provider": row.provider or "deepseek",
                "base_url": row.base_url,
                "api_key": decrypt_api_key(row.api_key_encrypted),
                "model_name": row.model_name or "deepseek-chat",
                "writer_provider": row.writer_provider or row.provider or "deepseek",
                "writer_base_url": row.writer_base_url or row.base_url,
                "writer_api_key": decrypt_api_key(row.writer_api_key_encrypted) if row.writer_api_key_encrypted else decrypt_api_key(row.api_key_encrypted),
                "writer_model_name": row.writer_model_name or row.model_name or "deepseek-chat",
                "writer_temperature": float(row.writer_temperature or 0.85),
                "pricing": normalize_pricing(row.pricing),
            }

    async def upsert_config(self, tenant_id: str | UUID, payload: dict[str, Any]) -> dict[str, Any]:
        tid = UUID(str(tenant_id))
        base_url = validate_base_url(payload.get("base_url"), resolve_dns=True)
        writer_url = validate_base_url(payload.get("writer_base_url"), resolve_dns=True)
        async with self.session_factory() as session:
            row = await session.get(TenantLlmConfigModel, tid)
            if row is None:
                row = TenantLlmConfigModel(tenant_id=tid)
                session.add(row)
            row.enabled = bool(payload.get("enabled", False))
            row.provider = str(payload.get("provider") or "deepseek").strip().lower()
            row.base_url = base_url
            row.model_name = str(payload.get("model_name") or "").strip() or None
            if payload.get("clear_api_key"):
                row.api_key_encrypted, row.api_key_hint = None, None
            elif (new_key := str(payload.get("api_key") or "").strip()):
                row.api_key_encrypted, row.api_key_hint = encrypt_api_key(new_key), mask_api_key(new_key)
            if row.enabled and not row.api_key_encrypted:
                raise ValueError("启用自定义 API 前必须填写 API Key")
            row.writer_provider = str(payload.get("writer_provider") or "").strip().lower() or None
            row.writer_base_url = writer_url
            row.writer_model_name = str(payload.get("writer_model_name") or "").strip() or None
            if payload.get("clear_writer_api_key"):
                row.writer_api_key_encrypted, row.writer_api_key_hint = None, None
            elif (w_key := str(payload.get("writer_api_key") or "").strip()):
                row.writer_api_key_encrypted, row.writer_api_key_hint = encrypt_api_key(w_key), mask_api_key(w_key)
            if payload.get("writer_temperature") is not None:
                row.writer_temperature = str(round(float(payload["writer_temperature"]), 2))
            if payload.get("pricing") is not None:
                row.pricing = normalize_pricing(payload["pricing"])
            await session.commit()
            await session.refresh(row)
            return _public_config(row)

    async def resolve_probe_key(self, tenant_id: str | UUID, raw_key: str | None, *, writer: bool = False) -> str:
        clean = (raw_key or "").strip()
        if clean:
            return clean
        async with self.session_factory() as session:
            row = await session.get(TenantLlmConfigModel, UUID(str(tenant_id)))
            if row is None:
                return ""
            enc = (row.writer_api_key_encrypted or row.api_key_encrypted) if writer else row.api_key_encrypted
            return decrypt_api_key(enc) if enc else ""

    async def record_usage(
        self,
        *,
        tenant_id: str | UUID,
        novel_id: str | UUID | None,
        action: str,
        provider: str,
        model: str,
        source: str,
        prompt_tokens: int,
        completion_tokens: int,
        cached_tokens: int = 0,
        elapsed_ms: int = 0,
        status: str = "ok",
        estimated: bool = False,
    ) -> None:
        try:
            async with self.session_factory() as session:
                session.add(LlmUsageRecordModel(
                    tenant_id=UUID(str(tenant_id)),
                    novel_id=UUID(str(novel_id)) if novel_id else None,
                    action=action[:32], provider=provider[:32], model=model[:120],
                    source=source[:16], prompt_tokens=prompt_tokens, completion_tokens=completion_tokens,
                    cached_tokens=cached_tokens, total_tokens=prompt_tokens + completion_tokens,
                    estimated=estimated, elapsed_ms=elapsed_ms, status=status[:16],
                ))
                await session.commit()
        except Exception:
            logger.exception("Failed to record LLM usage")

    async def usage_report(
        self,
        tenant_id: str | UUID,
        *,
        novel_id: str | UUID | None = None,
        days: int | None = 30,
    ) -> dict[str, Any]:
        tid = UUID(str(tenant_id))
        async with self.session_factory() as session:
            cfg_row = await session.get(TenantLlmConfigModel, tid)
            pricing = normalize_pricing(cfg_row.pricing if cfg_row else DEFAULT_PRICING)
            stmt = select(LlmUsageRecordModel).where(LlmUsageRecordModel.tenant_id == tid)
            if novel_id:
                stmt = stmt.where(LlmUsageRecordModel.novel_id == UUID(str(novel_id)))
            if days and days > 0:
                cutoff = datetime.now(timezone.utc) - timedelta(days=days)
                stmt = stmt.where(LlmUsageRecordModel.created_at >= cutoff)
            result = await session.execute(stmt.order_by(desc(LlmUsageRecordModel.created_at)).limit(500))
            rows = list(result.scalars().all())
            return _aggregate_usage(rows, pricing)

    @asynccontextmanager
    async def track(
        self,
        *,
        tenant_id: str,
        novel_id: str | None,
        action: str,
        provider: str,
        model: str,
        source: str,
    ) -> AsyncIterator[dict[str, Any]]:
        meta = {
            "tenant_id": tenant_id, "novel_id": novel_id, "action": action,
            "provider": provider, "model": model, "source": source,
        }
        meter = _DbUsageMeter(self, meta)
        token = active_model_meter.set(meter)
        try:
            yield meta
        finally:
            active_model_meter.reset(token)
