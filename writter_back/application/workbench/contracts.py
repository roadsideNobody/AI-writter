from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator

AssetKind = Literal["idea", "world", "character", "outline", "chapter", "reference"]
Intent = Literal["discuss", "setting", "outline", "write", "continue", "rewrite", "review"]


class WorkbenchConflict(Exception):
    pass


class Contract(BaseModel):
    model_config = ConfigDict(extra="forbid")


class AssetInput(Contract):
    title: str = Field(min_length=1, max_length=240)
    kind: AssetKind
    content: str = Field(min_length=1, max_length=100000)
    source_message_id: UUID | None = None

    @field_validator("title", "content")
    @classmethod
    def nonblank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("内容不能为空")
        return value


class AssetEdit(AssetInput):
    expected_version: int = Field(ge=1)


class MessageInput(Contract):
    text: str = Field(min_length=1, max_length=20000)
    intent: Intent = "discuss"
    isolate_history: bool = False
    reference_ids: list[UUID] = Field(default_factory=list, max_length=20)
    chapter_index: int | None = Field(default=None, ge=0, le=199)
    target_chapter_id: UUID | None = None

    @field_validator("text")
    @classmethod
    def nonblank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("请求不能为空")
        return value


class AdoptInput(Contract):
    expected_version: int = Field(ge=1)
    acceptance: Literal["reviewed", "with_issues", "unreviewed"] = "reviewed"
    chapter_index: int | None = Field(default=None, ge=0, le=199)
    target_chapter_id: UUID | None = None
    expected_chapter_version: int | None = Field(default=None, ge=1)


SpanPatchMode = Literal["de_ai", "dialogue", "conflict", "tighten", "custom"]
StoryPhase = Literal["expanding", "converging", "finale"]
ForeshadowingPriority = Literal["major", "minor"]
ForeshadowingStatus = Literal["open", "resolved", "ignored"]


class SpanPatchInput(Contract):
    expected_version: int = Field(ge=1)
    start: int = Field(ge=0, le=100000)
    end: int = Field(ge=1, le=100000)
    mode: SpanPatchMode = "custom"
    instruction: str = Field(default="", max_length=2000)


class StyleProfileInput(Contract):
    style_rules: list[str] = Field(default_factory=list)
    style_sample: str = ""
    subgenre: str = Field(default="", max_length=80)
    narrative_pace: str = Field(default="balanced", max_length=80)

    @field_validator("style_rules")
    @classmethod
    def normalize_rules(cls, values: list[str]) -> list[str]:
        clean = (line.strip()[:100].rstrip() for line in values)
        return list(dict.fromkeys(line for line in clean if line))[:10]

    @field_validator("style_sample")
    @classmethod
    def normalize_sample(cls, value: str) -> str:
        return value.strip()[:1200].rstrip()


class NextChapterBeatsInput(Contract):
    chapter_focus: Literal["auto", "quest", "fire", "transition"] = "auto"
    hook_preference: Literal["auto", "emotion", "desire", "choice", "crisis"] = "auto"
    word_budget: Literal["crisp", "rich"] = "crisp"
    conversation_id: UUID | None = None
    guidance: str = Field(default="", max_length=2000)
    reference_ids: list[UUID] = Field(default_factory=list, max_length=20)
    selected_foreshadowing_ids: list[str] = Field(default_factory=list, max_length=6)
    story_phase: StoryPhase | None = None


class StoryPhaseInput(Contract):
    story_phase: StoryPhase
    target_chapters: int | None = Field(default=None, ge=1, le=500)


class ForeshadowingUpdateInput(Contract):
    priority: ForeshadowingPriority | None = None
    status: ForeshadowingStatus | None = None
