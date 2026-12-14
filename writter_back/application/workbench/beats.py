"""Guided 3-step next-chapter scene beat planning for ConversationWorkbench."""

from __future__ import annotations

import json
from typing import Any

from application.continuity import compact_text, due_foreshadowing_block, project_story_state
from application.prompts.template_loader import render_prompt

NEXT_CHAPTER_BEATS_SCHEMA: dict[str, Any] = {
    "title": "string",
    "chapter_goal": "string",
    "beats": "array",
    "exit_hook": "string",
}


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
        if not isinstance(item, dict):
            continue
        lingering = item.get("status") == "open" and isinstance(item.get("introduced_chapter"), int) and item["introduced_chapter"] < chapter_number
        if item.get("due_soon") or lingering:
            result.append(item)
    return result[:6]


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
) -> dict[str, Any]:
    """Generate 3-4 editable scene beat cards with active opponent moves and due foreshadowing."""
    due = due_foreshadowing_block(memory_context, chapter_number)
    ledger_text = project_story_state(json.dumps(story_ledger, ensure_ascii=False), 2400)
    prompt = render_prompt(
        "chapter/workbench_beats_v1.txt",
        include_active_rules=False,
        novel_type=novel_type or "suspense",
        title=title or "未命名作品",
        chapter_number=chapter_number,
        guidance=guidance.strip() or "按当前主线和人物处境自然推进，突出人际交锋与即时压力。",
        settings_excerpt=compact_text(settings_text, 2400) or "暂无固定设定",
        story_ledger=ledger_text or "暂无历史故事账本",
        due_foreshadowing=due or "暂无临期伏笔",
        previous_tail=previous_tail[-800:] if previous_tail else "（本书开篇第一章）",
    )
    raw = await llm.structured_generate(prompt=prompt, schema=NEXT_CHAPTER_BEATS_SCHEMA, temperature=0.4, max_attempts=2)
    beats = _normalize_beats(raw.get("beats"))
    if not beats:
        raise RuntimeError("未能生成有效场景节拍，请重试")
    return {
        "chapter_number": chapter_number,
        "title": str(raw.get("title") or f"第 {chapter_number} 章").strip(),
        "chapter_goal": str(raw.get("chapter_goal") or "").strip(),
        "beats": beats,
        "exit_hook": str(raw.get("exit_hook") or "").strip(),
        "due_foreshadowing": _due_items(story_ledger, chapter_number),
    }
