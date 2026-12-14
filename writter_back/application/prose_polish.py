"""Deterministic web-fiction readability analysis, De-AI polish, and span patching."""

from __future__ import annotations

import re
from typing import Any

from application.prompts.chapter_writer_prompts import (
    build_chapter_system_prompt,
    writer_temperature,
)
from application.prompts.template_loader import render_prompt

AI_CLICHES: tuple[str, ...] = (
    "眼中闪过一丝",
    "嘴角勾起",
    "空气仿佛凝固",
    "深吸一口气",
    "心中暗道",
    "不由得",
    "真正的考验才刚刚开始",
    "命运的齿轮",
    "眸色一沉",
    "指尖微微泛白",
    "呼吸一滞",
    "一丝不易察觉",
    "仿佛时间在这一刻静止",
)

SPAN_MODE_GUIDANCE: dict[str, str] = {
    "de_ai": "去除 AI 套话、工整排比和重复微动作，改用更自然口语的中文和具体动词，让节奏更紧。",
    "dialogue": "把干瘪的旁白或内心总结改写成更有交锋感的自然对白与可见动作，保留人物性格口吻。",
    "conflict": "强化眼前人物的试探、反制与压力升级，拉高现场冲突张力和情绪代入感。",
    "tighten": "删去重复流程、无效铺垫和同义心理描写，将片段压缩得更利落紧凑。",
    "custom": "严格按作者补充要求定点改写选中片段，提升可读性与画面感。",
}

_DIALOGUE_PATTERN = re.compile(r"“[^”\n]+”|「[^」\n]+」|\"[^\"\n]+\"")


def _dialogue_stats(content: str) -> tuple[int, float, int, int]:
    matches = list(_DIALOGUE_PATTERN.finditer(content))
    total_chars = len(re.sub(r"\s+", "", content))
    if not matches:
        return 0, 0.0, -1, total_chars
    dialogue_chars = sum(len(match.group(0)) for match in matches)
    ratio = round(min(100.0, dialogue_chars * 100.0 / max(total_chars, 1)), 1)
    gaps = [matches[0].start()]
    for prev, curr in zip(matches, matches[1:]):
        gaps.append(curr.start() - prev.end())
    gaps.append(len(content) - matches[-1].end())
    return len(matches), ratio, matches[0].start(), max(gaps)


def _cliche_hits(content: str) -> list[dict[str, Any]]:
    hits = []
    for phrase in AI_CLICHES:
        count = content.count(phrase)
        if count > 0:
            hits.append({"phrase": phrase, "count": count})
    return hits


def _build_warnings(
    word_count: int,
    dialogue_count: int,
    first_dialogue: int,
    longest_gap: int,
    cliches: list[dict[str, Any]],
) -> list[str]:
    warnings: list[str] = []
    if word_count >= 500 and dialogue_count == 0:
        warnings.append("全篇暂无人物对话，建议引入直接对手戏避免单人默剧。")
    elif first_dialogue > 1200:
        warnings.append(f"首次对话出现在第 {first_dialogue} 字后，开场偏慢。")
    if longest_gap >= 1200:
        warnings.append(f"存在约 {longest_gap} 字连续无对话段落，建议穿插交锋或压缩。")
    if cliches:
        top = "、".join(f"{item['phrase']}({item['count']}次)" for item in cliches[:4])
        warnings.append(f"命中高频 AI 套话：{top}。")
    return warnings


def analyze_prose_readability(content: str) -> dict[str, Any]:
    """Compute zero-cost deterministic web-fiction readability signals."""
    word_count = len(re.sub(r"\s+", "", content))
    dialogue_count, dialogue_ratio, first_dialogue, longest_gap = _dialogue_stats(content)
    cliches = _cliche_hits(content)
    warnings = _build_warnings(
        word_count, dialogue_count, first_dialogue, longest_gap, cliches
    )
    return {
        "word_count": word_count,
        "dialogue_count": dialogue_count,
        "dialogue_ratio": dialogue_ratio,
        "first_dialogue_offset": first_dialogue,
        "longest_dialogue_gap": longest_gap,
        "cliche_hits": cliches,
        "cliche_total": sum(item["count"] for item in cliches),
        "warnings": warnings,
    }


def _signals_text(metrics: dict[str, Any]) -> str:
    warnings = metrics.get("warnings") or []
    return "\n".join(f"- {item}" for item in warnings) if warnings else "- 保持紧凑节奏与自然口语，继续压缩冗余表达。"


async def polish_chapter_prose(llm: Any, content: str, novel_type: str) -> str:
    """Run one guarded De-AI & pacing polish pass without breaking hard facts."""
    if not content.strip():
        return content
    metrics = analyze_prose_readability(content)
    prompt = render_prompt(
        "chapter/de_ai_polish_v1.txt",
        include_active_rules=False,
        novel_type=novel_type,
        detected_signals=_signals_text(metrics),
        content=content,
    )
    polished = await llm.generate(
        prompt,
        system_prompt=build_chapter_system_prompt(novel_type),
        temperature=writer_temperature(),
    )
    cleaned = str(polished or "").strip()
    if len(cleaned) < max(80, int(len(content) * 0.45)):
        return content
    return cleaned


async def patch_prose_span(
    llm: Any,
    content: str,
    start: int,
    end: int,
    novel_type: str,
    mode: str = "custom",
    instruction: str = "",
) -> dict[str, Any]:
    """Rewrite only content[start:end] using surrounding context and readability checks."""
    if start < 0 or end > len(content) or start >= end:
        raise ValueError("选中范围无效，请重新选择需要改写的文本段落")
    selected = content[start:end]
    prefix = content[max(0, start - 500) : start]
    suffix = content[end : min(len(content), end + 500)]
    before_metrics = analyze_prose_readability(content)
    span_metrics = analyze_prose_readability(selected)
    guidance = SPAN_MODE_GUIDANCE.get(mode, SPAN_MODE_GUIDANCE["custom"])
    prompt = render_prompt(
        "chapter/span_patch_v1.txt",
        include_active_rules=False,
        novel_type=novel_type,
        mode_guidance=guidance,
        instruction=instruction.strip() or "按改写目标自然精修该段。",
        detected_signals=_signals_text(span_metrics),
        prefix=prefix or "（片段位于章首）",
        selected=selected,
        suffix=suffix or "（片段位于章尾）",
    )
    raw = await llm.generate(
        prompt,
        system_prompt=build_chapter_system_prompt(novel_type),
        temperature=writer_temperature(),
    )
    replacement = str(raw or "").strip()
    if not replacement:
        raise RuntimeError("模型未返回改写片段，请重试")
    merged = content[:start] + replacement + content[end:]
    return {
        "start": start,
        "end": end,
        "original_span": selected,
        "replacement_span": replacement,
        "readability_before": before_metrics,
        "readability_after": analyze_prose_readability(merged),
    }
