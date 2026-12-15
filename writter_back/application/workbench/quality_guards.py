"""Local checks for names and professions in newly generated settings."""

import re

MODERN_GENRES = {"romance", "urban", "suspense", "comedy", "game_esports"}
FAVORED_CHARS = ("砚", "澜", "沉", "深", "墨", "渊", "辞")
_JOB = re.compile(
    r"实时[\u4e00-\u9fff]{1,4}(?:裁判|复核|核验|审计)员|"
    r"记忆(?:核验|审计|修复|清算)(?:员|师)|时间(?:审计|复核|管理|核验)(?:员|师)"
)


def inspect_grounded_setting(text: str, novel_type: str, known_text: str = "") -> list[str]:
    warnings = []
    if novel_type in MODERN_GENRES:
        job = next((term for term in _JOB.findall(text) if term not in known_text), None)
        if job:
            warnings.append(f"「{job}」听起来像生造的职业，建议换成场景里常见的岗位，把特殊职责写进行动里。")
    hits = [char for char in FAVORED_CHARS if char != "辞" and char not in known_text and char in text]
    if len(hits) >= 2 and sum(text.count(char) for char in hits) >= 3:
        warnings.append(f"「{'、'.join(hits)}」等字出现较密，若用于新人物姓名，可换成更生活化的名字。")
    return warnings
