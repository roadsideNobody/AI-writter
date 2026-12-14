"""Guided 3-step next-chapter scene beat planning for ConversationWorkbench."""

from __future__ import annotations

import json
from typing import Any

from application.continuity import compact_text, project_story_state
from application.narrative_guards import (
    character_arc_guidance_block,
    recent_tropes_guard_block,
    selected_foreshadowing_block,
    story_phase_guidance_block,
)
from application.prompts.template_loader import render_prompt

NEXT_CHAPTER_BEATS_SCHEMA: dict[str, Any] = {
    "title": "string",
    "chapter_goal": "string",
    "beats": "array",
    "exit_hook": "string",
}


def build_originality_guard(known_text: str) -> str:
    names = ("陈砚", "林深", "沈砚", "陆沉", "苏晚", "顾渊", "老雷", "沈墨", "陆渊")
    openings = ("古籍修复师", "旧书铺", "暴雨夜老宅古井", "三更别开门")
    guidance = ["沿用作者指定的姓名与设定。新人物的生活化姓名和职业要贴合题材、地域和时代，避免古风文艺单字名扎堆。",
                "从本作故事起点和人物处境设计独有的切入场景。"]
    for label, terms in (("高频姓名", names), ("套壳元素", openings)):
        unused = [term for term in terms if term not in known_text]
        if unused:
            guidance.append(f"避免新增以下{label}：{'、'.join(unused)}。")
    return "".join(guidance)


def _alias_terms(value: object) -> list[str]:
    if isinstance(value, str) and value.strip():
        return [value.strip()]
    if isinstance(value, list):
        return [str(entry).strip() for entry in value if str(entry).strip()]
    return []


def _character_group(item: object) -> list[str]:
    if not isinstance(item, dict):
        return []
    names = [str(item.get(key) or "").strip() for key in ("name", "姓名", "character_name", "identity", "身份")]
    for key in ("aliases", "alias", "别名", "外号"):
        names.extend(_alias_terms(item.get(key)))
    return list(dict.fromkeys(term for term in names if len(term) > 1))


def character_alias_groups(novel: Any, assets: list[dict[str, Any]]) -> list[list[str]]:
    """Collect character name + alias/identity groups for alias-aware search expansion."""
    outline = getattr(novel, "total_outline", None)
    raw_chars = getattr(outline, "main_characters", None) if outline else None
    groups = [group for item in (raw_chars if isinstance(raw_chars, list) else []) if len(group := _character_group(item)) > 1]
    for asset in assets:
        title = str(asset.get("title") or "").strip()
        if asset.get("kind") == "character" and len(title) > 1:
            groups.append([title])
    return groups


def _normalize_beats(raw_beats: Any) -> list[dict[str, str]]:
    if not isinstance(raw_beats, list):
        return []
    fields = ("location", "characters", "opponent_move", "protagonist_action", "dialogue_focus", "outcome")
    normalized: list[dict[str, str]] = []
    for item in raw_beats[:6]:
        if isinstance(item, dict):
            normalized.append({field: str(item.get(field) or "").strip() for field in fields})
    return normalized


def _due_items(story_ledger: dict[str, Any], chapter_number: int) -> list[dict[str, Any]]:
    result = []
    for item in (story_ledger.get("foreshadowing") or []):
        if not isinstance(item, dict) or item.get("status", "open") != "open":
            continue
        lingering = isinstance(item.get("introduced_chapter"), int) and item["introduced_chapter"] < chapter_number
        if item.get("due_soon") or lingering:
            result.append(item)
    return result[:6]


def _render_beats_prompt(
    *,
    novel_type: str,
    title: str,
    chapter_number: int,
    guidance: str,
    settings_text: str,
    story_ledger: dict[str, Any],
    memory_context: str,
    previous_tail: str,
    story_phase: str,
    total_chapters: int,
    ending_contract: Any,
    selected_foreshadowing_ids: list[str] | None,
    used_titles: list[str] | None = None,
    discussion_excerpt: str = "",
) -> str:
    has_ledger = bool(
        story_ledger.get("characters")
        or story_ledger.get("foreshadowing")
        or story_ledger.get("recent_narrative_patterns")
    )
    state_json = json.dumps(story_ledger, ensure_ascii=False)
    state_source = state_json if has_ledger else memory_context
    titles_text = "、".join(t.strip() for t in (used_titles or []) if str(t).strip()) or "（暂无）"
    return render_prompt(
        "chapter/workbench_beats_v1.txt",
        include_active_rules=False,
        novel_type=novel_type or "suspense",
        title=title or "未命名作品",
        chapter_number=chapter_number,
        phase_guidance=story_phase_guidance_block(story_phase, chapter_number, total_chapters, ending_contract),
        guidance=guidance.strip() or "按当前主线和人物处境自然推进，突出人际交锋与即时压力。",
        settings_excerpt=compact_text(settings_text, 2400) or "暂无固定设定",
        story_ledger=project_story_state(state_json, 2400) or "暂无历史故事账本",
        character_arc_guidance=character_arc_guidance_block(state_source, chapter_number) or "（首章或暂无弧光停滞记录）",
        due_foreshadowing=selected_foreshadowing_block(state_source, chapter_number, selected_foreshadowing_ids) or "暂无临期伏笔",
        trope_guard=recent_tropes_guard_block(state_source) or "（暂无近期重复桥段记录）",
        used_titles=titles_text,
        originality_guard=build_originality_guard("\n".join((
            title, guidance, settings_text, discussion_excerpt, titles_text, previous_tail, state_json, memory_context,
        ))),
        discussion_excerpt=compact_text(discussion_excerpt, 1600) or "（无）",
        previous_tail=previous_tail[-1500:] if previous_tail else "（本书开篇第一章）",
    )


async def generate_next_chapter_beats(
    llm: Any,
    *,
    novel_type: str,
    title: str,
    chapter_number: int,
    guidance: str,
    settings_text: str,
    story_ledger: dict[str, Any],
    memory_context: str,
    previous_tail: str,
    story_phase: str = "expanding",
    total_chapters: int = 0,
    ending_contract: Any = None,
    selected_foreshadowing_ids: list[str] | None = None,
    used_titles: list[str] | None = None,
    discussion_excerpt: str = "",
) -> dict[str, Any]:
    """Generate 3-4 editable scene beat cards with arc, trope, and phase guards."""
    prompt = _render_beats_prompt(
        novel_type=novel_type, title=title, chapter_number=chapter_number, guidance=guidance,
        settings_text=settings_text, story_ledger=story_ledger, memory_context=memory_context,
        previous_tail=previous_tail, story_phase=story_phase, total_chapters=total_chapters,
        ending_contract=ending_contract, selected_foreshadowing_ids=selected_foreshadowing_ids,
        used_titles=used_titles, discussion_excerpt=discussion_excerpt,
    )
    raw = await llm.structured_generate(prompt=prompt, schema=NEXT_CHAPTER_BEATS_SCHEMA, temperature=0.65, max_attempts=2)
    beats = _normalize_beats(raw.get("beats"))
    if not beats:
        raise RuntimeError("未能生成有效场景节拍，请重试")
    return {
        "chapter_number": chapter_number,
        "story_phase": story_phase,
        "title": str(raw.get("title") or f"第 {chapter_number} 章").strip(),
        "chapter_goal": str(raw.get("chapter_goal") or "").strip(),
        "beats": beats,
        "exit_hook": str(raw.get("exit_hook") or "").strip(),
        "due_foreshadowing": _due_items(story_ledger, chapter_number),
    }
