"""离线体检。用法：uv run python scripts/romance_quality_benchmark.py 作品.txt [--json]"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

if __name__ == "__main__":
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from application.prose_polish import analyze_prose_readability
from application.workbench.quality_guards import inspect_grounded_setting

_LABELS = {
    "opening_speed": "开场速度",
    "grounded_setting": "设定与命名",
    "dialogue_health": "对话与标签",
    "prose_breath": "行文节奏",
    "romance_tone_balance": "言情用词",
    "continuity_hygiene": "标题、篇幅与收尾",
}
_NUMBER = r"第[ \t]*[\d零〇一二两三四五六七八九十百千万]+[ \t]*章"
_HEADING = re.compile(rf"^[ \t]*(?:#{{1,6}}[ \t]*)?({_NUMBER}[^\n]{{0,80}})$", re.M)
_INTERACTION = re.compile(r'“[^”\n]+”|「[^」\n]+」|"[^"\n]+"|对视|相视|碰面|迎面撞|拉住[他她]|递给[他她]|叫住[他她]|握住对方')
_MIN_WORDS, _MAX_WORDS = 2200, 7000


def _read_file(path: Path) -> list[dict]:
    text = path.read_text(encoding="utf-8-sig").strip()
    headings = list(_HEADING.finditer(text))
    if not headings:
        head, _, body = text.partition("\n")
        if head.startswith("#"):
            return [{"title": head.lstrip("# "), "content": body.strip()}]
        return [{"title": path.stem, "content": text}]
    ends = [m.start() for m in headings[1:]] + [len(text)]
    return [{"title": m[1].strip(), "content": text[m.end():end].strip()} for m, end in zip(headings, ends)]


def _file_order(path: Path) -> tuple:
    parts = re.split(r"(\d+)", path.name.casefold())
    return tuple(int(part) if part.isdecimal() else part for part in parts), path.name


def read_chapters(path: Path) -> list[dict]:
    if not path.is_dir():
        return _read_file(path)
    files = [p for p in path.iterdir() if p.is_file() and p.suffix.lower() in {".txt", ".md"}]
    return [chapter for file in sorted(files, key=_file_order) for chapter in _read_file(file)]


def _title_key(title: str) -> str:
    return re.sub(rf"^{_NUMBER}", "", title.strip()).strip(" ：:—-、.\t")


def _continuity(previous: str, title: str, text: str, words: int) -> list[str]:
    issues = []
    if title and title == previous:
        issues.append(f"与上章标题重复，给《{title}》换一个能突出本章变化的标题。")
    if not _MIN_WORDS <= words <= _MAX_WORDS:
        issues.append(f"正文 {words} 字，建议控制在 {_MIN_WORDS}–{_MAX_WORDS} 字。")
    unclosed = any(text.count(left) > text.count(right) for left, right in (('“', '”'), ('「', '」')))
    if not text.rstrip().endswith(tuple('。！？….!?」』”"）)')) or unclosed or text.count('"') % 2:
        issues.append("章尾疑似截断，请补全末句并检查引号。")
    return issues


def _chapter_issues(text: str, genre: str, metrics: dict) -> dict[str, list[str]]:
    issues = {key: [] for key in _LABELS}
    issues["grounded_setting"] = inspect_grounded_setting(text, genre)
    dialogue = issues["dialogue_health"]
    ratio = metrics["dialogue_ratio"]
    if genre == "romance" and not 25 <= ratio <= 55:
        direction = "增加直接对手戏" if ratio < 25 else "穿插动作与情绪反应"
        dialogue.append(f"对话占比 {ratio}%，建议{direction}，目标 25–55%。")
    if metrics["tags_dense"]:
        dialogue.append("对话标签超过 45%，尝试用前置动作代替“说道”等标签。")
    prose = issues["prose_breath"]
    prose.extend(metrics["rhythm_warnings"])
    if metrics["cliche_hits"]:
        phrases = "、".join(hit["phrase"] for hit in metrics["cliche_hits"][:4])
        prose.append(f"高频 AI 套话偏多，建议改写“{phrases}”。")
    if metrics["cold_dense"]:
        issues["romance_tone_balance"].append("事务/调查词汇超过每千字 6 次，建议把重心收回人物情绪与关系互动。")
    return issues


def _measurements(index: int, title: str, metrics: dict) -> dict:
    return {
        "chapter": index, "title": title, "word_count": metrics["word_count"],
        "dialogue_ratio": metrics["dialogue_ratio"], "dialogue_count": metrics["dialogue_count"],
        "said_tag_ratio": round(100 * metrics["tagged_dialogues"] / max(1, metrics["dialogue_count"]), 1),
        "cold_terms_per_1000": round(1000 * metrics["cold_hits"] / max(1, metrics["word_count"]), 2),
        "cliche_total": metrics["cliche_total"],
    }


def evaluate_chapters(chapters: list[dict], novel_type: str = "romance") -> dict:
    """Evaluate ordered title/content pairs without filesystem, model or network access."""
    results = {key: {"label": label, "issues": []} for key, label in _LABELS.items()}
    rows = []
    previous = ""
    if not chapters:
        results["continuity_hygiene"]["issues"].append("未读取到章节，请检查输入文件。")
    for index, chapter in enumerate(chapters, 1):
        text = str(chapter.get("content") or "").strip()
        title = str(chapter.get("title") or "").strip()
        metrics = analyze_prose_readability(text, novel_type)
        rows.append(_measurements(index, title, metrics))
        issues = _chapter_issues(text, novel_type, metrics)
        if index == 1:
            start = _INTERACTION.search(re.sub(r"\s+", "", text))
            if not start or start.start() >= 500:
                issues["opening_speed"].append("前 500 字未识别到对白或互动，请提前安排人物碰面。")
        key = _title_key(title) or title
        issues["continuity_hygiene"] = _continuity(previous, key, text, metrics["word_count"])
        previous = key
        for name, messages in issues.items():
            results[name]["issues"].extend(f"第{index}章：{message}" for message in messages)
    improvements = []
    for result in results.values():
        result["passed"] = not result["issues"]
        improvements.extend(result["issues"])
    return {"passed": not improvements, "novel_type": novel_type, "chapters": rows,
            "dimensions": results, "improvements": improvements}


def _report(result: dict) -> str:
    status = "合格" if result["passed"] else "待改进"
    lines = [f"网文离线体检 · {len(result['chapters'])} 章 · {status}"]
    for dimension in result["dimensions"].values():
        lines.append(f"{'通过' if dimension['passed'] else '待改进'}  {dimension['label']}")
    for row in result["chapters"]:
        lines.append(f"{row['title'] or '无标题'}  {row['word_count']} 字  对话 {row['dialogue_ratio']}%  "
                     f"对话标签 {row['said_tag_ratio']}%  事务词 {row['cold_terms_per_1000']} 次/千字")
    lines.extend(f"- {item}" for item in result["improvements"])
    return "\n".join(lines)


def main() -> int:
    parser = argparse.ArgumentParser(description="离线检查网文六项指标，合格返回 0，待改进返回 1。")
    parser.add_argument("path", type=Path, help="UTF-8 文本或含 .md/.txt 章节的目录")
    parser.add_argument("--json", action="store_true", help="输出 JSON 报告")
    args = parser.parse_args()
    try:
        result = evaluate_chapters(read_chapters(args.path))
    except (OSError, UnicodeError) as error:
        parser.error(f"读取失败：{error}")
    print(json.dumps(result, ensure_ascii=False, indent=2) if args.json else _report(result))
    return 0 if result["passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
