import type { ChapterSummary } from './novel'

export type WorkbenchAssetKind = 'idea' | 'world' | 'character' | 'outline' | 'chapter' | 'reference'
export type WorkbenchIntent = 'discuss' | 'setting' | 'outline' | 'write' | 'continue' | 'rewrite' | 'review'
export type AdoptionAcceptance = 'reviewed' | 'with_issues' | 'unreviewed'
export type StoryPhase = 'expanding' | 'converging' | 'finale'

export interface WorkbenchConversation {
  id: string
  title: string
  created_at: string
  updated_at: string
}

export interface WorkbenchSource {
  source_type: string
  source_id: string
  title: string
  version: number
  start: number
  end: number
  text: string
  score: number
}

export interface WorkbenchPreviousAttempt {
  content: string
  status: string
}

export interface WorkbenchMessage {
  id: string
  conversation_id: string
  role: 'user' | 'assistant' | 'system' | string
  content: string
  status: string
  intent: WorkbenchIntent | string | null
  sources: WorkbenchSource[]
  job_id: string | null
  chapter_index?: number | null
  target_chapter_id?: string | null
  retrieval_available?: boolean
  previous_attempts?: WorkbenchPreviousAttempt[]
  created_at: string
}

export interface WorkbenchJob {
  id: string
  conversation_id: string
  message_id: string
  status: string
  content: string
  error: string | null
  sources: WorkbenchSource[]
  intent: WorkbenchIntent | string
  chapter_index: number | null
  target_chapter_id: string | null
  retrieval_available?: boolean
  previous_attempts?: WorkbenchPreviousAttempt[]
  created_at: string
  updated_at: string
}

export interface AssetReviewGate {
  decision?: string
  score?: number
  [key: string]: unknown
}

export interface AssetReviewIssue {
  severity?: string
  description?: string
  suggestion?: string
  evidence?: string
  [key: string]: unknown
}

export interface AssetReview {
  asset_version: number
  basis: string
  gate: AssetReviewGate
  issues: AssetReviewIssue[]
  content_hash: string
}

export interface WorkbenchAsset {
  id: string
  title: string
  kind: WorkbenchAssetKind
  content: string
  version: number
  source_message_id: string | null
  provenance: Record<string, unknown> | null
  review: AssetReview | null
  adopted_chapter_id: string | null
  created_at: string
  updated_at: string
}

export interface WorkbenchOverview {
  novel: { id: string; title?: string; novel_type: string; story_phase?: StoryPhase; target_chapters?: number }
  conversations: WorkbenchConversation[]
  assets: WorkbenchAsset[]
  chapters: ChapterSummary[]
  legacy_sources: WorkbenchSource[]
  enabled: boolean
}

export interface WorkbenchSearchResponse {
  hits: WorkbenchSource[]
  available: boolean
}

export interface ConversationDetail {
  conversation: WorkbenchConversation
  messages: WorkbenchMessage[]
}

export interface CreateMessageRequest {
  text: string
  isolate_history?: boolean
  intent: WorkbenchIntent
  reference_ids: string[]
  chapter_index?: number
  target_chapter_id?: string
}

export interface AssetMutationRequest {
  title: string
  kind: WorkbenchAssetKind
  content: string
}

export interface AdoptionRequest {
  expected_version: number
  acceptance: AdoptionAcceptance
  chapter_index?: number
  target_chapter_id?: string
  expected_chapter_version?: number
}

export interface AdoptionReceipt {
  chapter_id: string
  chapter_index: number
  chapter_version: number
  asset_version: number
  review_status: string
}

export type SpanPatchMode = 'de_ai' | 'dialogue' | 'conflict' | 'tighten' | 'custom'

export interface ReadabilityMetrics {
  word_count: number
  dialogue_count: number
  dialogue_ratio: number
  first_dialogue_offset: number
  longest_dialogue_gap: number
  cliche_hits: Array<{ phrase: string; count: number }>
  cliche_total: number
  warnings: string[]
}

export interface SpanPatchRequest {
  expected_version: number
  start: number
  end: number
  mode: SpanPatchMode
  instruction?: string
}

export interface SpanPatchResponse {
  asset_id: string
  asset_version: number
  start: number
  end: number
  original_span: string
  replacement_span: string
  readability_before: ReadabilityMetrics
  readability_after: ReadabilityMetrics
}

export interface StyleProfile {
  subgenre: string
  narrative_pace: string
  style_rules: string[]
  style_sample: string
}

export interface StoryLedgerResponse {
  relationship_state?: {
    stage?: string
    tension_source?: string
    last_warm_moment?: string
    unspoken_feelings?: string
  }
  strand_hint?: string
  chapter_count: number
  target_chapters?: number
  story_phase?: StoryPhase
  near_ending?: boolean
  updated_through_chapter: number
  timeline: { current_time?: string; elapsed?: string; sequence_notes?: string[] }
  locations: Array<{ character?: string; location?: string; since_chapter?: number }>
  characters: Array<{
    name?: string
    physical_state?: string
    emotional_state?: string
    goal?: string
    voice_style?: string
    arc_stage?: string
    core_belief?: string
    last_shift_chapter?: number
    stagnant_chapters?: number
    arc_stagnant?: boolean
    knowledge?: string[]
    unknown_to_character?: string[]
    inventory?: string[]
    relationships?: string[] | Record<string, string>
  }>
  open_conflicts: Array<{ id?: string; description?: string; introduced_chapter?: number; status?: string }>
  foreshadowing: Array<{
    id?: string
    description?: string
    introduced_chapter?: number
    target_chapter?: number | null
    priority?: 'major' | 'minor'
    status?: string
    due_soon?: boolean
  }>
  recent_narrative_patterns?: Array<{
    chapter_number?: number
    opening_type?: string
    conflict_method?: string
    resolution_method?: string
    ending_mode?: string
  }>
  revealed_secrets: string[]
  unrevealed_secrets: string[]
}

export interface ChapterBeatCard {
  location: string
  characters: string
  opponent_move: string
  protagonist_action: string
  dialogue_focus: string
  outcome: string
}

export interface PacingTuning {
  chapter_focus: 'auto' | 'quest' | 'fire' | 'transition'
  hook_preference: 'auto' | 'emotion' | 'desire' | 'choice' | 'crisis'
  word_budget: 'crisp' | 'rich'
}

export interface NextChapterBeatsRequest extends Partial<PacingTuning> {
  guidance: string
  conversation_id?: string
  reference_ids: string[]
  selected_foreshadowing_ids?: string[]
  story_phase?: StoryPhase
}

export interface NextChapterBeatsResponse extends Partial<PacingTuning> {
  warnings?: string[]
  chapter_number: number
  story_phase?: StoryPhase
  title: string
  chapter_goal: string
  beats: ChapterBeatCard[]
  exit_hook: string
  due_foreshadowing: StoryLedgerResponse['foreshadowing']
}

export interface NextChapterBeatsStatus {
  chapter_number: number
  running: boolean
  started_at: number | null
  plan: NextChapterBeatsResponse | null
}
