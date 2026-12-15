"""Regression tests for anti-padding, writer LLM routing, and M-layer memory."""

from unittest.mock import AsyncMock, patch

import pytest

from application.agents.chapter_writer_node import chapter_writer_node
from application.orchestrator import NovelOrchestrator
from application.scene_queue import SceneQueueContext, _extend_short_scene
from config import settings
from infrastructure.memory.postgres_memory import PostgresMemoryAdapter


@pytest.mark.asyncio
async def test_short_scene_does_not_pad_when_word_count_padding_disabled(monkeypatch) -> None:
    monkeypatch.setattr(settings, "ALLOW_WORD_COUNT_PADDING", False)
    llm = AsyncMock()
    ctx = SceneQueueContext(
        scenes=[{"location": "便利店"}],
        chapter_outline={"chapter_number": 1, "title": "夜班"},
        novel_type="suspense",
        title="雨夜",
        memory_context="",
        llm=llm,
        chapter_index=0,
    )
    original = "他推开门，迎面撞上穿雨衣的人。"
    result = await _extend_short_scene(ctx, original, 1500)
    assert result == original
    llm.stream_text.assert_not_called()


@pytest.mark.asyncio
async def test_chapter_writer_uses_dedicated_writer_llm_and_skips_padding(monkeypatch) -> None:
    monkeypatch.setattr(settings, "ALLOW_WORD_COUNT_PADDING", False)
    default_llm = object()
    writer_llm = object()
    captured: list[object] = []

    async def fake_draft(context, llm):
        captured.append(llm)
        return "紧凑无注水正文。" * 200, []

    state = {
        "novel_type": "suspense",
        "title": "雾站",
        "current_chapter_index": 0,
        "chapter_outlines": [{"chapter_number": 1, "title": "开门", "scenes": []}],
        "total_outline": {},
    }
    config = {
        "configurable": {
            "llm_config": {"llm_instance": default_llm, "writer_llm_instance": writer_llm}
        }
    }
    with (
        patch("application.agents.chapter_writer_node.bind_chapter_fact_input", new_callable=AsyncMock, return_value=(config, {})),
        patch("application.agents.chapter_writer_node._generate_draft", side_effect=fake_draft),
        patch("application.agents.chapter_writer_node._final_word_check", new_callable=AsyncMock) as pad,
        patch("application.agents.chapter_writer_node.check_fact_artifact", new_callable=AsyncMock, side_effect=lambda s, c, t, k, cmd: cmd),
    ):
        await chapter_writer_node(state, config)

    assert captured == [writer_llm]
    pad.assert_not_called()


def test_orchestrator_routes_dedicated_writer_model_when_configured(monkeypatch) -> None:
    monkeypatch.setattr(settings, "WRITER_LLM_PROVIDER", None)
    monkeypatch.setattr(settings, "WRITER_MODEL_NAME", None)
    base = NovelOrchestrator(
        repository=object(),
        memory_service=object(),
        llm_config={"provider": "openai", "model": "reasoner-1", "openai_api_key": "k"},
    )
    assert base._get_writer_llm_instance() is base._get_llm_instance()

    monkeypatch.setattr(settings, "WRITER_MODEL_NAME", "prose-writer-2")
    split = NovelOrchestrator(
        repository=object(),
        memory_service=object(),
        llm_config={"provider": "openai", "model": "reasoner-1", "openai_api_key": "k"},
    )
    assert split._get_writer_llm_instance() is not split._get_llm_instance()
    assert split._get_writer_llm_instance().model == "prose-writer-2"


def test_build_chapter_memory_keeps_head_middle_and_tail() -> None:
    body = "开" * 1150 + "中段核心冲突" + "尾" * 1150
    content, meta = PostgresMemoryAdapter.build_chapter_memory(
        {"chapter_index": 0, "title": "夜谈", "content": body, "word_count": len(body)}
    )
    assert "中段摘录" in content
    assert "中段核心冲突" in content
    assert "上文结尾" in content
    assert meta["chapter_index"] == 0


def test_readability_analyzer_flags_zero_dialogue_and_ai_cliches() -> None:
    from application.prose_polish import analyze_prose_readability

    stiff = "他深吸一口气，眼中闪过一丝不易察觉的冷意，嘴角勾起一抹弧度。" + ("记录台账。" * 140)
    metrics = analyze_prose_readability(stiff)
    assert metrics["dialogue_count"] == 0
    assert metrics["cliche_total"] >= 3
    assert any("暂无人物对话" in msg for msg in metrics["warnings"])
    assert any("高频 AI 套话" in msg for msg in metrics["warnings"])


@pytest.mark.asyncio
async def test_patch_prose_span_and_polish_truncation_guard() -> None:
    from application.prose_polish import patch_prose_span, polish_chapter_prose

    class FakeLLM:
        def __init__(self, reply: str) -> None:
            self.reply = reply
            self.prompts: list[str] = []

        async def generate(self, prompt: str, **kwargs) -> str:
            self.prompts.append(prompt)
            return self.reply

    llm = FakeLLM("“把手机放桌上。”他把门反锁。")
    text = "门开了。他深吸一口气看着门口。雨还在下。"
    start = text.index("他深吸")
    end = text.index("雨还在下")
    result = await patch_prose_span(llm, text, start, end, "suspense", "dialogue", "让对手开口")
    assert result["original_span"] == "他深吸一口气看着门口。"
    assert result["replacement_span"] == "“把手机放桌上。”他把门反锁。"
    assert result["readability_after"]["dialogue_count"] == 1

    short_llm = FakeLLM("太短了")
    original = "完整章节正文。" * 40
    assert await polish_chapter_prose(short_llm, original, "suspense") == original


@pytest.mark.asyncio
async def test_workbench_story_ledger_marks_due_soon_foreshadowing() -> None:
    import json
    from types import SimpleNamespace
    from uuid import uuid4
    from application.workbench.service import WorkbenchService

    state_json = json.dumps({
        "updated_through_chapter": 3,
        "timeline": {"current_time": "第三夜凌晨"},
        "characters": [{"name": "汤寒光", "goal": "查明便签来源", "unknown_to_character": ["雨衣人身份"]}],
        "open_conflicts": [{"id": "c1", "description": "失物盒手机归属"}],
        "foreshadowing": [{"id": "f1", "description": "便签缺页", "introduced_chapter": 1, "target_chapter": 5, "status": "open"}],
    }, ensure_ascii=False)

    class Novels:
        async def find_by_id_with_chapters(self, tenant, novel_id):
            return SimpleNamespace(chapters=[object(), object(), object()])

    class Memory:
        async def get_hierarchical_context(self, tenant, novel_id, idx):
            return f"<S层故事状态>\n{state_json}"

    svc = WorkbenchService(None, Novels(), None, None, Memory())
    ctx = SimpleNamespace(tenant_id=uuid4())
    ledger = await svc.story_ledger(ctx, str(uuid4()))
    assert ledger["chapter_count"] == 3
    assert ledger["timeline"]["current_time"] == "第三夜凌晨"
    assert ledger["foreshadowing"][0]["due_soon"] is True


def test_due_foreshadowing_auto_pinned_and_alias_expansion() -> None:
    import json
    from application.continuity import due_foreshadowing_block, related_character_cards
    from application.workbench.retrieval import expand_query_with_aliases

    state_json = json.dumps({
        "foreshadowing": [
            {"id": "f1", "description": "失物盒夹层钥匙", "introduced_chapter": 1, "target_chapter": 4, "status": "open"},
            {"id": "f2", "description": "远期大Boss真相", "introduced_chapter": 1, "target_chapter": 30, "status": "open"},
        ]
    }, ensure_ascii=False)
    block = due_foreshadowing_block(f"<S层故事状态>\n{state_json}", chapter_number=3)
    assert "失物盒夹层钥匙" in block
    assert "远期大Boss真相" not in block

    outline = {"main_characters": [{"name": "章乔木", "aliases": ["甲方老章", "前男友"]}]}
    cards = related_character_cards(outline, "前男友走进了会议室")
    assert len(cards) == 1 and cards[0]["name"] == "章乔木"

    expanded = expand_query_with_aliases("前男友怎么说", [["章乔木", "前男友"]])
    assert "章乔木" in expanded


@pytest.mark.asyncio
async def test_generate_next_chapter_beats_returns_structured_beats() -> None:
    from application.workbench.beats import generate_next_chapter_beats

    class BeatsLLM:
        async def structured_generate(self, prompt, schema, **kwargs):
            assert "对手或关键配角必须基于自身利益主动出招" in prompt
            return {
                "title": "推门进来的雨衣人",
                "chapter_goal": "雨衣人进门索要手机，主角借核验凭证反套话",
                "beats": [
                    {
                        "location": "夜灯便利店收银台",
                        "characters": "汤寒光、雨衣人",
                        "opponent_move": "雨衣人推门亮出伪造收据要求立即取走手机",
                        "protagonist_action": "汤寒光故意报出错误手机壳颜色试探对方",
                        "dialogue_focus": "围绕收据真伪和短信警告展开正面交锋",
                        "outcome": "雨衣人露馅并伸手越过柜台抢夺失物盒",
                    }
                ],
                "exit_hook": "失物盒里的锁屏手机突然震动，来电显示竟是汤寒光自己的号码。",
            }

    result = await generate_next_chapter_beats(
        BeatsLLM(), novel_type="suspense", title="别把手机交给雨衣人",
        chapter_number=2, guidance="让雨衣人进门对峙", settings_text="夜班规则",
        story_ledger={"foreshadowing": [{"description": "残缺便签", "due_soon": True}]},
        memory_context="", previous_tail="门外的人还在。",
    )
    assert result["chapter_number"] == 2
    assert result["title"] == "推门进来的雨衣人"
    assert len(result["beats"]) == 1
    assert result["due_foreshadowing"][0]["description"] == "残缺便签"


def test_bloated_story_state_projection_preserves_locations_weapons_and_transition() -> None:
    import json
    from application.continuity import build_budgeted_context, due_foreshadowing_block

    bloated_state = {
        "timeline": {"current_time": "凌晨3:10", "sequence_notes": ["历史冗长流水账" * 80 for _ in range(25)]},
        "locations": [
            {"character": "汤寒光", "location": "便利店外后巷", "since_chapter": 2},
            {"character": "雨衣人", "location": "便利店内部（后门已反锁）", "since_chapter": 2},
            {"character": "老周", "location": "便利店外后巷墙边", "since_chapter": 2},
        ],
        "characters": [
            {"name": "汤寒光", "inventory": ["锁屏手机", "黄铜后门钥匙"], "physical_state": "右手虎口划伤"},
            {"name": "雨衣人", "inventory": ["缠黑胶带短撬棍"], "physical_state": "被干粉喷脸"},
        ],
        "open_conflicts": [{"id": "c1", "description": "三方在后巷与店内僵持", "status": "open"}],
        "foreshadowing": [
            {"id": "f1", "description": "锁屏手机称老周那部在我这里", "introduced_chapter": 2, "target_chapter": None, "status": "open"},
        ],
        "last_transition": {"location": "便利店外后巷", "last_action": "锁屏手机亮起最后一条匿名警告"},
    }
    raw_memory = "<S层故事状态>\n" + json.dumps(bloated_state, ensure_ascii=False)
    assert len(raw_memory) > 14000

    budgeted = build_budgeted_context(raw_memory, max_chars=1800)
    assert "便利店外后巷" in budgeted
    assert "缠黑胶带短撬棍" in budgeted
    assert "老周" in budgeted and "后巷墙边" in budgeted
    assert "锁屏手机亮起最后一条匿名警告" in budgeted

    due = due_foreshadowing_block(raw_memory, chapter_number=3)
    assert "锁屏手机称老周那部在我这里" in due


def test_research_material_prompt_transforms_counts_into_narrative_guidance() -> None:
    from application.research.materials import material_prompt_block

    brief = {
        "research_material": {
            "status": "applied",
            "knowledge_version_id": "kv-1",
            "project_genre": "suspense",
            "version": 2,
            "digest": "abc",
            "opening_pattern_counts": {"immediate_crisis": 8, "social_pressure": 3},
            "mechanism_counts": {"information_asymmetry": 6},
            "writing_guidance": ["前500字建立具体损失"],
            "originality_rules": ["禁照搬专名"],
            "limitations": [],
            "clusters": [],
            "evidence_sample_ids": ["s1"],
        }
    }
    block = material_prompt_block(brief, "chapter_outline")
    assert "题材叙事节拍与风格锚点" in block
    assert "开篇前500字直接抛出现实危机" in block
    assert "利用双方掌握的信息差" in block
    assert "kv-1" in block


def test_add_continuity_memories_writes_story_state_snapshot() -> None:
    from uuid import uuid4
    from infrastructure.database.repository import _add_continuity_memories
    from service.entities.chapter import Chapter

    added: list[object] = []

    class FakeSession:
        def add(self, obj):
            added.append(obj)

    ch = Chapter(title="第一章", content="正文", chapter_index=0)
    _add_continuity_memories(
        FakeSession(), uuid4(), uuid4(), ch, "mem", {"type": "chapter", "chapter_index": 0},
        "摘要", '{"timeline": {}}', None,
    )
    types = [getattr(item, "meta_data", {}).get("type") for item in added]
    assert "story_state" in types
    assert "story_state_snapshot" in types


def test_narrative_guards_surface_character_arc_stagnation_tropes_and_phase() -> None:
    import json
    from application.narrative_guards import (
        character_arc_guidance_block,
        recent_tropes_guard_block,
        selected_foreshadowing_block,
        story_phase_guidance_block,
    )

    state = {
        "characters": [
            {
                "name": "汤寒光", "arc_stage": "被动防守", "core_belief": "谁都不信",
                "relationships": {"老周": "半信半疑"}, "last_shift_chapter": 1,
            },
            {
                "name": "雨衣人", "arc_stage": "步步紧逼", "core_belief": "夺回录像",
                "last_shift_chapter": 4,
            },
        ],
        "foreshadowing": [
            {"id": "f-major", "description": "失物盒夹层编号", "introduced_chapter": 1, "target_chapter": 6, "priority": "major", "status": "open"},
            {"id": "f-ignored", "description": "门口褪色海报", "introduced_chapter": 1, "target_chapter": 5, "priority": "minor", "status": "ignored"},
        ],
        "recent_narrative_patterns": [
            {"chapter_number": 3, "opening_type": "门外异响切入", "conflict_method": "封闭空间盘问", "resolution_method": "报错颜色钓鱼", "ending_mode": "手机来电"},
            {"chapter_number": 4, "opening_type": "门外异响切入", "conflict_method": "假凭证试探", "resolution_method": "报错颜色钓鱼", "ending_mode": "停电黑屏"},
        ],
    }
    raw = f"<S层故事状态>\n{json.dumps(state, ensure_ascii=False)}"

    arc_block = character_arc_guidance_block(raw, chapter_number=5)
    assert "汤寒光" in arc_block and "弧光停滞已4章" in arc_block
    assert "雨衣人" in arc_block and "停滞" not in arc_block.split("雨衣人")[1]

    trope_block = recent_tropes_guard_block(raw)
    assert "门外异响切入" in trope_block
    assert "报错颜色钓鱼" in trope_block
    assert "停电黑屏" in trope_block

    clue_block = selected_foreshadowing_block(raw, chapter_number=5, selected_ids=["f-major"])
    assert "失物盒夹层编号" in clue_block
    assert "作者指定本章必推进" in clue_block
    assert "门口褪色海报" not in clue_block

    finale_block = story_phase_guidance_block("finale", 10, 10, {"resolution": "真凶落网"})
    assert "大结局终章" in finale_block
    assert "关闭常规断章悬崖要求" in finale_block
    assert "真凶落网" in finale_block


def test_automated_pipeline_prompts_include_arc_and_trope_guards() -> None:
    import json
    from application.prompts.chapter_outline_prompts import build_chapter_outline_prompt
    from application.prompts.chapter_writer_prompts import build_first_scene_prompt

    state = {
        "characters": [{"name": "陈默", "arc_stage": "孤狼", "core_belief": "绝不妥协", "last_shift_chapter": 1}],
        "recent_narrative_patterns": [
            {"chapter_number": 4, "opening_type": "深夜电话", "conflict_method": "当面质问", "resolution_method": "反套话", "ending_mode": "警笛声"},
        ],
    }
    memory = f"<S层故事状态>\n{json.dumps(state, ensure_ascii=False)}"
    outline_prompt = build_chapter_outline_prompt(
        chapter_index=5, novel_type="suspense", title="夜班",
        total_outline={"total_chapters": 5, "main_plot": {"ending_contract": "彻底揭穿顶包案"}},
        memory_context=memory,
    )
    assert "大结局终章" in outline_prompt
    assert "弧光停滞已4章" in outline_prompt
    assert "深夜电话" in outline_prompt

    scene_prompt = build_first_scene_prompt(
        scene={"location": "便利店", "characters": ["陈默"], "events": ["入场"]},
        chapter_outline={"chapter_number": 5, "chapter_goal": "收尾"},
        novel_type="suspense", title="夜班", chapter_num=5, ch_title="终章",
        memory_context=memory, target_words=3000, total_scenes=3,
        logic_hooks={"callback": "无", "setup": "无"}, internal_monologue="",
    )
    assert "弧光停滞已4章" in scene_prompt
    assert "反套话" in scene_prompt


def _make_slow_beats_workbench():
    import asyncio
    from types import SimpleNamespace
    from uuid import uuid4
    from application.workbench.service import WorkbenchService
    from service.value_objects.progress import Progress

    counter = {"calls": 0}
    started, release = asyncio.Event(), asyncio.Event()

    class SlowLLM:
        async def structured_generate(self, prompt, schema, **kwargs):
            counter["calls"] += 1
            started.set()
            await release.wait()
            return {
                "title": "二更井声", "chapter_goal": "揭开井口纸符真相",
                "beats": [{"location": "井口", "characters": "陈碑、老雷", "opponent_move": "夺手电", "protagonist_action": "亮残符", "dialogue_focus": "质问封井真相", "outcome": "井下传出回应"}],
                "exit_hook": "绳索突然自己绷直了。",
            }

    novel = SimpleNamespace(
        id=uuid4(), title="山海异录", novel_type="suspense", summary="古井异变",
        total_outline=None, progress=Progress(total_chapters=12), chapters=[],
    )
    novels = SimpleNamespace(
        find_by_id_with_chapters=lambda t, n: asyncio.sleep(0, result=novel),
        find_by_id=lambda t, n: asyncio.sleep(0, result=novel),
        update=lambda t, item: asyncio.sleep(0, result=setattr(novel, "progress", item.progress)),
    )
    repo = SimpleNamespace(assets=lambda t, n: asyncio.sleep(0, result=[]))
    quota = SimpleNamespace(reserve=lambda *a, **k: asyncio.sleep(0))
    orch = SimpleNamespace(_get_llm_instance=lambda: SlowLLM())
    return WorkbenchService(repo, novels, orch, quota, None), novel, counter, started, release


@pytest.mark.asyncio
async def test_workbench_beats_coalesces_concurrent_requests_and_persists_pending_beats() -> None:
    import asyncio
    from types import SimpleNamespace
    from uuid import uuid4
    from application.workbench.contracts import NextChapterBeatsInput

    svc, novel, counter, started, release = _make_slow_beats_workbench()
    ctx = SimpleNamespace(tenant_id=uuid4())
    cmd = NextChapterBeatsInput(guidance="推进古井线索")

    t1 = asyncio.create_task(svc.plan_next_chapter_beats(ctx, str(novel.id), cmd))
    await started.wait()
    assert (await svc.beats_status(ctx, str(novel.id)))["running"] is True
    t2 = asyncio.create_task(svc.plan_next_chapter_beats(ctx, str(novel.id), cmd))
    release.set()
    r1, r2 = await asyncio.gather(t1, t2)

    assert counter["calls"] == 1
    assert r1["title"] == "二更井声" and r2["title"] == "二更井声"
    final_status = await svc.beats_status(ctx, str(novel.id))
    assert final_status["running"] is False
    assert final_status["plan"]["title"] == "二更井声"


def test_byok_crypto_ssrf_and_cost_estimation() -> None:
    from application.llm_byok import (
        decrypt_api_key,
        encrypt_api_key,
        estimate_cost,
        mask_api_key,
        validate_base_url,
    )

    secret = b"unit-test-master-secret-key-32-bytes"
    token = encrypt_api_key("sk-test-1234567890abcdef", secret=secret)
    assert token.startswith("enc:v1:")
    assert decrypt_api_key(token, secret=secret) == "sk-test-1234567890abcdef"
    assert mask_api_key("sk-test-1234567890abcdef") == "sk-t****cdef"
    with pytest.raises(ValueError):
        decrypt_api_key(token[:-2] + "AA", secret=secret)

    assert validate_base_url("https://api.deepseek.com/v1/", resolve_dns=False) == "https://api.deepseek.com/v1"
    for bad in ("http://api.openai.com/v1", "https://127.0.0.1/v1", "https://169.254.169.254/latest", "https://localhost:8000"):
        with pytest.raises(ValueError):
            validate_base_url(bad, resolve_dns=False)

    cost = estimate_cost(
        prompt_tokens=1_000_000,
        completion_tokens=500_000,
        cached_tokens=400_000,
        pricing={"currency": "CNY", "input_per_1m": 2.0, "output_per_1m": 3.0, "cached_input_per_1m": 0.5},
    )
    # 0.6M * 2.0 + 0.4M * 0.5 + 0.5M * 3.0 = 1.2 + 0.2 + 1.5 = 2.9
    assert cost == 2.9


@pytest.mark.asyncio
async def test_workbench_continuity_tail_anti_cliche_and_unsaved_discussion() -> None:
    from types import SimpleNamespace
    from uuid import uuid4
    from application.workbench.beats import generate_next_chapter_beats
    from application.workbench.service import (
        _build_system_prompt,
        _format_discussion_fallback,
        _previous_chapter_tail,
    )

    ch1 = SimpleNamespace(
        id=uuid4(), chapter_index=0, title="三更别开门", version=1,
        content="前情。" * 400 + "异兽喊了一声‘砚儿’，手机掉在了地上。",
    )
    novel = SimpleNamespace(chapters=[ch1])
    tail_block, tail_src = _previous_chapter_tail(novel, 1, "write", None)
    assert tail_block is not None and "手机掉在了地上" in tail_block and "硬衔接锚点" in tail_block
    assert tail_src is not None and tail_src["source_type"] == "chapter"
    assert _previous_chapter_tail(novel, 0, "write", None) == (None, None)
    assert "原创命名与反套壳约束" in _build_system_prompt("setting", "fantasy")

    excerpt = _format_discussion_fallback([
        {"role": "user", "intent": "discuss", "status": "completed", "content": "主角是挤地铁社畜，对应山海经里的讙"},
    ])
    assert "挤地铁社畜" in excerpt

    captured: dict = {}

    class _LLM:
        async def structured_generate(self, *, prompt, schema, temperature, max_attempts):
            captured["prompt"] = prompt
            captured["temperature"] = temperature
            return {
                "title": "早高峰的异瞳猫", "chapter_goal": "引出讙的异常",
                "beats": [{"location": "地铁口", "characters": "周野", "opponent_move": "闸机故障", "protagonist_action": "拍照", "dialogue_focus": "问保安", "outcome": "照片失真"}],
                "exit_hook": "电梯门夹住一缕灰毛。",
            }

    await generate_next_chapter_beats(
        _LLM(), novel_type="fantasy", title="山海异录", chapter_number=2,
        guidance="", settings_text="", story_ledger={}, memory_context="",
        previous_tail=ch1.content, used_titles=["三更别开门"], discussion_excerpt=excerpt,
    )
    assert captured["temperature"] == 0.65
    assert captured["prompt"].count("三更别开门") == 1 and "挤地铁社畜" in captured["prompt"]
    assert "手机掉在了地上" in captured["prompt"] and "严禁时间倒流" in captured["prompt"]


@pytest.mark.asyncio
async def test_workbench_sparse_settings_use_active_discussion_before_latest() -> None:
    from uuid import uuid4
    from application.workbench.contracts import NextChapterBeatsInput

    service, novel, _, _, release = _make_slow_beats_workbench()
    active, latest = str(uuid4()), str(uuid4())
    discussions = {active: "主角在修钟表", latest: "另一条故事线"}
    service.repository.conversations = AsyncMock(return_value=[{"id": latest}, {"id": active}])
    service.repository.conversation = AsyncMock(side_effect=lambda t, n, cid: {"messages": [
        {"role": "user", "status": "completed", "intent": "discuss", "content": discussions[cid]},
    ]})
    assets = [{"kind": "world", "content": "起点" * 20, "title": "简介"}]
    excerpt = service._unsaved_discussion_excerpt
    assert "主角在修钟表" in await excerpt("tenant", str(novel.id), assets, active)
    assert "另一条故事线" in await excerpt("tenant", str(novel.id), assets)
    assert await excerpt("tenant", str(novel.id), [{"kind": "world", "content": "甲" * 400}])
    assert await excerpt("tenant", str(novel.id), assets + [{"kind": "character", "content": "乙" * 359}])
    assert not await excerpt("tenant", str(novel.id), assets + [{"kind": "character", "content": "乙" * 360}])

    from types import SimpleNamespace
    release.set()
    service.repository.assets = AsyncMock(return_value=assets)
    command = NextChapterBeatsInput(conversation_id=active)
    await service.plan_next_chapter_beats(SimpleNamespace(tenant_id="tenant"), str(novel.id), command)
    service.repository.conversation.assert_awaited_with("tenant", str(novel.id), active)


def test_workbench_originality_guard_respects_author_choices() -> None:
    from application.workbench.beats import build_originality_guard
    from application.workbench.service import _build_system_prompt

    known = "主角陈砚，书名《三更别开门》"
    default = build_originality_guard("")
    assert "陈砚" in default and "三更别开门" in default
    for guard in (build_originality_guard(known), _build_system_prompt("setting", "fantasy", known),
                  _build_system_prompt("outline", "fantasy", known)):
        assert "陈砚" not in guard and "三更别开门" not in guard
        assert "沈墨" in guard and "旧书铺" in guard
        assert "地域" in guard and "职业" in guard


@pytest.mark.asyncio
@pytest.mark.parametrize(("isolate", "text"), [(True, "请继续写正文"), (False, "按场景节拍生成")])
async def test_workbench_job_places_tail_last_and_isolates_history_only_on_request(isolate, text) -> None:
    from contextlib import nullcontext
    from types import SimpleNamespace
    from uuid import uuid4
    from application.workbench.contracts import MessageInput

    service, novel, *_ = _make_slow_beats_workbench()
    ctx = SimpleNamespace(tenant_id=uuid4())
    chapter = SimpleNamespace(id=uuid4(), chapter_index=0, title="开场", version=2, content="远处" * 800 + "钟声停了。")
    novel.chapters = [chapter]
    repo = service.repository
    repo.basis = AsyncMock(return_value="basis")
    repo.search = AsyncMock(return_value=[{"source_type": "chapter", "title": "开场", "text": "中段回忆", "start": 20, "end": 24}])
    repo.conversation = AsyncMock(return_value={"messages": [
        {"status": "completed", "role": "user", "content": "旧对白"},
    ]})
    command = MessageInput(intent="write", text=text, isolate_history=isolate)
    snapshot = await service.snapshot(ctx, str(novel.id), str(uuid4()), command)
    anchor = snapshot["previous_tail_anchor"]
    assert anchor.endswith(chapter.content[-1500:]) and "钟声停了" not in snapshot["context"]
    assert any(row["text"] == chapter.content[-1500:] for row in snapshot["sources"])
    assert "片段偏移 20..24" in snapshot["context"]
    repo.job = AsyncMock(return_value={"intent": "write", "snapshot": snapshot, "request": {"text": text}})
    repo.update_job = AsyncMock()
    service.orchestrator.exclusive_operation = lambda *args: nullcontext()
    service._stream_reply = AsyncMock(return_value="第二章")
    await service.run_job(ctx, str(novel.id), str(uuid4()))
    prompt = service._stream_reply.await_args.args[4]
    assert prompt.endswith(f"{anchor}\n\n【本次作者要求】\n{text}")
    assert prompt.index("中段回忆") < prompt.index(anchor) and prompt.count("钟声停了") == 1
    assert ("旧对白" in prompt) is not isolate


@pytest.mark.asyncio
async def test_workbench_replacement_clears_pending_beats_and_preserves_progress(monkeypatch) -> None:
    from datetime import datetime
    from types import SimpleNamespace
    from unittest.mock import Mock
    from uuid import uuid4
    from infrastructure.database import repository
    from infrastructure.database.workbench_repository import replace_adopted_chapter

    monkeypatch.setattr(repository, "_update_chapter_row", AsyncMock(return_value=True))
    monkeypatch.setattr(repository, "_replace_edited_memories", AsyncMock())
    monkeypatch.setattr(repository, "_delete_plan_executions", AsyncMock())
    novel = SimpleNamespace(progress={"pending_beats": {"chapter_number": 2}, "total_chapters": 8})
    target = SimpleNamespace(version=1, content="原章", chapter_index=0)
    chapter = SimpleNamespace(chapter_index=0, updated_at=datetime.now(), status="revised", reflection_issues=[])
    prepared = {"memory_content": "正文", "memory_metadata": {}, "summary": "摘要", "story_state": "{}"}
    await replace_adopted_chapter(Mock(), str(uuid4()), str(uuid4()), novel, target, chapter, [target], prepared)
    assert novel.progress["pending_beats"] is None
    assert novel.progress["total_chapters"] == 8 and novel.progress["current_chapter"] == 1


@pytest.mark.parametrize("genre", ["romance", "suspense", "fantasy"])
def test_genre_prose_keeps_common_rules_and_isolates_evidence_tracking(genre) -> None:
    from application.prompts.chapter_writer_prompts import build_chapter_system_prompt

    prompt = build_chapter_system_prompt(genre)
    assert all(rule in prompt for rule in ("反谜语人", "现实常识", "正常人性"))
    assert ("两部手机、两份文件、两把钥匙" in prompt) == (genre == "suspense")
    assert ("情绪价值" in prompt) == (genre == "romance")
    if genre == "romance":
        assert "情感拉扯" in prompt and "糖刀交替" in prompt
    if genre == "fantasy":
        assert "强情节" in prompt


@pytest.mark.parametrize(("intent", "focus"), [
    ("setting", "style_fingerprint"), ("outline", "全书结构"), ("discuss", "题材承诺"),
    ("write", "正文要把题材策略"), ("continue", "正文要把题材策略"), ("rewrite", "正文要把题材策略"),
    ("review", "审读时额外检查"),
])
def test_genre_workbench_uses_brief_and_intent_stage(intent, focus) -> None:
    from application.workbench.service import _build_system_prompt

    prompt = _build_system_prompt(intent, "romance", "", {"reader_promise": "重逢后重新学会信任"})
    assert "主类型：言情（romance）" in prompt and "重逢后重新学会信任" in prompt
    assert focus in prompt
    if intent in ("setting", "outline"):
        assert "核心情感爽点" in prompt and "关系升温" in prompt and "纯刑侦博弈" in prompt
        assert "核心情感爽点" not in _build_system_prompt(intent, "suspense")


@pytest.mark.asyncio
@pytest.mark.parametrize("genre,phase", [
    ("romance", "expanding"), ("romance", "converging"), ("romance", "finale"),
    ("suspense", "expanding"),
])
async def test_genre_beats_use_compatible_fields_without_conflicting_instructions(genre, phase) -> None:
    from application.workbench.beats import generate_next_chapter_beats

    llm = AsyncMock()
    llm.structured_generate.return_value = {"beats": [{"opponent_move": "递来一把伞"}]}
    plan = await generate_next_chapter_beats(
        llm, novel_type=genre, title="雨", chapter_number=3, guidance="", settings_text="",
        story_ledger={}, memory_context="", previous_tail="", story_phase=phase,
        creative_brief={"tone": "带一点幽默"}, ending_contract={"resolution": "雨过天晴"},
    )
    prompt = llm.structured_generate.await_args.kwargs["prompt"]
    assert "带一点幽默" in prompt and "本章契约" in prompt
    assert "反谜语人" in prompt and "现实常识" in prompt
    assert plan["beats"][0]["opponent_move"] == "递来一把伞"
    if genre == "romance":
        assert "严禁把男主硬写成审讯官或恶毒反派" in prompt and "情绪余韵钩子" in prompt
        assert "对手或关键配角必须" not in prompt and "切在动态悬崖边" not in prompt
        assert "对手/阻力主动采取" not in prompt and "主要对手" not in prompt
    else:
        assert "对手或关键配角必须" in prompt and "切在动态悬崖边" in prompt
        assert "情绪余韵钩子" not in prompt
    if phase == "finale":
        assert "雨过天晴" in prompt and "大结局" in prompt


@pytest.mark.parametrize("genre", ["romance", "suspense"])
def test_genre_reflection_checks_readability_realism_and_romance_payoff(genre) -> None:
    from application.prompts.reflection_prompts import build_reflection_prompt

    prompt = build_reflection_prompt("她沉默了。", {}, [], "", 5, novel_type=genre)
    assert "反谜语人" in prompt and "时间线" in prompt
    assert "现实常识" in prompt and "无端审讯" in prompt and "must_fix" in prompt
    assert ("感情催化剂" in prompt) == (genre == "romance")


@pytest.mark.asyncio
async def test_genre_snapshot_retains_creative_brief_for_workbench_jobs() -> None:
    from types import SimpleNamespace
    from uuid import uuid4
    from application.workbench.contracts import MessageInput

    service, novel, *_ = _make_slow_beats_workbench()
    brief = {"tone": "克制而温暖"}
    novel.total_outline = SimpleNamespace(creative_brief=brief)
    novel.novel_type = "romance"
    service.repository.basis = AsyncMock(return_value={})
    service.repository.search = AsyncMock(return_value=[])
    service.repository.conversation = AsyncMock(return_value={"messages": []})
    snapshot = await service.snapshot(
        SimpleNamespace(tenant_id=uuid4()), novel.id, uuid4(), MessageInput(text="规划下一章", intent="outline"),
    )
    assert snapshot["creative_brief"] == brief


def test_expanded_taxonomy_and_genre_recipes():
    from application.prompts.genre_strategy import genre_strategy_block
    from application.prompts.chapter_writer_prompts import build_chapter_system_prompt
    from service.value_objects.genre_profile import get_genre_taxonomy

    types = {row['value']: {s['value'] for s in row['subgenres']} for row in get_genre_taxonomy()}
    assert len(types) == 12 and min(map(len, types.values())) >= 5
    assert 'esports_pro' in types['game_esports'] and 'rules_horror' in types['mystery_rules']
    assert {'modern_twist_romance', 'ancient_romance', 'republic_romance'} <= types['romance']
    brief = {'genre_context': {'subgenre': 'modern_twist_romance'}}
    assert '感情拉扯60%+规则悬念40%' in genre_strategy_block('romance', brief, 'chapter_writer')
    for kind in ('mystery_rules', 'horror'):
        assert '悬疑与推理：物证、信息与伏笔' in build_chapter_system_prompt(kind)


@pytest.mark.asyncio
async def test_workbench_style_profile_roundtrip_and_partial_sample_update():
    from types import SimpleNamespace
    from application.workbench.contracts import StyleProfileInput
    from application.workbench.service import _build_system_prompt, legacy_sources
    from application.workbench.style import merge_profile
    from service.value_objects.outline import Outline

    svc, novel, *_ = _make_slow_beats_workbench()
    ctx = SimpleNamespace(tenant_id='tenant')

    async def save(tenant, novel_id, patch):
        outline = novel.total_outline
        outline.creative_brief = merge_profile(outline.creative_brief, novel.novel_type, patch)
        return outline.creative_brief

    svc.repository.update_style_profile = save
    novel.total_outline = Outline(creative_brief={'core_premise': '失踪案', 'genre_context': {'tone': '冷峻'}})
    command = StyleProfileInput(style_rules=[' 短句 ', '', '短句', '长' * 104, *map(str, range(12))],
                                style_sample='雨' * 1300, subgenre='fair_play', narrative_pace='slow_burn')
    saved = await svc.update_style_profile(ctx, novel.id, command)
    assert saved == await svc.get_style_profile(ctx, novel.id)
    assert saved['style_rules'] == ['短句', '长' * 100, *map(str, range(8))]
    assert saved['style_sample'] == '雨' * 1200
    updated = await svc.update_style_profile(ctx, novel.id, StyleProfileInput(style_sample='雨打在窗沿。'))
    assert updated['style_rules'] == saved['style_rules'] and updated['subgenre'] == 'fair_play'
    brief = novel.total_outline.creative_brief
    assert brief['core_premise'] == '失踪案' and brief['genre_context']['tone'] == '冷峻'
    assert '雨打在窗沿' not in str(legacy_sources(novel))
    for intent in ('write', 'continue', 'rewrite'):
        prompt = _build_system_prompt(intent, 'suspense', creative_brief=brief)
        assert '短句' in prompt and '雨打在窗沿' in prompt and '严禁照搬' in prompt


def test_readability_density_and_paragraph_boundaries():
    from application.prose_polish import analyze_prose_readability

    def warnings(text):
        return ''.join(analyze_prose_readability(text)['warnings'])

    assert not warnings('她轻轻推门，缓缓走了进来。')
    assert '万能副词' not in warnings('轻轻' * 5 + '风' * 990)
    assert '万能副词' in warnings('缓缓' * 6 + '风' * 988)
    assert '对话标签' not in warnings('他说道：“走。”' * 5)
    assert '对话标签' in warnings('他说道：“走。”' * 3 + '“等。”' * 3)
    assert '砖头段' in warnings('风' * 221) and not warnings('风' * 220)
    assert '电报' in warnings('风响。\n' * 6) and not warnings('风响。\n' * 5)
    assert not warnings('风响。\n' * 4 + '“走。”\n' + '风响。\n' * 4)


def test_strand_balance_requires_consecutive_chapters():
    from application.narrative_guards import strand_balance_hint

    def hint(genre, strands):
        return strand_balance_hint({'strand_history': [
            {'chapter': i, 'strand': s} for i, s in enumerate(strands, 1)
        ]}, genre)

    assert '连续 2 章' in hint('romance', ['fire', 'quest', 'constellation'])
    assert '连续 5 章' in hint('urban', ['quest'] * 5)
    assert not hint('urban', ['quest'] * 4 + ['fire', 'quest'])
    assert not hint('romance', ['quest', 'fire']) and not strand_balance_hint({}, 'urban')


@pytest.mark.asyncio
async def test_beats_tuning_style_and_strand_are_in_single_call():
    from application.workbench.beats import generate_next_chapter_beats

    llm = AsyncMock()
    llm.structured_generate.return_value = {'beats': [{'location': '天台'}]}
    await generate_next_chapter_beats(
        llm, novel_type='romance', title='回声', chapter_number=3, guidance='', settings_text='',
        story_ledger={'strand_hint': '可写一段牵挂'}, memory_context='', previous_tail='',
        creative_brief={'style_sample': '云在动。'}, chapter_focus='fire', hook_preference='choice', word_budget='rich',
    )
    llm.structured_generate.assert_awaited_once()
    text = llm.structured_generate.call_args.kwargs['prompt']
    assert all(s in text for s in ('感情', '抉择', '4000–5000', '云在动。', '严禁照搬', '可写一段牵挂'))



def test_workbench_editorial_context_and_strand_retention():
    import json
    from application.narrative_guards import record_chapter_strand, strand_balance_hint
    from application.workbench.service import _assemble_snapshot_context, _build_job_prompt

    state = {"timeline": {"current_time": "23:47"}, "characters": [{"name": "甲", "inventory": ["13元", "车票"]}]}
    memory = f"<S层故事状态>\n{json.dumps(state)}\n<M层近期章节>\n第7班车\n<L层历史章节摘录>\n等了9分钟"
    context = _assemble_snapshot_context([], [], [], memory, 10)
    assert all(term in context for term in ("此刻现场与人物状态", "23:47", "13元", "车票", "近期剧情摘要", "前文关键线索"))
    prompt = _build_job_prompt({"context": context, "previous_tail_anchor": "最后一班车，23:49。"}, "续写")
    assert "<S层" not in prompt and prompt.endswith("最后一班车，23:49。\n\n【本次作者要求】\n续写")
    previous = {"strand_history": [{"chapter": n, "strand": "quest"} for n in range(1, 11)]}
    current = {"chapter_strand": "fire", "strand_history": [{"chapter": 5, "strand": "fire"}]}
    record_chapter_strand(json.dumps(previous), current, 11)
    assert current["strand_history"] == previous["strand_history"][1:] + [{"chapter": 11, "strand": "fire"}]
    assert not strand_balance_hint({**previous, "updated_through_chapter": 11}, "urban")


def test_originality_characters_and_grounded_jobs():
    from application.workbench.beats import build_originality_guard
    from application.workbench.quality_guards import inspect_grounded_setting

    guard = build_originality_guard("周砚舟", "romance")
    assert "砚" not in guard and "澜、沉、深、墨、渊、辞" in guard
    assert "真实存在" in guard and "真实存在" not in build_originality_guard("", "fantasy")
    assert "真实存在" in build_originality_guard("", "suspense")
    text = "实时复核裁判员周砚舟见到孟听澜，周砚舟停了下来。"
    issues = inspect_grounded_setting(text, "romance")
    assert len(issues) == 2 and "实时复核裁判员" in issues[0] and "姓名" in issues[1]
    assert not inspect_grounded_setting(text, "romance", "实时复核裁判员周砚舟")
    assert not inspect_grounded_setting("剧场舞台监督林小满和现场音响师许峥", "romance")
    assert not inspect_grounded_setting("记忆核验员", "fantasy")
    assert not inspect_grounded_setting("周砚舟和孟听澜", "urban")


def test_romance_memory_and_golden_three_are_isolated():
    import json
    from application.continuity import project_story_state
    from application.narrative_guards import golden_three_guidance_block, romance_relationship_block
    from application.prompts.memory_prompts import build_story_state_prompt
    from application.workbench.service import _assemble_snapshot_context

    raw = json.dumps({"characters": [{"name": "许峥", "voice_style": "短句反问"}],
                      "relationship_state": {"stage": "试探", "last_warm_moment": "帮她留灯"}})
    memory = f"<S层故事状态>\n{raw}"
    assert "口吻=短句反问" in project_story_state(raw, 1500)
    assert "帮她留灯" in romance_relationship_block(raw, "romance")
    assert "试探" in romance_relationship_block(memory, "romance")
    assert not romance_relationship_block(raw, "suspense")
    assert not romance_relationship_block('{}', "romance")
    for genre in ("romance", "suspense"):
        prompt = build_story_state_prompt(0, "留灯", "正文", novel_type=genre)
        assert ("voice_style" in prompt) == ("relationship_state" in prompt) == (genre == "romance")
    for number, anchor in enumerate(("500", "嘴硬心软", "小高潮"), 1):
        assert anchor in golden_three_guidance_block("romance", number)
        assert not golden_three_guidance_block("suspense", number)
    assert not golden_three_guidance_block("romance", 4)
    context = _assemble_snapshot_context([], [], [], memory, 0, novel_type="romance")
    assert "帮她留灯" in context and "500" in context


@pytest.mark.asyncio
async def test_romance_beats_include_guidance_and_warn_without_retry():
    from application.workbench.beats import generate_next_chapter_beats

    llm = AsyncMock()
    llm.structured_generate.return_value = {"beats": [{"characters": "记忆核验员与实时复核裁判员"}]}
    result = await generate_next_chapter_beats(
        llm, novel_type="romance", title="留灯", chapter_number=2, guidance="",
        settings_text="记忆核验员", story_ledger={"relationship_state": {"stage": "信任破冰"}},
        memory_context="", previous_tail="",
    )
    llm.structured_generate.assert_awaited_once()
    prompt = llm.structured_generate.call_args.kwargs["prompt"]
    assert "嘴硬心软" in prompt and "【当前感情温度与关系进度】" in prompt and "信任破冰" in prompt
    assert "实时复核裁判员" in result["warnings"][0] and "记忆核验员" not in result["warnings"][0]


def test_romance_tone_and_dialogue_thresholds():
    from application.prose_polish import analyze_prose_readability

    def warnings(text, genre="romance"):
        return "".join(analyze_prose_readability(text, novel_type=genre)["warnings"])

    text = "协议收据笔录审讯" * 125
    for phrase in ("事务/调查词汇偏密", "言情章节对话占比偏低"):
        assert phrase in warnings(text) and phrase not in warnings(text, "suspense")
    assert "事务/调查" not in warnings("协议" * 3 + "风" * 494)
    assert "事务/调查" in warnings("协议" * 4 + "风" * 492)
    assert "言情章节" not in warnings("“" + "好" * 198 + "”" + "风" * 800)


def test_romance_quality_benchmark_checks_six_dimensions(tmp_path):
    from scripts.romance_quality_benchmark import evaluate_chapters, read_chapters

    bad = "实时复核裁判员" + "协议收据" * 300
    result = evaluate_chapters([{"title": f"第{i}章 相遇", "content": bad} for i in (1, 2)])
    assert not result["passed"] and len(result["dimensions"]) == 6
    assert not result["dimensions"]["romance_tone_balance"]["passed"]
    assert not result["dimensions"]["grounded_setting"]["passed"]
    assert any("重复" in issue for issue in result["improvements"])
    body = "林小满把伞往他那边挪了挪。“你怎么知道我今天要加班？”许峥笑了笑，把手里的纸袋递给她。“猜的，趁热吃。”\n" * 50
    export = tmp_path / "小说.txt"
    export.write_text(f"书名\n第一章 雨夜\n{body}第2章 留灯\n{body}", encoding="utf-8")
    chapters = read_chapters(export)
    assert len(chapters) == 2 and evaluate_chapters(chapters)["passed"]
    assert not evaluate_chapters([])["passed"]
    folder = tmp_path / "chapters"
    folder.mkdir()
    for i in (10, 2):
        (folder / f"{i}.md").write_text(f"# 第{i}章 夜班{i}\n{body}", encoding="utf-8")
    assert read_chapters(folder)[0]["title"].endswith("夜班2")


@pytest.mark.asyncio
async def test_genre_relationship_only_ledger_does_not_leak_into_other_genres():
    from application.workbench.beats import generate_next_chapter_beats
    from service.value_objects.novel_type import NovelType

    llm = AsyncMock()
    llm.structured_generate.return_value = {"beats": [{"location": "车站"}]}
    for genre in NovelType:
        if genre.value == "romance":
            continue
        await generate_next_chapter_beats(
            llm, novel_type=genre.value, title="到站", chapter_number=1, guidance="", settings_text="",
            story_ledger={"relationship_state": {"stage": "试探期留灯"}}, memory_context="", previous_tail="",
        )
        prompt = llm.structured_generate.await_args.kwargs["prompt"]
        assert "试探期留灯" not in prompt and "【黄金三章·" not in prompt
        assert "【当前感情温度与关系进度】" not in prompt


@pytest.mark.asyncio
async def test_workbench_romance_ledger_returns_voice_and_relationship_after_chapter_three():
    import json
    from types import SimpleNamespace
    from application.workbench.service import WorkbenchService, _assemble_snapshot_context

    novels, memory = AsyncMock(), AsyncMock()
    novels.find_by_id_with_chapters.return_value = SimpleNamespace(novel_type="romance", chapters=[1, 2, 3])
    state = {"characters": [{"name": "许峥", "voice_style": "嘴硬心软"}],
             "relationship_state": {"stage": "信任破冰", "unspoken_feelings": "想再陪她走一站"}}
    raw = "<S层故事状态>\n" + json.dumps(state, ensure_ascii=False)
    memory.get_hierarchical_context.return_value = raw
    service = WorkbenchService(None, novels, None, None, memory)
    ledger = await service.story_ledger(SimpleNamespace(tenant_id="test"), "novel")
    assert ledger["relationship_state"] == state["relationship_state"]
    assert ledger["characters"][0]["voice_style"] == "嘴硬心软"
    context = _assemble_snapshot_context([], [], [], raw, 3, novel_type="romance")
    assert "想再陪她走一站" in context and "口吻=嘴硬心软" in context and "【黄金三章·" not in context
    other = _assemble_snapshot_context([], [], [], raw, 1, novel_type="suspense")
    assert "想再陪她走一站" not in other and "口吻=嘴硬心软" not in other
