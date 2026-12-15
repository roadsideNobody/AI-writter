"""Authoritative genre taxonomy and prompt strategy profiles."""

from __future__ import annotations

from dataclasses import asdict, dataclass
import json
from pathlib import Path
from typing import Any

from service.value_objects.novel_type import NovelType


@dataclass(frozen=True)
class GenreOption:
    """Selectable genre refinement option."""

    value: str
    label: str
    description: str = ""


@dataclass(frozen=True)
class GenreProfile:
    """Genre taxonomy plus AIGC strategy axes for prompt rendering."""

    value: str
    label: str
    description: str
    subgenres: tuple[GenreOption, ...]
    reader_experiences: tuple[GenreOption, ...]
    pace_options: tuple[GenreOption, ...]
    prompt_axes: dict[str, Any]

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


PACE_OPTIONS = (
    GenreOption("hook_dense", "强钩子快节奏", "高频转折，章节开合都给出明确压力。"),
    GenreOption("balanced", "起伏均衡", "推进、铺垫和情绪回响保持稳定比例。"),
    GenreOption("slow_burn", "慢热蓄压", "延长铺垫和心理变化，阶段性释放张力。"),
    GenreOption("episodic", "单元推进", "用单元事件持续兑现核心类型快感。"),
)


GENRE_PROFILES: tuple[GenreProfile, ...] = (
    GenreProfile(
        value=NovelType.SUSPENSE.value,
        label="悬疑",
        description="围绕谜团、线索、误导和真相回收建立阅读驱动力。",
        subgenres=(
            GenreOption("cold_case", "旧案重启", "历史伤口被新证据重新打开。"),
            GenreOption("fair_play", "本格推理", "线索公平呈现，读者可同步推理。"),
            GenreOption("social_suspense", "社会派悬疑", "案件背后牵出制度、阶层或伦理压力。"),
            GenreOption("psychological_suspense", "心理悬疑", "认知偏差和心理防御推动谜团。"),
            GenreOption("suspense_twist", "悬疑脑洞", "异常设定下仍能从已知线索推出答案。"),
            GenreOption("female_suspense", "情感悬疑", "亲密关系中的隐瞒带来认知翻转。"),
        ),
        reader_experiences=(
            GenreOption("clue_puzzle", "线索推理", "持续获得可验证线索和误导。"),
            GenreOption("truth_shock", "真相震荡", "阶段性反转改变读者对事实的理解。"),
            GenreOption("emotional_echo", "情感回响", "真相揭开后兑现人物关系和创伤余波。"),
        ),
        pace_options=PACE_OPTIONS,
        prompt_axes={
            "reader_promise": "线索、误导、嫌疑关系和阶段性真相必须持续推进。",
            "plot_engine": "用证据链和认知差驱动剧情，不靠作者突然揭晓。",
            "style_constraints": "叙述克制，细节可验证，少解释动机，多呈现判断。",
            "chapter_focus": "每章至少改变线索、嫌疑、风险或主角认知之一。",
            "review_focus": "检查线索公平性、误导合理性和真相阶梯是否兑现。",
            "avoid_solutions": ["突发黑影", "梦境解释", "陌生人突然自白", "作者视角硬反转"],
        },
    ),
    GenreProfile(
        value=NovelType.SCI_FI.value,
        label="科幻",
        description="从核心科学假设出发，推演技术边界和社会后果。",
        subgenres=(
            GenreOption("near_future", "近未来", "现实技术继续演化后的社会切面。"),
            GenreOption("space_opera", "星际冒险", "文明尺度上的探索、冲突和选择。"),
            GenreOption("ai_society", "AI社会", "智能系统改变身份、劳动和权力结构。"),
            GenreOption("wasteland_rebuild", "废土重建", "灾后秩序与资源分配重塑文明。"),
            GenreOption("apocalypse_survival", "末世求生", "资源紧缺考验协作与底线。"),
        ),
        reader_experiences=(
            GenreOption("concept_wonder", "概念震撼", "核心设定带来新鲜认知冲击。"),
            GenreOption("speculative_logic", "设定推演", "规则变化产生连锁后果。"),
            GenreOption("civilization_cost", "文明代价", "选择背后有制度和伦理成本。"),
        ),
        pace_options=PACE_OPTIONS,
        prompt_axes={
            "reader_promise": "持续兑现设定奇观、推演后果和文明层面的选择成本。",
            "plot_engine": "让技术边界、资源限制和社会制度共同制造冲突。",
            "style_constraints": "术语服务因果，避免堆概念；每个设定都要产生行动后果。",
            "chapter_focus": "每章暴露一项规则、代价或社会后果。",
            "review_focus": "检查科学假设、限制、代价和剧情后果是否闭合。",
            "avoid_solutions": ["万能科技", "术语堆砌", "无代价升级", "规则临时改写"],
        },
    ),
    GenreProfile(
        value=NovelType.ROMANCE.value,
        label="言情",
        description="以关系变化、情绪张力和亲密兑现驱动阅读期待。",
        subgenres=(
            GenreOption("sweet_romance", "甜宠日常", "关系稳定升温，冲突服务亲密感。"),
            GenreOption("slow_burn_romance", "慢热拉扯", "用误解、克制和试探推动关系。"),
            GenreOption("second_chance", "破镜重圆", "旧伤和新选择共同考验复合可能。"),
            GenreOption("workplace_romance", "职场婚恋", "职业利益与私人情感交叉施压。"),
            GenreOption("modern_twist_romance", "现言脑洞", "时间回溯、读心或规则恋爱考验真心。"),
            GenreOption("ancient_romance", "古言宅斗", "家族礼法和姻缘选择互相牵动。"),
            GenreOption("republic_romance", "民国言情", "时代变局逼迫恋人取舍。"),
        ),
        reader_experiences=(
            GenreOption("emotional_tension", "情感拉扯", "靠潜台词、误判和选择制造张力。"),
            GenreOption("intimacy_payoff", "亲密兑现", "关键行动证明关系变化。"),
            GenreOption("mutual_healing", "互相治愈", "双方缺口被看见并付出代价修补。"),
        ),
        pace_options=PACE_OPTIONS,
        prompt_axes={
            "reader_promise": "持续兑现关系阶段、情绪递进和亲密行动。",
            "plot_engine": "让欲望、误解、现实阻力和旧伤推动关系变化。",
            "style_constraints": "重潜台词和选择，少用抽象情绪说明替代互动。",
            "chapter_focus": "每章必须改变关系距离、信任程度或情感风险。",
            "review_focus": "检查情绪递进、关系代价和亲密兑现是否可感。",
            "avoid_solutions": ["无代价误会", "强行撒糖", "单方工具人", "只虐不变"],
        },
    ),
    GenreProfile(
        value=NovelType.FANTASY.value,
        label="奇幻",
        description="用异世界规则、奇观探索和命运选择建立史诗感。",
        subgenres=(
            GenreOption("epic_fantasy", "西幻史诗", "多势力和命运主线逐卷展开。"),
            GenreOption("dark_fantasy", "暗黑奇幻", "力量诱惑伴随道德和生存代价。"),
            GenreOption("magic_academy", "学院流", "学习、竞争和规则探索并进。"),
            GenreOption("portal_fantasy", "异世穿越", "外来视角冲击陌生秩序。"),
            GenreOption("high_martial", "高武升级", "修炼与实战检验成长。"),
            GenreOption("cthulhu_mystery", "克苏鲁诡秘", "认知越过边界就要付出代价。"),
        ),
        reader_experiences=(
            GenreOption("wonder_exploration", "奇观探索", "持续发现陌生规则和地域。"),
            GenreOption("power_discovery", "力量发现", "能力边界随代价逐步展开。"),
            GenreOption("destiny_choice", "命运抉择", "个人选择影响更大秩序。"),
        ),
        pace_options=PACE_OPTIONS,
        prompt_axes={
            "reader_promise": "持续兑现奇观、规则发现、力量代价和命运压力。",
            "plot_engine": "让世界规则、势力目标和能力限制共同驱动冲突。",
            "style_constraints": "奇观描写必须服务选择、风险或关系，不做静态设定展览。",
            "chapter_focus": "每章推进一项规则理解、势力关系或能力代价。",
            "review_focus": "检查世界规则是否稳定，奇观是否参与剧情。",
            "avoid_solutions": ["临时魔法解围", "设定说明过载", "力量无代价", "势力动机空泛"],
        },
    ),
    GenreProfile(
        value=NovelType.WUXIA.value,
        label="武侠",
        description="以江湖规矩、师承恩怨和侠义选择组织冲突。",
        subgenres=(
            GenreOption("jianghu_grudge", "江湖恩怨", "旧仇新债推动人物抉择。"),
            GenreOption("sect_conflict", "门派争斗", "师承、规矩和利益冲突交错。"),
            GenreOption("wuxia_mystery", "侠义探案", "江湖规则中追索真相。"),
            GenreOption("martial_growth", "武学成长", "招式、心性和江湖责任共同升级。"),
            GenreOption("wandering_knight", "浪迹江湖", "行走各地，在人情与道义间做选择。"),
        ),
        reader_experiences=(
            GenreOption("chivalric_choice", "侠义选择", "义利之间做出有代价的判断。"),
            GenreOption("duel_payoff", "交锋兑现", "武学风格和人格在交手中显形。"),
            GenreOption("grudge_resolution", "恩怨了结", "关系债和旧案逐步清算。"),
        ),
        pace_options=PACE_OPTIONS,
        prompt_axes={
            "reader_promise": "持续兑现江湖规矩、武学交锋、恩怨因果和侠义选择。",
            "plot_engine": "让门派利益、师承债务和人格底线制造冲突。",
            "style_constraints": "招式写法体现性格与局势，不把武侠写成换皮玄幻。",
            "chapter_focus": "每章改变一项江湖关系、名声、债务或武学认知。",
            "review_focus": "检查江湖规矩、师承逻辑和侠义代价是否成立。",
            "avoid_solutions": ["法术化武功", "无规矩江湖", "空喊侠义", "招式流水账"],
        },
    ),
    GenreProfile(
        value=NovelType.XIANXIA.value,
        label="仙侠",
        description="以境界体系、道心考验和资源争夺推动长期升级。",
        subgenres=(
            GenreOption("cultivation_progression", "凡人修仙", "境界突破和资源争夺递进。"),
            GenreOption("sect_survival", "宗门求存", "宗门利益与个人道途互相牵制。"),
            GenreOption("daoheart_trial", "道心问道", "力量增长伴随价值考验。"),
            GenreOption("immortal_politics", "仙门权谋", "仙门秩序、血脉和资源暗战。"),
            GenreOption("cautious_longevity", "苟道长生", "用时间积累与避险换取长生。"),
        ),
        reader_experiences=(
            GenreOption("level_payoff", "升级兑现", "突破带来能力和地位变化。"),
            GenreOption("daoheart_pressure", "道心考验", "选择影响道途和人格边界。"),
            GenreOption("resource_rivalry", "资源争夺", "灵脉、法宝和传承引发博弈。"),
        ),
        pace_options=PACE_OPTIONS,
        prompt_axes={
            "reader_promise": "持续兑现境界推进、资源竞争、道心代价和因果清算。",
            "plot_engine": "让修行资源、宗门规则、因果代价和对手目标共同施压。",
            "style_constraints": "力量必须有边界和代价，突破要来自积累与选择。",
            "chapter_focus": "每章推进境界认知、资源格局、道心压力或宗门关系。",
            "review_focus": "检查境界体系、资源逻辑和突破代价是否稳定。",
            "avoid_solutions": ["临场开挂", "境界通胀", "法宝万能", "天降传承无代价"],
        },
    ),
    GenreProfile(
        value=NovelType.URBAN.value,
        label="都市",
        description="以现实资源、人情规则和身份差制造现代冲突。",
        subgenres=(
            GenreOption("urban_brainhole", "都市脑洞/系统", "新能力改变现实困局。"),
            GenreOption("urban_daily", "都市日常/种田", "经营生活带来点滴收获。"),
            GenreOption("livestream", "直播文", "镜头内外的反差改变舆论。"),
            GenreOption("era_realistic", "年代现实", "时代机会改变家庭与个人命运。"),
            GenreOption("workplace_game", "职场商战", "组织规则和职业利益持续施压。"),
            GenreOption("urban_power", "都市异能", "异常能力进入现实秩序。"),
            GenreOption("family_business", "家族商战", "亲缘、资本和声誉互相牵制。"),
            GenreOption("realistic_emotion", "现实情感", "生活压力推动关系变化。"),
        ),
        reader_experiences=(
            GenreOption("status_reversal", "身份翻转", "地位、资源或认知发生逆转。"),
            GenreOption("realistic_game", "现实博弈", "规则内的取舍与反击。"),
            GenreOption("social_pressure", "人情压力", "关系网和现实成本逼迫选择。"),
        ),
        pace_options=PACE_OPTIONS,
        prompt_axes={
            "reader_promise": "持续兑现身份差、资源博弈、现实压力和阶段性反击。",
            "plot_engine": "让职业、金钱、人情、阶层和制度规则产生实际阻力。",
            "style_constraints": "现代细节要准确具体，避免空泛霸总和无摩擦爽点。",
            "chapter_focus": "每章改变资源、关系、舆论、职位或现实选择空间。",
            "review_focus": "检查现实规则、资源流动和人物处境是否可信。",
            "avoid_solutions": ["空泛霸总", "无成本翻盘", "工具人反派", "现实规则缺席"],
        },
    ),
    GenreProfile(
        value=NovelType.HISTORY.value,
        label="历史",
        description="在时代制度、信息速度和阶层边界内推动人物命运。",
        subgenres=(
            GenreOption("court_intrigue", "朝堂权谋", "制度、人事和派系互相制衡。"),
            GenreOption("historical_turn", "历史转折", "人物卷入关键时代节点。"),
            GenreOption("war_strategy", "战争谋略", "补给、地形和军心决定胜负。"),
            GenreOption("commoner_rise", "小人物逆袭", "阶层缝隙中争取生存和尊严。"),
            GenreOption("historical_brainhole", "架空种田/基建", "技术与组织改变民生。"),
            GenreOption("spy_war", "谍战风云", "身份与信任在信息差中反复受考验。"),
        ),
        reader_experiences=(
            GenreOption("institution_pressure", "制度压力", "时代规则限制每个选择。"),
            GenreOption("strategy_win", "谋略胜利", "信息、资源和人心布局兑现。"),
            GenreOption("era_destiny", "时代命运", "个人命运与历史浪潮互相映照。"),
        ),
        pace_options=PACE_OPTIONS,
        prompt_axes={
            "reader_promise": "持续兑现制度压力、谋略布局、时代限制和命运回响。",
            "plot_engine": "让礼法、官制、军政、阶层和信息传播速度制造冲突。",
            "style_constraints": "称谓、礼制和物质条件要服从时代，不使用现代口吻偷懒。",
            "chapter_focus": "每章改变权力关系、信息优势、制度处境或民心筹码。",
            "review_focus": "检查史实边界、制度逻辑和时代语言是否稳定。",
            "avoid_solutions": ["现代观念直塞", "制度背景乱用", "信息传播超速", "称谓礼制混乱"],
        },
    ),
    GenreProfile(
        value=NovelType.HORROR.value,
        label="惊悚",
        description="通过安全感剥夺、空间限制和未知压力制造持续恐惧。",
        subgenres=(
            GenreOption("closed_space", "封闭空间", "有限空间内安全边界不断收缩。"),
            GenreOption("folk_horror", "民俗怪谈", "地方禁忌和仪式规则制造恐惧。"),
            GenreOption("psychological_horror", "心理惊悚", "感知不可靠和心理裂缝升级。"),
            GenreOption("survival_escape", "逃生求生", "资源耗尽与追逐压力推进剧情。"),
            GenreOption("urban_legend", "都市传说", "熟悉的街区逐步出现异样。"),
        ),
        reader_experiences=(
            GenreOption("safety_loss", "安全感剥夺", "熟悉秩序逐步失效。"),
            GenreOption("fear_escalation", "恐惧升级", "异常从边缘迹象变成直接威胁。"),
            GenreOption("escape_pressure", "逃生压力", "每个选择都缩短安全余量。"),
        ),
        pace_options=PACE_OPTIONS,
        prompt_axes={
            "reader_promise": "持续兑现安全感剥夺、异常升级和逃生代价。",
            "plot_engine": "让空间限制、规则禁忌、资源消耗和认知不确定共同施压。",
            "style_constraints": "恐惧来自可感细节和选择后果，不只依赖惊吓名词。",
            "chapter_focus": "每章降低一层安全感，暴露一条规则或付出一次逃生代价。",
            "review_focus": "检查恐惧递进、规则稳定和安全边界变化是否明确。",
            "avoid_solutions": ["单纯吓人", "无规则怪物", "反复黑影", "梦醒解释"],
        },
    ),
    GenreProfile(
        value=NovelType.COMEDY.value,
        label="喜剧",
        description="用人物执念、身份错位和包袱回收产生轻快推进力。",
        subgenres=(
            GenreOption("identity_mismatch", "身份错位", "角色认知差带来连续误会。"),
            GenreOption("workplace_comedy", "职场喜剧", "组织规则和个人执念互相碰撞。"),
            GenreOption("family_comedy", "家庭喜剧", "亲密关系里的误会和和解。"),
            GenreOption("absurd_adventure", "荒诞冒险", "荒诞事件仍遵守内部因果。"),
            GenreOption("campus_comedy", "校园喜剧", "同窗相处的反差与成长。"),
        ),
        reader_experiences=(
            GenreOption("contrast_laugh", "反差笑点", "身份、语气或行动预期被反转。"),
            GenreOption("misunderstanding_chain", "误会升级", "误解形成连锁后果。"),
            GenreOption("warm_release", "温暖释放", "笑点之后兑现关系或成长。"),
        ),
        pace_options=PACE_OPTIONS,
        prompt_axes={
            "reader_promise": "持续兑现反差、误会升级、包袱回收和温暖落点。",
            "plot_engine": "让人物执念、信息差和社会场景规则制造笑点后果。",
            "style_constraints": "笑点必须推动剧情或关系，不写可删除的孤立段子。",
            "chapter_focus": "每章建立、升级或回收一个包袱，并推动实际状态变化。",
            "review_focus": "检查笑点机制、误会链和剧情推进是否互相绑定。",
            "avoid_solutions": ["只写段子", "低级谐音堆砌", "无后果误会", "人物降智"],
        },
    ),
    GenreProfile(
        value=NovelType.MYSTERY_RULES.value, label="无限流/怪谈",
        description="由异常规则、有限信息和通关代价推动求生。",
        subgenres=(
            GenreOption("rules_horror", "规则怪谈", "从矛盾守则中辨认生路。"),
            GenreOption("infinite_flow", "无限副本", "跨副本积累能力与线索。"),
            GenreOption("survival_game", "逃生游戏", "资源和期限迫使团队取舍。"),
            GenreOption("folk_taboo", "民俗怪谈", "地方习俗背后藏着禁忌。"),
            GenreOption("time_loop_escape", "循环逃生", "每次重来验证一个新变量。"),
        ),
        reader_experiences=(GenreOption("rule_discovery", "破解规则"), GenreOption("narrow_escape", "绝处逢生")),
        pace_options=PACE_OPTIONS,
        prompt_axes={
            "reader_promise": "读者能凭已知信息推断下一步生路。", "plot_engine": "观察异常、验证猜想、承担代价。",
            "style_constraints": "以具体反常细节制造不安。", "chapter_focus": "验证或排除一种推断。",
            "review_focus": "检查规则、例外和代价是否有据可查。", "avoid_solutions": ["临时改规则", "无条件重置"],
        },
    ),
    GenreProfile(
        value=NovelType.GAME_ESPORTS.value, label="游戏/电竞",
        description="用竞技对抗、策略变化和团队磨合兑现成长。",
        subgenres=(
            GenreOption("esports_pro", "职业电竞", "职业赛场的协作和临场判断。"),
            GenreOption("vrmmo_strategy", "网游攻略", "用机制理解突破关卡。"),
            GenreOption("sports_arena", "体育竞技", "训练积累在赛场见分晓。"),
            GenreOption("global_dungeon", "全民副本", "副本资源重塑社会分工。"),
            GenreOption("game_livestream", "游戏直播", "操作与观众预期形成反差。"),
        ),
        reader_experiences=(GenreOption("outplay", "战术反转"), GenreOption("team_growth", "团队成长")),
        pace_options=PACE_OPTIONS,
        prompt_axes={
            "reader_promise": "让读者看懂关键决策如何改变胜负。", "plot_engine": "对局目标、资源取舍和对手反制交替推进。",
            "style_constraints": "通过局势变化解释术语。", "chapter_focus": "用一次决策检验训练或默契。",
            "review_focus": "核对赛制、比分和能力边界。", "avoid_solutions": ["对手降智", "数据刷屏"],
        },
    ),
)


def _load_external_profiles() -> tuple[GenreProfile, ...]:
    try:
        from config import settings
        if not settings.GENRE_PROFILE_ROOT:
            return GENRE_PROFILES
        path = Path(settings.GENRE_PROFILE_ROOT).expanduser().resolve()
        if path.is_dir():
            path = path / "genres.json"
        raw = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(raw, list):
            raise ValueError("类型配置必须是数组")
        result = []
        for item in raw:
            if not isinstance(item, dict):
                raise ValueError("类型配置项必须是对象")
            result.append(GenreProfile(
                value=str(item["value"]),
                label=str(item["label"]),
                description=str(item.get("description", "")),
                subgenres=tuple(GenreOption(**option) for option in item.get("subgenres", [])),
                reader_experiences=tuple(
                    GenreOption(**option) for option in item.get("reader_experiences", [])
                ),
                pace_options=tuple(GenreOption(**option) for option in item.get("pace_options", PACE_OPTIONS)),
                prompt_axes=dict(item.get("prompt_axes", {})),
            ))
        if not result:
            raise ValueError("类型配置不能为空")
        return tuple(result)
    except (OSError, UnicodeError, json.JSONDecodeError, KeyError, TypeError, ValueError):
        return GENRE_PROFILES


def _profiles() -> tuple[GenreProfile, ...]:
    return _load_external_profiles()


def get_genre_profile(value: str) -> GenreProfile | None:
    """Resolve a profile by stored value or display label."""
    key = str(value or "").strip()
    profiles = _profiles()
    return next((profile for profile in profiles if profile.value == key or profile.label == key), None)


def get_genre_taxonomy() -> list[dict[str, Any]]:
    """Return serializable genre taxonomy in display order."""
    return [profile.to_dict() for profile in _profiles()]
