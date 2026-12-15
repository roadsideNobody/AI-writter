"""Deterministic web-fiction readability analysis, De-AI polish, and span patching."""

from __future__ import annotations

import re
from typing import Any

AI_CLICHES: tuple[str, ...] = (
    "眼中闪过一丝",
    "嘴角勾起一抹弧度",
    "空气仿佛凝固",
    "深吸一口气",
    "心中暗道",
    "不由得",
    "真正的考验才刚刚开始",
    "命运的齿轮开始转动",
    "眸色一沉",
    "指尖微微泛白",
    "呼吸一滞",
    "一丝不易察觉",
    "仿佛时间在这一刻静止",
    "瞳孔微缩",
    "嘴角微微上扬",
    "眉头微蹙",
    "神色一凝",
    "心头一跳",
    "心中一凛",
    "由此可见",
    "总而言之",
    "某种程度上",
    "归根结底",
    "眼底闪过一抹",
    "眸中闪过一丝",
    "心中掀起惊涛骇浪",
    "时间仿佛凝固",
    "空气中弥漫着一股",
    "不容置疑的语气",
    "一股莫名的情绪",
    "心中升起一股",
    "说时迟那时快",
    "这一切才刚刚开始",
    "殊不知此刻",
    "毫无疑问的是",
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


_ADVERBS = re.compile(r"缓缓|淡淡|微微|轻轻|静静|默默|暗暗")
_TAG = r"(?:说道|淡淡道|冷冷道|沉声道|轻声道|开口道|问道)"
_BEFORE = re.compile(rf"{_TAG}[：:，,]?\s*$")
_AFTER = re.compile(rf"^\s*[\u4e00-\u9fff]{{0,6}}{_TAG}(?=[。！？.!?]|$)")


def _tagged_dialogues(text: str) -> int:
    return sum(1 for m in _DIALOGUE_PATTERN.finditer(text)
               if _BEFORE.search(text[max(0, m.start() - 12):m.start()])
               or _AFTER.search(text[m.end():m.end() + 14]))


def _rhythm_warnings(content: str, words: int) -> list[str]:
    warnings = []
    if words >= 500 and len(_ADVERBS.findall(content)) * 1000 > 5 * words:
        warnings.append("万能副词过密，删去多余修饰，用具体动作表现轻重快慢。")
    streak = longest = largest = 0
    for line in content.splitlines():
        paragraph = re.sub(r"\s+", "", line)
        if not paragraph:
            continue
        size = 0 if _DIALOGUE_PATTERN.search(paragraph) else len(paragraph)
        largest = max(largest, size)
        streak = streak + 1 if 0 < size < 18 else 0
        longest = max(longest, streak)
    if largest > 220:
        warnings.append("存在超过 220 字的纯叙述砖头段，建议按动作或视角变化拆段。")
    if longest >= 6:
        warnings.append("连续短段形成电报换行体，建议合并相连的叙述，保留有意停顿。")
    return warnings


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


_COLD_TERMS = re.compile(r"协议|复印件|收据|笔录|审讯|核验|证据|条款|过户|监控|防盗链|司法|起诉")


def analyze_prose_readability(content: str, novel_type: str = "") -> dict[str, Any]:
    """Compute zero-cost deterministic web-fiction readability signals."""
    word_count = len(re.sub(r"\s+", "", content))
    dialogue_count, dialogue_ratio, first_dialogue, longest_gap = _dialogue_stats(content)
    cliches = _cliche_hits(content)
    total = sum(item["count"] for item in cliches)
    if total < 3 or total * 1000 <= 2 * word_count:
        cliches = []
    warnings = _build_warnings(
        word_count, dialogue_count, first_dialogue, longest_gap, cliches
    )
    tagged = _tagged_dialogues(content) if dialogue_count else 0
    tags_dense = dialogue_count >= 6 and tagged * 100 > 45 * dialogue_count
    rhythm = _rhythm_warnings(content, word_count)
    warnings.extend(rhythm)
    if tags_dense:
        warnings.append("对话标签过密，建议用前置动作引出对白。")
    cold_hits = len(_COLD_TERMS.findall(content)) if novel_type == "romance" else 0
    cold_dense = word_count >= 500 and cold_hits * 1000 > 6 * word_count
    if cold_dense:
        warnings.append("事务/调查词汇偏密，建议把篇幅重心收回到人物情绪与关系互动上。")
    if novel_type == "romance" and word_count >= 1000 and dialogue_ratio < 20:
        warnings.append("言情章节对话占比偏低，建议增加直接对手戏与潜台词拉扯。")
    return {
        "word_count": word_count,
        "tagged_dialogues": tagged,
        "tags_dense": tags_dense,
        "rhythm_warnings": rhythm,
        "cold_hits": cold_hits,
        "cold_dense": cold_dense,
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


async def _generate_edit(llm: Any, template: str, novel_type: str, **values: str) -> str:
    from application.prompts.chapter_writer_prompts import build_chapter_system_prompt, writer_temperature
    from application.prompts.template_loader import render_prompt

    prompt = render_prompt(template, include_active_rules=False, novel_type=novel_type, **values)
    return await llm.generate(
        prompt,
        system_prompt=build_chapter_system_prompt(novel_type),
        temperature=writer_temperature(),
    )


async def polish_chapter_prose(llm: Any, content: str, novel_type: str) -> str:
    """Run one guarded De-AI & pacing polish pass without breaking hard facts."""
    if not content.strip():
        return content
    metrics = analyze_prose_readability(content, novel_type)
    polished = await _generate_edit(
        llm, "chapter/de_ai_polish_v1.txt", novel_type,
        detected_signals=_signals_text(metrics),
        content=content,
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
    before_metrics = analyze_prose_readability(content, novel_type)
    span_metrics = analyze_prose_readability(selected, novel_type)
    guidance = SPAN_MODE_GUIDANCE.get(mode, SPAN_MODE_GUIDANCE["custom"])
    raw = await _generate_edit(
        llm, "chapter/span_patch_v1.txt", novel_type,
        mode_guidance=guidance,
        instruction=instruction.strip() or "按改写目标自然精修该段。",
        detected_signals=_signals_text(span_metrics),
        prefix=prefix or "（片段位于章首）",
        selected=selected,
        suffix=suffix or "（片段位于章尾）",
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
        "readability_after": analyze_prose_readability(merged, novel_type),
    }
