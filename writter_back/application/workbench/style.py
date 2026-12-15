"""Keep voice references separate from canonical story facts."""

from application.prompts.template_loader import render_prompt
from application.workbench.contracts import StyleProfileInput, WorkbenchConflict
from service.value_objects.genre_profile import get_genre_profile


def read_profile(brief: dict) -> StyleProfileInput:
    genre = brief.get("genre_context")
    genre = genre if isinstance(genre, dict) else {}
    rules = brief.get("style_rules")
    return StyleProfileInput(
        style_rules=[line for line in rules if isinstance(line, str)] if isinstance(rules, list) else [],
        style_sample=str(brief.get("style_sample") or ""),
        subgenre=str(genre.get("subgenre") or brief.get("subgenre") or "")[:80],
        narrative_pace=str(genre.get("narrative_pace") or brief.get("narrative_pace") or "balanced")[:80],
    )


def merge_profile(brief: dict, novel_type: str, command: StyleProfileInput) -> dict:
    changes = command.model_dump(exclude_unset=True)
    genre = brief.get("genre_context")
    genre = dict(genre) if isinstance(genre, dict) else {}
    if not changes.keys() & {"subgenre", "narrative_pace"}:
        return {**brief, **changes}
    profile = get_genre_profile(novel_type)
    for key, options in (("subgenre", "subgenres"), ("narrative_pace", "pace_options")):
        if key not in changes:
            continue
        value = changes.pop(key)
        if value and value != genre.get(key) and value not in {item.value for item in getattr(profile, options, ())}:
            raise WorkbenchConflict("请选择本作题材下的流派和节奏")
        genre[key] = value
        genre["main_type"] = novel_type
        changes["genre_context"] = genre
    return {**brief, **changes}


def style_anchor(brief: dict | None) -> str:
    profile = read_profile(brief or {})
    if not profile.style_rules and not profile.style_sample:
        return ""
    return render_prompt(
        "chapter/workbench_style_anchor_v1.txt", include_active_rules=False,
        style_rules="\n".join(f"- {line}" for line in profile.style_rules) or "无",
        style_sample=profile.style_sample or "无样章",
    )
