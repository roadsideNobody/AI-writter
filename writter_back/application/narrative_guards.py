"""Character dynamic arc, trope anti-repetition, and story-phase convergence guards."""

from __future__ import annotations

import json
from collections import Counter
from typing import Any

from application.continuity import extract_story_state
from application.prompts.template_loader import render_prompt


def _parse_state(raw_or_memory: str) -> dict[str, Any]:
    raw = extract_story_state(raw_or_memory) or str(raw_or_memory or "").strip()
    if not raw:
        return {}
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError:
        return {}
    return parsed if isinstance(parsed, dict) else {}


_GOLDEN_THREE = {"romance": "chapter/golden_three_romance_ch{number}_v1.txt"}


def golden_three_guidance_block(novel_type: str, chapter_number: int) -> str:
    template = _GOLDEN_THREE.get(novel_type)
    if not template or chapter_number not in (1, 2, 3):
        return ""
    return render_prompt(template.format(number=chapter_number), include_active_rules=False).strip()


def romance_relationship_block(raw_or_memory: str, novel_type: str) -> str:
    if novel_type != "romance":
        return ""
    state = _parse_state(raw_or_memory).get("relationship_state")
    if not isinstance(state, dict):
        return ""
    fields = {"stage": "关系阶段", "tension_source": "拉扯", "last_warm_moment": "上次心动", "unspoken_feelings": "未说出口"}
    parts = []
    for key, label in fields.items():
        value = state.get(key)
        if isinstance(value, str) and value.strip():
            parts.append(f"{label}={value.strip()[:80]}")
    if not parts:
        return ""
    return "【当前感情温度与关系进度】\n" + "｜".join(parts) + "\n顺着当前关系阶段推进，严禁失忆退回冷漠初见，避免复读上次心动的同款发糖套路。"


STRANDS = ("quest", "fire", "constellation")


def strand_history(state: dict) -> list[dict]:
    values = state.get("strand_history") if isinstance(state, dict) else None
    if not isinstance(values, list):
        return []
    records = {row["chapter"]: row["strand"] for row in values if isinstance(row, dict)
               and type(row.get("chapter")) is int and row["chapter"] > 0 and row.get("strand") in STRANDS}
    return [{"chapter": n, "strand": records[n]} for n in sorted(records)[-10:]]


def record_chapter_strand(previous: str, generated: dict, chapter: int) -> None:
    history = [item for item in strand_history(_parse_state(previous)) if item["chapter"] < chapter]
    current = generated.get("chapter_strand")
    if current not in STRANDS:
        current = next((r["strand"] for r in strand_history(generated) if r["chapter"] == chapter), None)
    if current in STRANDS:
        generated["chapter_strand"] = current
        history.append({"chapter": chapter, "strand": current})
    else:
        generated.pop("chapter_strand", None)
    generated["strand_history"] = history[-10:]


def strand_balance_hint(story_state: dict, novel_type: str) -> str:
    history = strand_history(story_state)
    if not history:
        return ""
    expected = story_state.get("updated_through_chapter") or history[-1]["chapter"]
    romance = novel_type == "romance"
    count = 0
    for item in reversed(history):
        if item["chapter"] != expected or item["strand"] == "fire":
            break
        if not romance and item["strand"] != "quest":
            break
        count += 1
        expected -= 1
    if romance and count >= 2:
        return f"最近已连续 {count} 章偏重外部事件，本章可安排一段感情升温或贴近人心的互动。"
    if not romance and count >= 5:
        return f"最近已连续 {count} 章纯主线推进，本章可穿插人物羁绊或世界观余韵调剂节奏。"
    return ""


def _format_relationship_brief(raw_rels: Any) -> str:
    if isinstance(raw_rels, dict):
        pairs = [f"{k}:{v}" for k, v in list(raw_rels.items())[:3] if k and v]
        return "、".join(pairs)
    if isinstance(raw_rels, list):
        items = [str(item).strip() for item in raw_rels[:3] if str(item).strip()]
        return "、".join(items)
    return ""


def _character_arc_line(char: dict[str, Any], chapter_number: int) -> str:
    name = str(char.get("name") or "").strip()
    if not name:
        return ""
    parts: list[str] = []
    if char.get("arc_stage"):
        parts.append(f"阶段={str(char['arc_stage'])[:40]}")
    if char.get("core_belief"):
        parts.append(f"执念={str(char['core_belief'])[:45]}")
    rel_text = _format_relationship_brief(char.get("relationships"))
    if rel_text:
        parts.append(f"关系={rel_text[:60]}")
    last_shift = char.get("last_shift_chapter")
    if isinstance(last_shift, int) and chapter_number - last_shift >= 3:
        gap = chapter_number - last_shift
        parts.append(f"【弧光停滞已{gap}章：本章须通过冲突推动其立场/关系/筹码至少1处不可逆偏移】")
    return f"- {name}：" + "｜".join(parts) if parts else ""


def character_arc_guidance_block(raw_or_memory: str, chapter_number: int) -> str:
    """Build dynamic character arc summary and stagnation warnings from S-layer state."""
    parsed = _parse_state(raw_or_memory)
    characters = parsed.get("characters") or []
    lines = [
        line
        for char in characters[:8]
        if isinstance(char, dict) and (line := _character_arc_line(char, chapter_number))
    ]
    if not lines:
        return ""
    return "【角色动态弧光与僵化预警（严禁人物原地踏步或反派沦为工具人）】\n" + "\n".join(lines)


def _collect_pattern_values(patterns: list[dict[str, Any]], key: str) -> list[str]:
    values: list[str] = []
    for item in patterns:
        raw = item.get(key)
        if isinstance(raw, str) and raw.strip():
            values.append(raw.strip())
        elif isinstance(raw, list):
            values.extend(str(v).strip() for v in raw if str(v).strip())
    return values


def _blocked_values(patterns: list[dict[str, Any]], key: str) -> list[str]:
    values = _collect_pattern_values(patterns, key)
    counts = Counter(values)
    last_val = patterns[-1].get(key) if patterns else None
    last_items = (
        [last_val.strip()] if isinstance(last_val, str) and last_val.strip()
        else [str(v).strip() for v in last_val if str(v).strip()] if isinstance(last_val, list)
        else []
    )
    flagged = [val for val, cnt in counts.items() if cnt >= 2]
    for item in last_items:
        if item not in flagged:
            flagged.append(item)
    return flagged[:4]


def recent_tropes_guard_block(raw_or_memory: str) -> str:
    """Build an anti-repetition blacklist from the recent 6 chapters' narrative patterns."""
    parsed = _parse_state(raw_or_memory)
    raw_patterns = parsed.get("recent_narrative_patterns") or []
    patterns = [item for item in raw_patterns[-6:] if isinstance(item, dict)]
    if not patterns:
        return ""
    fields = (
        ("opening_type", "开场切入"),
        ("conflict_method", "冲突手法"),
        ("resolution_method", "破局方式"),
        ("ending_mode", "章尾钩子"),
        ("motifs", "高频意象"),
    )
    lines: list[str] = []
    for key, label in fields:
        blocked = _blocked_values(patterns, key)
        if blocked:
            lines.append(f"- 避免复用【{label}】：{' / '.join(blocked)}")
    if not lines:
        return ""
    return (
        f"【近 {len(patterns)} 章已用桥段避重黑名单（本章请换新场景动作、新破局手段与新收尾节奏）】\n"
        + "\n".join(lines)
    )


def _format_ending_contract(ending_contract: Any) -> str:
    if not ending_contract:
        return ""
    if isinstance(ending_contract, str):
        return ending_contract.strip()[:260]
    if isinstance(ending_contract, dict):
        return json.dumps(ending_contract, ensure_ascii=False)[:260]
    return str(ending_contract)[:260]


def story_phase_guidance_block(
    story_phase: str,
    chapter_number: int,
    total_chapters: int = 0,
    ending_contract: Any = None,
    *, novel_type: str = "",
) -> str:
    """Return concrete pacing and ending-convergence rules for the active story phase."""
    phase = story_phase if story_phase in ("expanding", "converging", "finale") else "expanding"
    progress = f"第 {chapter_number} 章" + (f" / 计划共 {total_chapters} 章" if total_chapters > 0 else "")
    contract = _format_ending_contract(ending_contract)
    contract_line = f"\n- 全书结局契约：{contract}" if contract else ""
    if novel_type == "romance":
        return render_prompt(
            f"chapter/romance_phase_{phase}_v1.txt", include_active_rules=False,
            progress=progress, contract_line=contract_line,
        ).strip()
    if phase == "converging":
        return (
            f"【当前阶段：收网期（{progress}）】\n"
            "- 禁止引入全新未铺垫角色或另开无关副本；允许基于已存在人物与伏笔制造终局反转与压力升级。\n"
            "- 本章集中推动并自然回收 1-2 条已勾选主线伏笔，通过行动与对白揭晓，严禁反派独白打包汇报。"
            f"{contract_line}"
        )
    if phase == "finale":
        return (
            f"【当前阶段：大结局终章（{progress}）】\n"
            "- 本章必须完成核心主线兑现、主角执念落地与主要对手的对等收束。\n"
            "- 关闭常规断章悬崖要求：章尾不得强行抛出新悬念或新反派，改为情绪释放、命运落定与余韵收官。"
            f"{contract_line}"
        )
    return (
        f"【当前阶段：连载推进期（{progress}）】\n"
        "- 保持高密度人际冲突、主动施压与局面递进，未指定章尾偏好时，切在动态悬崖边保持追更欲望。"
    )


def _foreshadowing_line(item: dict[str, Any], chapter_number: int, *, forced: bool = False) -> str:
    desc = str(item.get("description") or "").strip()
    if not desc:
        return ""
    intro = item.get("introduced_chapter", "?")
    target = item.get("target_chapter")
    priority = "主线" if item.get("priority") == "major" else "线索"
    if forced:
        return f"- [作者指定本章必推进｜{priority}｜第{intro}章埋设] {desc}"
    if isinstance(target, int) and target - chapter_number <= 2:
        return f"- [{priority}临期｜第{intro}章埋设→第{target}章] {desc}"
    if target is None and isinstance(intro, int) and intro < chapter_number:
        return f"- [{priority}遗留｜第{intro}章埋设] {desc}"
    return ""


def selected_foreshadowing_block(
    raw_or_memory: str,
    chapter_number: int,
    selected_ids: list[str] | None = None,
) -> str:
    """Surface author-picked foreshadowings first, then due major/open clues (skipping ignored)."""
    parsed = _parse_state(raw_or_memory)
    items = [item for item in (parsed.get("foreshadowing") or []) if isinstance(item, dict)]
    picked_set = {str(fid).strip() for fid in (selected_ids or []) if str(fid).strip()}
    forced: list[str] = []
    due_major: list[str] = []
    due_other: list[str] = []
    for item in items:
        if item.get("status", "open") != "open":
            continue
        fid = str(item.get("id") or "").strip()
        if fid and fid in picked_set:
            if line := _foreshadowing_line(item, chapter_number, forced=True):
                forced.append(line)
            continue
        if line := _foreshadowing_line(item, chapter_number):
            (due_major if item.get("priority") == "major" else due_other).append(line)
    chosen = (forced + due_major + due_other)[:6]
    if not chosen:
        return ""
    return "【待推进/回收伏笔（单章建议自然落地 1-2 条，通过行动与对白揭晓）】\n" + "\n".join(chosen)
