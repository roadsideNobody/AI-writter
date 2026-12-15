"""Continuity context helpers shared by planning, writing and review nodes."""

from __future__ import annotations

import json
import re
from typing import Any


_SECTION_PATTERN = re.compile(r"<([^>]+)>\s*")
_SECTION_ORDER = (
    "S层故事状态",
    "P层滚动规划",
    "M层近期章节",
    "L层历史章节摘录",
)
_SECTION_WEIGHTS = {
    "S层故事状态": 0.34,
    "P层滚动规划": 0.20,
    "M层近期章节": 0.31,
    "L层历史章节摘录": 0.15,
}
_CHARACTER_NAME_KEYS = ("name", "姓名", "character_name", "角色名")
_CHARACTER_ROLE_KEYS = (
    "role_type",
    "role",
    "identity",
    "身份",
    "角色定位",
    "定位",
)


def compact_text(text: str, budget: int, *, tail_ratio: float = 0.35) -> str:
    """Keep both the beginning and ending when text exceeds a character budget."""
    clean = str(text or "").strip()
    if budget <= 0 or not clean:
        return ""
    if len(clean) <= budget:
        return clean
    marker = "\n...（中间内容按预算压缩）...\n"
    available = max(0, budget - len(marker))
    tail_size = int(available * tail_ratio)
    head_size = available - tail_size
    return f"{clean[:head_size]}{marker}{clean[-tail_size:]}"


def split_memory_sections(memory_context: str) -> dict[str, str]:
    """Parse the formatted hierarchical memory into named sections."""
    context = str(memory_context or "").strip()
    if not context:
        return {}
    matches = list(_SECTION_PATTERN.finditer(context))
    if not matches:
        return {"M层近期章节": context}
    sections: dict[str, str] = {}
    for index, match in enumerate(matches):
        start = match.end()
        end = matches[index + 1].start() if index + 1 < len(matches) else len(context)
        sections[match.group(1)] = context[start:end].strip()
    return sections


def _state_transition_lines(parsed: dict[str, Any]) -> list[str]:
    timeline = parsed.get("timeline") if isinstance(parsed.get("timeline"), dict) else {}
    transition = parsed.get("last_transition") if isinstance(parsed.get("last_transition"), dict) else {}
    lines: list[str] = []
    if timeline.get("current_time"):
        lines.append(f"- 当前时间：{timeline['current_time']}")
    if transition.get("location"):
        lines.append(f"- 定格地点：{transition['location']}")
    if transition.get("last_action"):
        lines.append(f"- 定格动作：{transition['last_action']}")
    if transition.get("next_pressure"):
        lines.append(f"- 紧邻压力：{transition['next_pressure']}")
    return ["【此刻定格现场（严禁空间瞬移）】", *lines] if lines else []


def _state_character_lines(parsed: dict[str, Any], include_voice: bool = True) -> list[str]:
    loc_map = {
        str(item.get("character") or "").strip(): str(item.get("location") or "").strip()
        for item in (parsed.get("locations") or [])
        if isinstance(item, dict) and item.get("character")
    }
    lines: list[str] = []
    seen: set[str] = set()
    for char in (parsed.get("characters") or [])[:8]:
        if not isinstance(char, dict):
            continue
        name = str(char.get("name") or "").strip()
        if not name:
            continue
        seen.add(name)
        parts = [f"位置={loc_map.get(name) or '见上文'}"]
        if char.get("inventory"):
            inv = "、".join(str(x) for x in char["inventory"][:5])
            parts.append(f"随身={inv}")
        if char.get("physical_state"):
            parts.append(f"状态={str(char['physical_state'])[:60]}")
        if char.get("goal"):
            parts.append(f"目标={str(char['goal'])[:50]}")
        if char.get("arc_stage"):
            parts.append(f"弧光={str(char['arc_stage'])[:35]}")
        if char.get("core_belief"):
            parts.append(f"执念={str(char['core_belief'])[:35]}")
        if include_voice and char.get("voice_style"):
            parts.append(f"口吻={str(char['voice_style'])[:40]}")
        lines.append(f"- {name}：" + "｜".join(parts))
    for name, loc in loc_map.items():
        if name not in seen and loc:
            lines.append(f"- {name}：位置={loc}")
    return ["【人物唯一位置与持物（严禁同屏分身或道具增殖）】", *lines] if lines else []


def _state_open_items(items: Any, label: str, limit: int = 6) -> list[str]:
    lines: list[str] = []
    for item in (items or []):
        if isinstance(item, dict) and item.get("status", "open") == "open":
            desc = str(item.get("description") or "").strip()
            if desc:
                lines.append(f"- {desc[:90]}")
        if len(lines) >= limit:
            break
    return [f"【{label}】", *lines] if lines else []


def project_story_state(raw_state: str, budget: int, *, include_voice: bool = True) -> str:
    """Project S-layer JSON by priority so physical locations and props are never amputated."""
    clean = str(raw_state or "").strip()
    if not clean or budget <= 0:
        return ""
    try:
        parsed = json.loads(clean)
    except json.JSONDecodeError:
        return compact_text(clean, budget)
    if not isinstance(parsed, dict):
        return compact_text(clean, budget)
    sections = [
        *_state_transition_lines(parsed),
        *_state_character_lines(parsed, include_voice),
        *_state_open_items(parsed.get("open_conflicts"), "当前未解冲突", 5),
        *_state_open_items(parsed.get("foreshadowing"), "待回收伏笔", 5),
    ]
    projected = "\n".join(sections).strip()
    if not projected:
        # The dedicated romance block renders this separately, even for sparse ledgers.
        if "relationship_state" in parsed:
            parsed.pop("relationship_state")
            clean = json.dumps(parsed, ensure_ascii=False) if parsed else ""
        return compact_text(clean, budget)
    if len(projected) <= budget:
        return projected
    return compact_text(projected, budget, tail_ratio=0.15)


def build_budgeted_context(memory_context: str, max_chars: int = 3200, *, include_voice: bool = True) -> str:
    """Build a section-aware context without dropping all trailing memory layers."""
    sections = split_memory_sections(memory_context)
    present = [name for name in _SECTION_ORDER if sections.get(name)]
    if not present:
        return "无"

    weights = {name: _SECTION_WEIGHTS[name] for name in present}
    total_weight = sum(weights.values())
    parts: list[str] = []
    for name in present:
        budget = max(180, int(max_chars * weights[name] / total_weight))
        if name == "S层故事状态":
            body = project_story_state(sections[name], budget, include_voice=include_voice)
        else:
            body = compact_text(sections[name], budget)
        parts.append(f"<{name}>\n{body}")
    return "\n\n".join(parts)


def editorial_context(context: str) -> str:
    """Relabel memory headings without modifying narrative text or compacting facts again."""
    headings = {
        "S层故事状态": "此刻现场与人物状态", "P层滚动规划": "接下来几章的安排",
        "M层近期章节": "近期剧情摘要", "L层历史章节摘录": "前文关键线索",
    }
    for name, label in headings.items():
        context = re.sub(rf"(?m)^<{name}>(?=\s|$)", f"【{label}】", context)
    return context


def extract_story_state(memory_context: str) -> str:
    """Return the latest structured S-layer state, if one exists."""
    return split_memory_sections(memory_context).get("S层故事状态", "")


def _classify_foreshadowing(item: object, chapter_number: int) -> tuple[bool, str]:
    if not isinstance(item, dict) or item.get("status") != "open":
        return False, ""
    desc = str(item.get("description") or "").strip()
    if not desc:
        return False, ""
    intro = item.get("introduced_chapter", "?")
    target = item.get("target_chapter")
    if isinstance(target, int) and target - chapter_number <= 2:
        return True, f"- [第{intro}章埋设 → 预计第{target}章回收] {desc}"
    if target is None and isinstance(intro, int) and intro < chapter_number:
        return False, f"- [第{intro}章遗留未回收] {desc}"
    return False, ""


def due_foreshadowing_block(memory_context: str, chapter_number: int) -> str:
    """Surface due-soon foreshadowing and lingering open clues from earlier chapters."""
    raw = extract_story_state(memory_context)
    if not raw or chapter_number <= 0:
        return ""
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError:
        return ""
    if not isinstance(parsed, dict):
        return ""
    explicit_due: list[str] = []
    lingering: list[str] = []
    for item in parsed.get("foreshadowing") or []:
        is_explicit, line = _classify_foreshadowing(item, chapter_number)
        if is_explicit:
            explicit_due.append(line)
        elif line:
            lingering.append(line)
    selected = (explicit_due + lingering[: max(0, 6 - len(explicit_due))])[:6]
    if not selected:
        return ""
    return "【到期/前章遗留伏笔强制提醒（请在合适场景自然推进或回收）】\n" + "\n".join(selected)


def _character_value(character: dict[str, Any], keys: tuple[str, ...]) -> str:
    profile = character.get("profile")
    sources = (character, profile) if isinstance(profile, dict) else (character,)
    for source in sources:
        for key in keys:
            value = str(source.get(key) or "").strip()
            if value:
                return value
    return ""


def _main_characters(total_outline: dict[str, Any]) -> list[dict[str, Any]]:
    characters = total_outline.get("main_characters", [])
    if not isinstance(characters, list):
        return []
    return [item for item in characters if isinstance(item, dict)]


def _alias_terms(value: object) -> list[str]:
    if isinstance(value, str) and value.strip():
        return [value.strip()]
    if isinstance(value, list):
        return [str(item).strip() for item in value if str(item).strip()]
    return []


def _character_aliases(character: dict[str, Any]) -> list[str]:
    names: list[str] = []
    primary = _character_value(character, _CHARACTER_NAME_KEYS)
    if primary:
        names.append(primary)
    profile = character.get("profile")
    sources = (character, profile) if isinstance(profile, dict) else (character,)
    for source in sources:
        for key in ("aliases", "alias", "别名", "外号", "称呼"):
            names.extend(_alias_terms(source.get(key)))
    return list(dict.fromkeys(names))


def related_character_cards(
    total_outline: dict[str, Any], related_context: Any
) -> list[dict[str, Any]]:
    """返回在当前场景、细纲或正文中被提及的完整角色卡（支持别名/外号匹配）。"""
    characters = _main_characters(total_outline)
    if not related_context:
        return []
    context_text = json.dumps(related_context, ensure_ascii=False, default=str)
    return [
        character
        for character in characters
        if any(alias in context_text for alias in _character_aliases(character))
    ]


def _global_story_rules(total_outline: dict[str, Any]) -> dict[str, Any]:
    from application.reader_entry import prose_reader_material
    total_outline = prose_reader_material(
        total_outline, enabled=total_outline.get("reader_quality_version") == 1)
    return {
        "source_title": total_outline.get("source_title", ""),
        "source_summary": total_outline.get("source_summary", ""),
        "creative_brief": total_outline.get("creative_brief", {}),
        "world_rules": total_outline.get("story_background", ""),
        "main_plot": total_outline.get("main_plot", {}),
        "writing_style": total_outline.get("writing_style", ""),
        "prompt_version": total_outline.get("prompt_version", ""),
    }


def _character_index(
    characters: list[dict[str, Any]], active_ids: set[int]
) -> str:
    lines = []
    for character in characters:
        if id(character) in active_ids:
            continue
        name = _character_value(character, _CHARACTER_NAME_KEYS) or "未命名角色"
        role = _character_value(character, _CHARACTER_ROLE_KEYS) or "未标注身份"
        lines.append(f"- {name} | {role}")
    return "\n".join(lines) or "无"


def build_story_bible(
    total_outline: dict[str, Any],
    max_chars: int = 3200,
    *,
    related_context: Any = None,
) -> str:
    """按全局规则、相关角色完整卡和其他角色索引构建正史上下文。"""
    characters = _main_characters(total_outline)
    active = related_character_cards(total_outline, related_context)
    active_text = json.dumps(active, ensure_ascii=False, indent=2) if active else "无"
    index_text = _character_index(characters, {id(item) for item in active})
    fixed_size = len(active_text) + len(index_text) + 80
    global_budget = max(400, max_chars - fixed_size)
    global_text = compact_text(
        json.dumps(_global_story_rules(total_outline), ensure_ascii=False, indent=2),
        global_budget,
        tail_ratio=0.25,
    )
    return (
        f"<全局规则>\n{global_text}\n\n"
        f"<当前场景角色卡>\n{active_text}\n\n"
        f"<其他角色索引>\n{index_text}"
    )


def compact_story_bible(story_bible: str, budget: int) -> str:
    """仅压缩全局规则，保证角色卡和角色索引不会从中间被截断。"""
    clean = str(story_bible or "").strip()
    if not clean or len(clean) <= budget:
        return clean
    sections = split_memory_sections(clean)
    active = sections.get("当前场景角色卡")
    index = sections.get("其他角色索引")
    if active is None or index is None:
        return compact_text(clean, budget, tail_ratio=0.25)
    fixed = f"<当前场景角色卡>\n{active}\n\n<其他角色索引>\n{index}"
    global_budget = max(0, budget - len(fixed) - len("<全局规则>\n\n\n"))
    global_rules = compact_text(sections.get("全局规则", ""), global_budget)
    return f"<全局规则>\n{global_rules or '无'}\n\n{fixed}"


def rolling_plan_covers(plan: Any, chapter_number: int) -> bool:
    """Return whether a rolling plan contains a beat for the requested chapter."""
    if not isinstance(plan, list):
        return False
    for beat in plan:
        if not isinstance(beat, dict):
            continue
        try:
            if int(beat.get("chapter_number", -1)) == chapter_number:
                return True
        except (TypeError, ValueError):
            continue
    return False


def normalize_chapter_contract(
    outline: dict[str, Any], chapter_number: int
) -> dict[str, Any]:
    """Fill compatibility defaults while preserving user/model supplied fields."""
    normalized = dict(outline)
    normalized["chapter_number"] = chapter_number
    normalized.setdefault("chapter_goal", "推进当前卷核心冲突")
    from application.prompts.reader_contract import normalize_reader_contract
    normalized["reader_contract"] = normalize_reader_contract(normalized, chapter_number)
    normalized.setdefault("pov_character", "")
    normalized.setdefault("dramatic_question", "本章冲突将如何改变当前局势")
    normalized.setdefault("desire", "推进当前目标")
    normalized.setdefault("obstacle", "对手或局势主动阻止目标达成")
    normalized.setdefault("tactics", ["延续既定行动", "受阻后调整策略"])
    normalized.setdefault("turn", "行动导致局势发生变化")
    normalized.setdefault("price_paid", "目标推进伴随真实代价")
    normalized.setdefault("state_delta", "人物、关系、信息或资源状态发生变化")
    normalized.setdefault("ending_mode", "decision")
    normalized.setdefault("genre_contract", {})
    normalized.setdefault("key_events", [])
    normalized.setdefault("entry_state", {})
    normalized.setdefault("exit_state", {})
    normalized.setdefault("causal_chain", [])
    normalized.setdefault("state_changes", [])
    normalized.setdefault("knowledge_boundaries", [])
    normalized.setdefault("continuity_constraints", [])
    normalized.setdefault("logic_hooks", {"callback": "无", "setup": "无"})
    normalized.setdefault("rolling_plan", [])
    normalized.setdefault("scenes", [])
    for field in (
        "key_events",
        "tactics",
        "causal_chain",
        "state_changes",
        "knowledge_boundaries",
        "continuity_constraints",
        "rolling_plan",
        "scenes",
    ):
        if not isinstance(normalized.get(field), list):
            normalized[field] = []
    for field in ("entry_state", "exit_state", "logic_hooks", "genre_contract"):
        if not isinstance(normalized.get(field), dict):
            normalized[field] = {}
    normalized["logic_hooks"].setdefault("callback", "无")
    normalized["logic_hooks"].setdefault("setup", "无")
    return normalized


def validate_chapter_contract(
    outline: dict[str, Any], chapter_number: int, *, autonomous: bool = False,
) -> list[str]:
    """Validate the minimum causal contract required before prose generation."""
    if autonomous:
        from application.creative.scenes import validate_scene_contract
        return validate_scene_contract(outline, chapter_number)
    issues: list[str] = []
    try:
        generated_number = int(outline.get("chapter_number", 0) or 0)
    except (TypeError, ValueError):
        generated_number = 0
    if generated_number != chapter_number:
        issues.append("chapter_number 与当前章节不一致")
    if not str(outline.get("chapter_goal", "")).strip():
        issues.append("chapter_goal 为空")
    if len(outline.get("key_events", []) or []) < 2:
        issues.append("key_events 少于 2 个")
    scenes = outline.get("scenes", [])
    if not isinstance(scenes, list) or not 2 <= len(scenes) <= 5:
        issues.append("scenes 数量必须为 2-5 个")
    if not outline.get("entry_state"):
        issues.append("entry_state 为空")
    if not outline.get("exit_state"):
        issues.append("exit_state 为空")
    if len(outline.get("causal_chain", []) or []) < 2:
        issues.append("causal_chain 少于 2 步")
    for field in ("dramatic_question", "desire", "obstacle", "turn", "price_paid", "state_delta"):
        if not str(outline.get(field, "")).strip():
            issues.append(f"{field} 为空")
    if len(outline.get("tactics", []) or []) < 2:
        issues.append("tactics 少于 2 个")
    if not rolling_plan_covers(outline.get("rolling_plan"), chapter_number):
        issues.append("rolling_plan 未覆盖当前章节")
    return issues
