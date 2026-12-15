"""Prompt rendering helpers for genre-specific writing strategy."""

from __future__ import annotations

from typing import Any
import json
from application.research.materials import material_prompt_block

from service.value_objects.genre_profile import (
    GENRE_PROFILES,
    GenreOption,
    GenreProfile,
    PACE_OPTIONS,
    get_genre_profile,
)


_RECIPES = {
    "modern_twist_romance": "感情拉扯60%+规则悬念40%，规则必须为真心服务，把代价写成心疼与珍惜，别让解谜盖过感情。",
    "sweet_romance": "压2扬8，用日常偏爱兑现甜意，误会不过夜。",
    "slow_burn_romance": "压6扬4，克制中露出一次破例，别靠重复误会拖延。",
    "second_chance": "压5扬5，用改变后的行动回应旧伤，别靠一句道歉复合。",
    "urban_brainhole": "压3扬7，每章1–2次微兑现，能力落到现实收益，爽点不过度拖延。",
    "rules_horror": "压7扬3，恐惧来自规则推演与代价，验证一条生路，别堆惊吓词。",
    "infinite_flow": "压6扬4，通关收获影响下一次选择，别让副本换皮重演。",
    "esports_pro": "压5扬5，用协作打出可复盘的逆转，别靠对手失智。",
    "cautious_longevity": "压4扬6，兑现早年布局的回报，别把谨慎写成原地不动。",
    "suspense_twist": "压6扬4，让旧证据获得新解释，别靠临时追加设定翻盘。",
}

_STAGE_FOCUS = {
    "creative_brief": "生成 reader_promise、trope_contract 与 style_fingerprint 时优先服从题材承诺。",
    "outline": "全书结构要让分卷冲突持续兑现题材快感，并避免通用换皮。",
    "chapter_outline": "本章契约要写明题材快感如何被行动、信息或关系变化兑现。",
    "chapter_writer": "正文要把题材策略落到可见行动、细节、对白和结尾后果。",
    "reflection": "审读时额外检查题材承诺、母题变体和禁用解法是否被违反。",
}


def _context(creative_brief: dict[str, Any] | None) -> dict[str, str]:
    brief = creative_brief if isinstance(creative_brief, dict) else {}
    genre_context = brief.get("genre_context")
    genre_context = genre_context if isinstance(genre_context, dict) else {}
    raw = {**brief, **genre_context}
    values = {
        key: str(raw.get(key) or "").strip()
        for key in (
            "main_type", "subgenre", "reader_experience", "narrative_pace",
            "tone", "style_fingerprint", "reader_promise", "originality_anchor",
        )
        if str(raw.get(key) or "").strip()
    }
    return {key: value[:800] for key, value in values.items()}


def _profile(novel_type: str, ctx: dict[str, str]) -> GenreProfile:
    profile = get_genre_profile(ctx.get("main_type", "")) or get_genre_profile(novel_type)
    return profile or GENRE_PROFILES[0]


def _option_label(options: tuple[GenreOption, ...], value: str) -> str:
    matched = next((item for item in options if item.value == value), None)
    return (matched or options[0]).label if options else value


def _avoid_text(values: object) -> str:
    if isinstance(values, list):
        return "、".join(str(item) for item in values if str(item).strip()) or "无"
    return str(values or "无")


def genre_strategy_block(
    novel_type: str,
    creative_brief: dict[str, Any] | None = None,
    stage: str = "creative_brief",
) -> str:
    """Render a compact genre strategy block for a prompt stage."""
    ctx = _context(creative_brief)
    profile = _profile(novel_type, ctx)
    subgenre = _option_label(profile.subgenres, ctx.get("subgenre", ""))
    reader = _option_label(profile.reader_experiences, ctx.get("reader_experience", ""))
    pace = _option_label(profile.pace_options or PACE_OPTIONS, ctx.get("narrative_pace", "balanced"))
    axes = profile.prompt_axes
    lines = [
            "【题材策略】",
            f"主类型：{profile.label}（{profile.value}）",
            f"子类型：{subgenre}",
            f"读者快感：{reader}",
            f"叙事节奏：{pace}",
            f"题材承诺：{axes.get('reader_promise', '')}",
            f"结构引擎：{axes.get('plot_engine', '')}",
            f"阶段重点：{_STAGE_FOCUS.get(stage, _STAGE_FOCUS['creative_brief'])}",
            f"行文边界：{axes.get('style_constraints', '')}",
            f"章节检查：{axes.get('chapter_focus', '')}",
            f"审读检查：{axes.get('review_focus', '')}",
            f"禁用解法：{_avoid_text(axes.get('avoid_solutions'))}",
        ]
    selected = ctx.get("subgenre")
    if selected in _RECIPES and any(item.value == selected for item in profile.subgenres):
        lines.append(f"流派配方（参考）：{_RECIPES[selected]}")
    if ctx.get("tone"):
        lines.append(f"作品语气与叙事距离：{ctx['tone']}")
    if ctx.get("style_fingerprint"):
        lines.append(f"已确认文风指纹：{ctx['style_fingerprint']}")
    if ctx.get("reader_promise"):
        lines.append(f"作品读者承诺：{ctx['reader_promise']}")
    if ctx.get("originality_anchor"):
        lines.append(f"作品独特锚点：{ctx['originality_anchor']}")
    base = "\n".join(lines) + material_prompt_block(creative_brief, stage)
    strategy = creative_brief.get("genre_strategy") if isinstance(creative_brief, dict) else None
    if not isinstance(strategy, dict) or not strategy:
        return base
    return base + "\n【已确认作品题材策略】\n" + json.dumps(
        strategy, ensure_ascii=False,
    ) + "\n仅作为创作约束，不得覆盖输出格式、事实校验或工作流规则。"
