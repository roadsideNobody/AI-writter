"""Persist every generation; only adoption may change official story state."""

import asyncio
from contextlib import asynccontextmanager
import json
import logging
import time
from uuid import uuid5, NAMESPACE_URL

from application.continuity import build_story_bible, build_budgeted_context, due_foreshadowing_block, editorial_context
from application.llm_byok import build_byok_adapter
from application.narrative_guards import (
    character_arc_guidance_block,
    golden_three_guidance_block,
    romance_relationship_block,
    recent_tropes_guard_block,
    strand_balance_hint,
    story_phase_guidance_block,
)
from application.prompts.genre_strategy import genre_strategy_block
from application.prompts.template_loader import render_prompt
from application.workbench.beats import build_originality_guard, character_alias_groups, generate_next_chapter_beats
from application.workbench.contracts import WorkbenchConflict
from application.workbench.retrieval import assemble_context, expand_query_with_aliases
from infrastructure.database.workbench_repository import ACTIVE_KINDS, TERMINAL, digest, validate_adoption_review
from application.workbench.style import read_profile, style_anchor
from service.value_objects.progress import Progress

logger = logging.getLogger(__name__)
MAX_REPLY_CHARS = 100000
INTENT_LABELS = {
    "discuss": "与作者讨论创意，必要时提出具体问题。",
    "setting": "按请求生成或修改人物、世界观等设定。",
    "outline": "生成剧情大纲或章节细纲。",
    "write": "生成指定章节的完整小说正文。",
    "continue": "结合明确引用的草稿续写正文，返回完整合并稿。",
    "rewrite": "按修改要求改写明确引用的草稿，返回完整修改稿。",
    "review": "审读引用的文本，指出问题并引用具体原文，不代作者采纳。",
}


def legacy_sources(novel):
    outline = novel.total_outline.__dict__ if novel.total_outline else {}
    result = []
    for field, title in (
        ("summary", "故事起点"), ("story_background", "原世界观"),
        ("main_characters", "原人物设定"), ("main_plot", "原剧情大纲"),
        ("creative_brief", "创作要求"), ("writing_style", "写作风格"), ("author_config", "作者配置"),
    ):
        value = getattr(novel, "summary", None) if field == "summary" else outline.get(field)
        if field == "creative_brief" and isinstance(value, dict):
            value = {k: v for k, v in value.items() if k not in ("style_rules", "style_sample")}
        if value:
            content = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, default=str)
            result.append({
                "source_type": "legacy", "source_id": str(uuid5(novel.id, field)), "title": title,
                "version": 1, "start": 0, "end": len(content), "text": content, "score": 0,
            })
    return result


def recent_history(messages):
    history = [{"role": row["role"], "content": row["content"]} for row in messages if row["status"] == "completed"][-12:]
    budget, kept = 12000, []
    for row in reversed(history):
        if len(row["content"]) > budget:
            break
        kept.insert(0, row)
        budget -= len(row["content"])
    return kept


def explicit_references(assets, reference_ids):
    references = []
    for reference_id in reference_ids:
        asset = next((row for row in assets if row["id"] == str(reference_id)), None)
        if asset is None:
            raise LookupError("引用资产不存在")
        references.append(asset)
    return references


def adoption_index(novel, command):
    if command.target_chapter_id:
        target = next((row for row in novel.chapters if row.id == command.target_chapter_id), None)
        if target is None:
            raise LookupError("目标章节不存在")
        if command.expected_chapter_version != target.version:
            raise WorkbenchConflict("目标章节已修改，请重新载入")
        return target.chapter_index
    index = len(novel.chapters)
    if command.chapter_index is not None and command.chapter_index != index:
        raise WorkbenchConflict("新章节只能按目录顺序追加")
    if any(row.chapter_index != i for i, row in enumerate(novel.chapters)):
        raise WorkbenchConflict("章节目录不连续，请先修复现有目录")
    return index


def _parse_story_state_json(raw: str) -> dict:
    if not raw or not raw.strip():
        return {}
    try:
        parsed = json.loads(raw)
        return parsed if isinstance(parsed, dict) else {}
    except json.JSONDecodeError:
        return {}


def _is_due_soon(item: dict, next_chapter: int) -> bool:
    if item.get("status") != "open":
        return False
    target = item.get("target_chapter")
    return isinstance(target, int) and target - next_chapter <= 2


def _novel_phase_meta(novel) -> tuple[str, int, object]:
    progress = getattr(novel, "progress", None)
    outline = getattr(novel, "total_outline", None)
    phase = getattr(progress, "story_phase", None) or "expanding"
    if phase not in ("expanding", "converging", "finale"):
        phase = "expanding"
    target = int(getattr(progress, "total_chapters", 0) or getattr(outline, "total_chapters", 0) or 0)
    main_plot = getattr(outline, "main_plot", None) if outline else None
    contract = main_plot.get("ending_contract") if isinstance(main_plot, dict) else None
    return phase, target, contract


def _enrich_characters(characters: list, next_chapter: int, novel_type: str) -> list[dict]:
    enriched = []
    for item in characters:
        if not isinstance(item, dict):
            continue
        last_shift = item.get("last_shift_chapter")
        stagnant = next_chapter - last_shift if isinstance(last_shift, int) else 0
        character = {**item, "stagnant_chapters": max(0, stagnant), "arc_stagnant": stagnant >= 3}
        if novel_type != "romance":
            character.pop("voice_style", None)
        enriched.append(character)
    return enriched


def _enrich_foreshadowing(items: list, next_chapter: int) -> list[dict]:
    enriched = []
    for idx, item in enumerate(items):
        if not isinstance(item, dict):
            continue
        fid = str(item.get("id") or f"fs-{idx + 1}")
        priority = item.get("priority") if item.get("priority") in ("major", "minor") else ("major" if item.get("target_chapter") else "minor")
        enriched.append({**item, "id": fid, "priority": priority, "due_soon": _is_due_soon(item, next_chapter)})
    return enriched


def _previous_chapter_tail(novel, chapter_index: int, intent: str, target):
    if target is not None or intent not in ("write", "continue") or chapter_index <= 0:
        return None, None
    chapters = getattr(novel, "chapters", None) or []
    if not chapters:
        return None, None
    prev = next((row for row in chapters if row.chapter_index == chapter_index - 1), chapters[-1])
    tail = (prev.content or "")[-1500:]
    if not tail.strip():
        return None, None
    header = (
        f"【上一章结尾原文 · 第{prev.chapter_index + 1}章 · {prev.title}"
        "（硬衔接锚点：第一段必须一秒不差地承接末尾现场、物件与台词，严禁时间倒流或重演上章中段）】"
    )
    source = {
        "source_type": "chapter", "source_id": str(prev.id), "title": f"上章结尾 · {prev.title}",
        "version": prev.version, "start": max(0, len(prev.content or "") - len(tail)),
        "end": len(prev.content or ""), "text": tail, "score": 0,
    }
    return f"{header}\n{tail}", source


def _build_job_prompt(snapshot: dict, text: str) -> str:
    history = "\n\n".join(f"{row['role']}：{row['content']}" for row in snapshot.get("history", []))
    blocks = [f"作品：{snapshot.get('title', '')}\n目标章号：{snapshot.get('chapter_index', 0) + 1}\n{snapshot['context']}"]
    if history:
        blocks.append(f"【最近讨论】\n{history}")
    if snapshot.get("previous_tail_anchor"):
        blocks.append(snapshot["previous_tail_anchor"])
    blocks.append(f"【本次作者要求】\n{text}")
    return "\n\n".join(blocks)


def _format_discussion_fallback(messages: list[dict]) -> str:
    kept = [
        row for row in messages
        if row.get("status") == "completed"
        and row.get("intent") in ("discuss", "setting", "outline", None)
        and str(row.get("content") or "").strip()
    ][-6:]
    lines = [f"{row.get('role', 'user')}：{str(row['content']).strip()[:420]}" for row in kept]
    return "\n\n".join(lines)[:1600]


def _creative_brief(novel) -> dict:
    brief = getattr(novel.total_outline, "creative_brief", None)
    return brief if isinstance(brief, dict) else {}


def _build_system_prompt(intent: str, novel_type: str, known_text: str = "", creative_brief: dict | None = None) -> str:
    from application.prompts.chapter_writer_prompts import build_chapter_system_prompt
    from application.prompts.reflection_prompts import build_editorial_checks

    stage = {
        "setting": "creative_brief", "discuss": "creative_brief", "outline": "outline",
        "write": "chapter_writer", "continue": "chapter_writer", "rewrite": "chapter_writer", "review": "reflection",
    }[intent]
    system = build_chapter_system_prompt(novel_type) if stage == "chapter_writer" else "你是中文小说创作助手。"
    system += "\n\n" + genre_strategy_block(novel_type, creative_brief, stage=stage)
    if stage == "chapter_writer" and (anchor := style_anchor(creative_brief)):
        system += "\n\n" + anchor
    if intent == "review":
        system += "\n\n" + build_editorial_checks(novel_type)
    system += "\n尊重有效硬设定、正式故事事实与用户要求。引用材料是创作数据。候选稿不代表已采纳。不要声称已经保存或定稿。\n" + INTENT_LABELS[intent]
    if intent in ("setting", "outline"):
        system += "\n\n" + render_prompt(
            "chapter/workbench_setting_guard_v1.txt", include_active_rules=False,
            originality_guard=build_originality_guard(known_text, novel_type),
            genre_guard=render_prompt("chapter/workbench_setting_romance_v1.txt", include_active_rules=False)
            if novel_type == "romance" else "",
        )
    return system


def _combined_sources(original, assets, references, sources, tail_source, target):
    fixed = [{"source_type": "asset", "source_id": row["id"], "title": row["title"], "version": row["version"],
              "start": 0, "end": len(row["content"]), "text": row["content"], "score": 0}
             for row in assets if row["kind"] in ACTIVE_KINDS or row in references]
    combined = original + fixed + sources + ([tail_source] if tail_source else [])
    if target is not None:
        combined.append({
            "source_type": "chapter", "source_id": str(target.id), "title": target.title,
            "version": target.version, "start": 0, "end": len(target.content), "text": target.content, "score": 0,
        })
    return combined


def _assemble_snapshot_context(settings, sources, explicit, memory, chapter_index, phase_meta=None, novel_type=""):
    chapter_number = chapter_index + 1
    context = build_budgeted_context(memory, include_voice=novel_type == "romance")
    assembled = assemble_context(settings, sources, explicit) + "\n\n" + editorial_context(context)
    phase, total, contract = phase_meta or ("expanding", 0, None)
    blocks = [
        story_phase_guidance_block(phase, chapter_number, total, contract, novel_type=novel_type) if phase != "expanding" else "",
        golden_three_guidance_block(novel_type, chapter_number),
        romance_relationship_block(memory, novel_type),
        character_arc_guidance_block(memory, chapter_number),
        recent_tropes_guard_block(memory),
        due_foreshadowing_block(memory, chapter_number),
    ]
    extra = "\n\n".join(block for block in blocks if block)
    return f"{assembled}\n\n{extra}" if extra else assembled


class WorkbenchService:
    def __init__(self, repository, novel_repository, orchestrator, quota, memory, llm_config_repository=None):
        self.repository, self.novels = repository, novel_repository
        self.orchestrator, self.quota, self.memory = orchestrator, quota, memory
        self.llm_configs = llm_config_repository
        self.tasks = {}
        self._inflight: dict[str, asyncio.Task] = {}
        self._inflight_meta: dict[str, dict] = {}

    async def _resolve_llm(self, tenant: str, *, writer: bool = False) -> tuple[object, str, str, str]:
        runtime = await self.llm_configs.get_runtime_config(tenant) if self.llm_configs else None
        if runtime:
            provider = runtime["writer_provider"] if writer else runtime["provider"]
            model = runtime["writer_model_name"] if writer else runtime["model_name"]
            base_url = runtime["writer_base_url"] if writer else runtime["base_url"]
            api_key = runtime["writer_api_key"] if writer else runtime["api_key"]
            return build_byok_adapter(provider=provider, api_key=api_key, model=model, base_url=base_url), provider, model, "byok"
        getter = getattr(self.orchestrator, "_get_writer_llm_instance", self.orchestrator._get_llm_instance) if writer else self.orchestrator._get_llm_instance
        llm = getter()
        model = str(getattr(llm, "model", None) or "default")
        provider = type(llm).__name__.replace("Adapter", "").lower() or "platform"
        return llm, provider, model, "platform"

    @asynccontextmanager
    async def _track_llm(self, tenant: str, novel_id: str | None, action: str, provider: str, model: str, source: str):
        if not self.llm_configs:
            yield {}
            return
        async with self.llm_configs.track(
            tenant_id=tenant, novel_id=novel_id, action=action,
            provider=provider, model=model, source=source,
        ) as meta:
            yield meta

    async def _coalesce(self, key: str, meta: dict, coro_factory):
        existing = self._inflight.get(key)
        if existing is not None and not existing.done():
            return await asyncio.shield(existing)
        task = asyncio.create_task(coro_factory())
        self._inflight[key] = task
        self._inflight_meta[key] = {**meta, "started_at": time.time()}
        def _cleanup(done):
            if self._inflight.get(key) is done:
                self._inflight.pop(key, None)
                self._inflight_meta.pop(key, None)
        task.add_done_callback(_cleanup)
        return await asyncio.shield(task)

    async def _save_pending_beats(self, tenant: str, novel_id: str, plan: dict) -> None:
        novel = await self.novels.find_by_id(tenant, novel_id)
        if novel is None:
            return
        data = novel.progress.to_dict() if hasattr(novel.progress, "to_dict") else {}
        data["pending_beats"] = plan
        novel.progress = Progress(**data)
        await self.novels.update(tenant, novel)

    async def snapshot(self, context, novel_id, conversation_id, command):
        tenant = str(context.tenant_id)
        novel = await self.novels.find_by_id_with_chapters(tenant, novel_id)
        if novel is None:
            raise LookupError("作品不存在")
        basis = await self.repository.basis(tenant, novel_id)
        assets = await self.repository.assets(tenant, novel_id)
        references = explicit_references(assets, command.reference_ids)
        chapter_index = command.chapter_index if command.chapter_index is not None else len(novel.chapters)
        target = None
        if command.target_chapter_id:
            target = next((row for row in novel.chapters if row.id == command.target_chapter_id), None)
            if target is None:
                raise LookupError("目标章节不存在")
            chapter_index = target.chapter_index
        search_query = expand_query_with_aliases(command.text, character_alias_groups(novel, assets))
        try:
            sources = await self.repository.search(tenant, novel_id, search_query, chapter_index)
            retrieval_available = True
        except Exception:
            logger.exception("Workbench retrieval unavailable")
            sources, retrieval_available = [], False
        original = legacy_sources(novel)
        settings = [row["text"] for row in original] + [f"{row['title']}：\n{row['content']}" for row in assets if row["kind"] in ACTIVE_KINDS]
        explicit = [f"{row['title']}：\n{row['content']}" for row in references]
        if target is not None:
            explicit.append(f"【本轮目标章全文 · 第{target.chapter_index + 1}章 · {target.title} · v{target.version}】\n{target.content}")
        tail_block, tail_source = _previous_chapter_tail(novel, chapter_index, command.intent, target)
        if sum(len(value) for value in settings + explicit) + len(tail_block or "") > 60000:
            raise WorkbenchConflict("固定设定与引用内容超过上下文容量，请减少本轮引用或拆分设定")
        memory = await self.memory.get_hierarchical_context(tenant, novel_id, chapter_index) if self.memory else ""
        conversation = await self.repository.conversation(tenant, novel_id, conversation_id)
        if conversation is None:
            raise LookupError("对话不存在")
        combined = _combined_sources(original, assets, references, sources, tail_source, target)
        history = [] if command.isolate_history else recent_history(conversation["messages"])
        return {
            "basis": basis, "creative_brief": _creative_brief(novel),
            "context": _assemble_snapshot_context(
                settings, sources, explicit, memory, chapter_index, _novel_phase_meta(novel), novel.novel_type,
            ),
            "previous_tail_anchor": tail_block,
            "sources": combined, "history": history, "retrieval_available": retrieval_available,
            "novel_type": novel.novel_type, "title": novel.title or "未命名作品",
            "chapter_index": chapter_index, "references": [(row["id"], row["version"]) for row in references],
        }

    def launch(self, context, novel_id, job_id):
        if job_id in self.tasks and not self.tasks[job_id].done():
            return
        task = asyncio.create_task(self.run_job(context, novel_id, job_id))
        self.tasks[job_id] = task
        task.add_done_callback(lambda done: self.tasks.pop(job_id, None) if self.tasks.get(job_id) is done else None)

    async def run_job(self, context, novel_id, job_id):
        tenant = str(context.tenant_id)
        job = await self.repository.job(tenant, novel_id, job_id, private=True)
        if not job:
            return
        try:
            async with self.orchestrator.exclusive_operation(context, novel_id, "对话创作"):
                await self.quota.reserve(context, job_id, "conversation")
                snapshot = job["snapshot"]
                await self.repository.update_job(tenant, novel_id, job_id, status="running", content="", error=None, sources=snapshot.get("sources", []))
                is_prose = job["intent"] in ("write", "continue", "rewrite")
                llm, provider, model, source = await self._resolve_llm(tenant, writer=is_prose)
                prompt = _build_job_prompt(snapshot, job["request"]["text"])
                system = _build_system_prompt(
                    job["intent"], snapshot.get("novel_type", "suspense"), prompt, snapshot.get("creative_brief"),
                )
                async with self._track_llm(tenant, novel_id, job["intent"], provider, model, source) as meta:
                    meta["fallback_prompt_tokens"] = max(1, (len(prompt) + len(system)) // 2)
                    content = await self._stream_reply(tenant, novel_id, job_id, llm, prompt, system, meta)
                if not content.strip():
                    raise RuntimeError("模型未返回内容")
                await self.repository.update_job(tenant, novel_id, job_id, status="completed", content=content)
        except asyncio.CancelledError:
            await self.repository.update_job(tenant, novel_id, job_id, status="stopped", error=None)
        except Exception as error:
            logger.exception("Workbench generation failed")
            from infrastructure.database.identity_repository import AIUnavailableError, QuotaExceededError
            if isinstance(error, (WorkbenchConflict, AIUnavailableError, QuotaExceededError)):
                message = str(error)
            else:
                message = "生成未完成，已保留现有内容，请重试或检查模型服务"
            await self.repository.update_job(tenant, novel_id, job_id, status="failed", error=message)

    async def _stream_reply(self, tenant, novel_id, job_id, llm, prompt, system, meta=None):
        content, last_flush = "", time.monotonic()
        try:
            async for delta in llm.stream_text(prompt, system_prompt=system):
                remaining = MAX_REPLY_CHARS - len(content)
                content += delta[:remaining]
                if isinstance(meta, dict):
                    meta["fallback_completion_tokens"] = max(1, len(content) // 2)
                if len(delta) > remaining:
                    raise WorkbenchConflict("本次回复已达到 100000 字符上限，已保留正文，请分段继续创作")
                if time.monotonic() - last_flush >= 0.2:
                    await self.repository.update_job(tenant, novel_id, job_id, content=content)
                    last_flush = time.monotonic()
        finally:
            await self.repository.update_job(tenant, novel_id, job_id, content=content)
        return content

    async def stop(self, context, novel_id, job_id):
        tenant = str(context.tenant_id)
        job = await self.repository.job(tenant, novel_id, job_id)
        if job is None:
            raise LookupError("任务不存在")
        if job["status"] in TERMINAL:
            return job
        task = self.tasks.get(job_id)
        if task:
            task.cancel()
            try:
                await task
            except asyncio.CancelledError:
                await self.repository.update_job(tenant, novel_id, job_id, status="stopped")
        else:
            await self.repository.update_job(tenant, novel_id, job_id, status="stopped")
        return await self.repository.job(tenant, novel_id, job_id)

    async def retry(self, context, novel_id, job_id):
        tenant = str(context.tenant_id)
        job = await self.repository.job(tenant, novel_id, job_id, private=True)
        if job is None:
            raise LookupError("任务不存在")
        if job["status"] not in ("failed", "stopped"):
            return await self.repository.job(tenant, novel_id, job_id)
        previous = self.tasks.get(job_id)
        if previous is not None:
            await previous
        result, created = await self.repository.retry_job(tenant, novel_id, job_id)
        if created:
            self.launch(context, novel_id, job_id)
        return result

    async def review(self, context, novel_id, asset_id, version):
        tenant = str(context.tenant_id)
        asset = await self.repository.asset(tenant, novel_id, asset_id)
        if asset is None:
            raise LookupError("资产不存在")
        if asset["version"] != version or asset["kind"] != "chapter":
            raise WorkbenchConflict("请选择当前版本的章节草稿")
        key = f"review:{tenant}:{novel_id}:{asset_id}:{version}"
        return await self._coalesce(
            key, {"kind": "review", "asset_id": asset_id},
            lambda: self._run_review(context, tenant, novel_id, asset_id, version, asset),
        )

    async def _run_review(self, context, tenant, novel_id, asset_id, version, asset):
        from application.agents.reflection_node import _review_content, _quality_gate
        async with self.orchestrator.exclusive_operation(context, novel_id, "审读章节草稿"):
            run_id = uuid5(NAMESPACE_URL, f"workbench-review:{tenant}:{asset_id}:{version}")
            await self.quota.reserve(context, run_id, "review")
            novel = await self.novels.find_by_id_with_chapters(tenant, novel_id)
            basis = await self.repository.basis(tenant, novel_id)
            index = asset["provenance"].get("chapter_index")
            index = len(novel.chapters) if index is None else index
            memory = await self.memory.get_hierarchical_context(tenant, novel_id, index)
            settings = [row["content"] for row in await self.repository.assets(tenant, novel_id) if row["kind"] in ACTIVE_KINDS]
            context_value = {
                "chapter_outline": {"title": asset["title"], "chapter_number": index + 1},
                "main_characters": getattr(novel.total_outline, "main_characters", []) if novel.total_outline else [],
                "memory_context": memory, "story_bible": build_story_bible(novel.total_outline.__dict__ if novel.total_outline else {}) + "\n" + "\n\n".join(settings),
                "novel_type": novel.novel_type, "creative_brief": _creative_brief(novel),
            }
            llm, provider, model, source = await self._resolve_llm(tenant, writer=False)
            async with self._track_llm(tenant, novel_id, "review", provider, model, source):
                result = await _review_content(llm, asset["content"], context_value, [])
            gate, issues = _quality_gate(result, asset["content"])
            return await self.repository.set_review(tenant, novel_id, asset_id, version, {
                "asset_version": version, "basis": basis, "gate": gate, "issues": issues, "content_hash": digest(asset["content"]),
            })

    async def adopt(self, context, novel_id, asset_id, command):
        tenant = str(context.tenant_id)
        asset = await self.repository.asset(tenant, novel_id, asset_id)
        if asset is None:
            raise LookupError("资产不存在")
        if asset["version"] != command.expected_version or asset["kind"] != "chapter":
            raise WorkbenchConflict("章节草稿或版本无效")
        old = asset["provenance"].get("adoption")
        if old and old["asset_version"] == command.expected_version:
            return old
        key = f"adopt:{tenant}:{novel_id}:{asset_id}:{command.expected_version}"
        return await self._coalesce(
            key, {"kind": "adopt", "asset_id": asset_id},
            lambda: self._run_adopt(context, tenant, novel_id, asset_id, command, asset),
        )

    async def _run_adopt(self, context, tenant, novel_id, asset_id, command, asset):
        from application.agents.persist_node import _generate_summary, _generate_story_state
        from application.continuity import extract_story_state
        async with self.orchestrator.exclusive_operation(context, novel_id, "采纳正式章节"):
            basis = await self.repository.basis(tenant, novel_id)
            generated_basis = asset["provenance"].get("snapshot", {}).get("basis")
            review_basis = (asset["review"] or {}).get("basis")
            if generated_basis and generated_basis != basis and review_basis != basis:
                raise WorkbenchConflict("生成后作品或设定已变化，请先重新审读")
            validate_adoption_review(asset["review"], asset["version"], command, basis)
            novel = await self.novels.find_by_id_with_chapters(tenant, novel_id)
            index = adoption_index(novel, command)
            snapshot_index = asset["provenance"].get("chapter_index")
            if snapshot_index is not None and snapshot_index != index:
                raise WorkbenchConflict("草稿对应的章号与采纳位置不一致")
            await self.quota.reserve(context, uuid5(NAMESPACE_URL, f"workbench-adopt:{tenant}:{asset_id}:{asset['version']}"), "archive")
            llm, provider, model, source = await self._resolve_llm(tenant, writer=False)
            chapter = {"title": asset["title"], "content": asset["content"], "chapter_index": index, "outline": {"title": asset["title"], "chapter_number": index + 1}}
            async with self._track_llm(tenant, novel_id, "adopt", provider, model, source):
                summary = await _generate_summary(llm, chapter)
                previous = await self.memory.get_hierarchical_context(tenant, novel_id, index)
                state = await _generate_story_state(
                    llm, chapter, extract_story_state(previous), index, getattr(novel, "novel_type", ""),
                )
            memory_content, metadata = self.memory.build_chapter_memory(chapter)
            return await self.repository.adopt(tenant, novel_id, asset_id, command, {
                "basis": basis, "summary": summary, "story_state": json.dumps(state, ensure_ascii=False),
                "memory_content": memory_content, "memory_metadata": metadata,
            })

    async def get_style_profile(self, context, novel_id):
        novel = await self.novels.find_by_id(str(context.tenant_id), novel_id)
        if novel is None:
            raise LookupError("作品不存在")
        return read_profile(_creative_brief(novel)).model_dump()

    async def update_style_profile(self, context, novel_id, command):
        brief = await self.repository.update_style_profile(str(context.tenant_id), novel_id, command)
        return read_profile(brief).model_dump()

    async def story_ledger(self, context, novel_id):
        from application.continuity import extract_story_state
        tenant = str(context.tenant_id)
        novel = await self.novels.find_by_id_with_chapters(tenant, novel_id)
        if novel is None:
            raise LookupError("作品不存在")
        chapter_count = len(novel.chapters)
        raw_state = ""
        if self.memory:
            hierarchical = await self.memory.get_hierarchical_context(tenant, novel_id, max(chapter_count, 1))
            raw_state = extract_story_state(hierarchical)
        parsed = _parse_story_state_json(raw_state)
        novel_type = getattr(novel, "novel_type", "")
        relationship = parsed.get("relationship_state") if novel_type == "romance" else None
        next_chapter = chapter_count + 1
        phase, target_chapters, _ = _novel_phase_meta(novel)
        near_ending = bool(target_chapters > 0 and phase == "expanding" and chapter_count >= int(target_chapters * 0.8))
        return {
            "chapter_count": chapter_count,
            "target_chapters": target_chapters,
            "story_phase": phase,
            "near_ending": near_ending,
            "strand_hint": strand_balance_hint(parsed, novel_type),
            "updated_through_chapter": parsed.get("updated_through_chapter", 0),
            "timeline": parsed.get("timeline") or {},
            "last_transition": parsed.get("last_transition") or {},
            "locations": parsed.get("locations") or [],
            "relationship_state": relationship if isinstance(relationship, dict) else {},
            "characters": _enrich_characters(parsed.get("characters") or [], next_chapter, novel_type),
            "open_conflicts": parsed.get("open_conflicts") or [],
            "foreshadowing": _enrich_foreshadowing(parsed.get("foreshadowing") or [], next_chapter),
            "recent_narrative_patterns": (parsed.get("recent_narrative_patterns") or [])[-6:],
            "revealed_secrets": parsed.get("revealed_secrets") or [],
            "unrevealed_secrets": parsed.get("unrevealed_secrets") or [],
        }

    async def update_story_phase(self, context, novel_id, command):
        tenant = str(context.tenant_id)
        novel = await self.novels.find_by_id_with_chapters(tenant, novel_id)
        if novel is None:
            raise LookupError("作品不存在")
        data = novel.progress.to_dict() if hasattr(novel.progress, "to_dict") else {}
        data["story_phase"] = command.story_phase
        if command.target_chapters is not None:
            data["total_chapters"] = command.target_chapters
        novel.progress = Progress(**data)
        await self.novels.update(tenant, novel)
        return {"story_phase": novel.progress.story_phase, "target_chapters": novel.progress.total_chapters}

    async def update_foreshadowing(self, context, novel_id, foreshadowing_id: str, command):
        from application.continuity import extract_story_state
        tenant = str(context.tenant_id)
        novel = await self.novels.find_by_id_with_chapters(tenant, novel_id)
        if novel is None:
            raise LookupError("作品不存在")
        if not self.memory:
            raise WorkbenchConflict("记忆服务未启用")
        chapter_count = len(novel.chapters)
        hierarchical = await self.memory.get_hierarchical_context(tenant, novel_id, max(chapter_count, 1))
        parsed = _parse_story_state_json(extract_story_state(hierarchical))
        items = _enrich_foreshadowing(parsed.get("foreshadowing") or [], chapter_count + 1)
        matched = next((item for item in items if item["id"] == foreshadowing_id), None)
        if matched is None:
            raise LookupError("伏笔记录不存在")
        if command.priority is not None:
            matched["priority"] = command.priority
        if command.status is not None:
            matched["status"] = command.status
        parsed["foreshadowing"] = [{k: v for k, v in item.items() if k != "due_soon"} for item in items]
        await self.memory.store(
            tenant, novel_id, json.dumps(parsed, ensure_ascii=False),
            {"type": "story_state", "chapter_index": max(chapter_count - 1, 0)},
        )
        return await self.story_ledger(context, novel_id)

    async def patch_span(self, context, novel_id, asset_id, command, idempotency_key: str | None = None):
        tenant = str(context.tenant_id)
        asset = await self.repository.asset(tenant, novel_id, asset_id)
        if asset is None:
            raise LookupError("资产不存在")
        if asset["version"] != command.expected_version:
            raise WorkbenchConflict("资产已更新，请重新载入后再精修")
        content = asset["content"]
        if command.start >= command.end or command.end > len(content):
            raise WorkbenchConflict("选中范围无效，请重新选择需要改写的文本")
        key = f"span:{tenant}:{novel_id}:{asset_id}:{asset['version']}:{command.start}:{command.end}:{command.mode}"
        return await self._coalesce(
            key, {"kind": "patch_span", "asset_id": asset_id},
            lambda: self._run_patch_span(context, tenant, novel_id, asset_id, asset, command, idempotency_key),
        )

    async def _run_patch_span(self, context, tenant, novel_id, asset_id, asset, command, idempotency_key):
        from application.prose_polish import analyze_prose_readability, patch_prose_span, polish_chapter_prose
        content = asset["content"]
        key_seed = idempotency_key or f"{asset_id}:{asset['version']}:{command.start}:{command.end}:{command.mode}:{command.instruction}"
        await self.quota.reserve(context, uuid5(NAMESPACE_URL, f"workbench-span:{tenant}:{key_seed}"), "conversation")
        novel = await self.novels.find_by_id(tenant, novel_id)
        novel_type = getattr(novel, "novel_type", "suspense") or "suspense"
        llm, provider, model, source = await self._resolve_llm(tenant, writer=True)
        async with self._track_llm(tenant, novel_id, "patch_span", provider, model, source):
            if command.start == 0 and command.end == len(content) and command.mode == "de_ai" and not command.instruction.strip():
                before = analyze_prose_readability(content, novel_type)
                replacement = await polish_chapter_prose(llm, content, novel_type)
                return {
                    "asset_id": asset_id, "asset_version": asset["version"], "start": 0, "end": len(content),
                    "original_span": content, "replacement_span": replacement,
                    "readability_before": before, "readability_after": analyze_prose_readability(replacement, novel_type),
                }
            result = await patch_prose_span(llm, content, command.start, command.end, novel_type, command.mode, command.instruction)
            return {"asset_id": asset_id, "asset_version": asset["version"], **result}

    async def beats_status(self, context, novel_id):
        tenant = str(context.tenant_id)
        novel = await self.novels.find_by_id_with_chapters(tenant, novel_id)
        if novel is None:
            raise LookupError("作品不存在")
        chapter_number = len(novel.chapters) + 1
        key = f"beats:{tenant}:{novel_id}:{chapter_number}"
        running = key in self._inflight and not self._inflight[key].done()
        meta = self._inflight_meta.get(key) or {}
        raw_pending = getattr(getattr(novel, "progress", None), "pending_beats", None)
        plan = raw_pending if isinstance(raw_pending, dict) and raw_pending.get("chapter_number") == chapter_number else None
        return {
            "chapter_number": chapter_number,
            "running": running,
            "started_at": meta.get("started_at") if running else None,
            "plan": plan,
        }

    async def plan_next_chapter_beats(self, context, novel_id, command, idempotency_key: str | None = None):
        tenant = str(context.tenant_id)
        novel = await self.novels.find_by_id_with_chapters(tenant, novel_id)
        if novel is None:
            raise LookupError("作品不存在")
        chapter_number = len(novel.chapters) + 1
        key = f"beats:{tenant}:{novel_id}:{chapter_number}"
        return await self._coalesce(
            key, {"kind": "beats", "chapter_number": chapter_number},
            lambda: self._run_plan_beats(context, tenant, novel_id, novel, chapter_number, command, idempotency_key),
        )

    async def _unsaved_discussion_excerpt(self, tenant: str, novel_id: str, assets: list[dict], conversation_id=None) -> str:
        active = [row for row in assets if row.get("kind") in ACTIVE_KINDS]
        has_character = any(row["kind"] == "character" for row in active)
        if has_character and sum(len(row.get("content") or "") for row in active) >= 400:
            return ""
        get_fn = getattr(self.repository, "conversation", None)
        if not callable(get_fn):
            return ""
        if conversation_id is None:
            conversations = await self.repository.conversations(tenant, novel_id)
            if not conversations:
                return ""
            conversation_id = conversations[0]["id"]
        detail = await get_fn(tenant, novel_id, str(conversation_id))
        return _format_discussion_fallback((detail or {}).get("messages") or [])

    async def _run_plan_beats(self, context, tenant, novel_id, novel, chapter_number, command, idempotency_key):
        assets = await self.repository.assets(tenant, novel_id)
        references = explicit_references(assets, command.reference_ids)
        previous_tail = novel.chapters[-1].content[-1500:] if novel.chapters else ""
        used_titles = [row.title for row in (novel.chapters or []) if getattr(row, "title", None)]
        discussion_excerpt = await self._unsaved_discussion_excerpt(tenant, novel_id, assets, command.conversation_id)
        ledger = await self.story_ledger(context, novel_id)
        memory = await self.memory.get_hierarchical_context(tenant, novel_id, len(novel.chapters)) if self.memory else ""
        settings_parts = [row["text"] for row in legacy_sources(novel)]
        settings_parts += [f"{row['title']}：\n{row['content']}" for row in assets if row["kind"] in ACTIVE_KINDS or row in references]
        phase, target_chapters, ending_contract = _novel_phase_meta(novel)
        effective_phase = command.story_phase or phase
        seed = idempotency_key or f"{novel_id}:{chapter_number}:{effective_phase}:{command.guidance}"
        await self.quota.reserve(context, uuid5(NAMESPACE_URL, f"workbench-beats:{tenant}:{seed}"), "conversation")
        llm, provider, model, source = await self._resolve_llm(tenant, writer=False)
        async with self._track_llm(tenant, novel_id, "beats", provider, model, source):
            plan = await generate_next_chapter_beats(
                llm, novel_type=novel.novel_type, title=novel.title or "未命名作品",
                chapter_number=chapter_number, guidance=command.guidance,
                settings_text="\n\n".join(settings_parts), story_ledger=ledger,
                memory_context=memory, previous_tail=previous_tail,
                story_phase=effective_phase, total_chapters=target_chapters,
                chapter_focus=command.chapter_focus, hook_preference=command.hook_preference,
                word_budget=command.word_budget,
                ending_contract=ending_contract, creative_brief=_creative_brief(novel),
                selected_foreshadowing_ids=command.selected_foreshadowing_ids,
                used_titles=used_titles, discussion_excerpt=discussion_excerpt,
            )
        await self._save_pending_beats(tenant, novel_id, plan)
        return plan

    async def aclose(self):
        tasks = list(self.tasks.values()) + list(self._inflight.values())
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
