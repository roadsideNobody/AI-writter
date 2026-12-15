import {
  ApiOutlined,
  ArrowLeftOutlined,
  BarChartOutlined,
  BookOutlined,
  BulbOutlined,
  CheckCircleOutlined,
  CompassOutlined,
  EditOutlined,
  FolderOutlined,
  FullscreenExitOutlined,
  FullscreenOutlined,
  HistoryOutlined,
  LinkOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  MoonOutlined,
  HighlightOutlined,
  RedoOutlined,
  SaveOutlined,
  SendOutlined,
  StopOutlined,
  SunOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons'
import {
  Alert,
  App,
  Button,
  Drawer,
  Input,
  Result,
  Segmented,
  Select,
  Skeleton,
  Space,
  Spin,
  Tag,
  Tooltip,
} from 'antd'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Link, useParams } from 'react-router'
import { createIdempotencyKey } from '@/api/idempotency'
import { workbenchApi, workbenchErrorMessage } from '@/api/workbench'
import { AppShell } from '@/components/AppShell'
import { LlmConfigPanel } from '@/components/llm/LlmConfigPanel'
import { UsageDashboardDrawer } from '@/components/llm/UsageDashboardDrawer'
import { useAuthStore } from '@/stores/authStore'
import type { ChapterSummary } from '@/types/novel'
import type {
  NextChapterBeatsResponse,
  PacingTuning,
  StoryPhase,
  WorkbenchAsset,
  WorkbenchIntent,
  WorkbenchJob,
  WorkbenchMessage,
  WorkbenchOverview,
  WorkbenchSource,
} from '@/types/workbench'
import { AssetWorkspace, type AssetDraft } from './AssetWorkspace'
import { ChapterNavigationSidebar } from './ChapterNavigationSidebar'
import { ChapterReaderPanel } from './ChapterReaderPanel'
import { StyleProfileDrawer } from './StyleProfileDrawer'
import { ChapterWizardDrawer } from './ChapterWizardDrawer'
import { DraftCanvasPanel } from './DraftCanvasDrawer'
import './workbench.css'

const intentOptions: Array<{ value: WorkbenchIntent; label: string }> = [
  { value: 'discuss', label: '讨论' }, { value: 'setting', label: '完善设定' },
  { value: 'outline', label: '规划大纲' }, { value: 'write', label: '写作章节' },
  { value: 'continue', label: '续写' }, { value: 'rewrite', label: '改写' },
  { value: 'review', label: '审阅' },
]

const QUICK_INTENTS: Array<{ value: WorkbenchIntent; label: string }> = [
  { value: 'discuss', label: '帮我想剧情' },
  { value: 'write', label: '直接写正文' },
  { value: 'continue', label: '顺着续写' },
  { value: 'rewrite', label: '改写润色' },
  { value: 'review', label: '审阅挑刺' },
]

const INTENT_PLACEHOLDERS: Record<WorkbenchIntent, string> = {
  discuss: '聊灵感、问剧情漏洞，或告诉我下一幕想怎么发展（输入 / 切换模式）',
  setting: '描述你想补充的人物动机、反派背景或世界规则…',
  outline: '告诉我这一卷的高潮方向或想规划几章大纲…',
  write: '写一句这一章最想发生的冲突或情节，AI 直接出正文…',
  continue: '告诉我接下来往哪推进，AI 会紧贴目标章节自然往下续写…',
  rewrite: '告诉我哪段不满意、想改成什么节奏或语气…',
  review: '输入你想重点排查的问题（如：节奏是否拖沓、人物是否 OOC）…',
}

const SLASH_COMMANDS: Array<{ command: string; intent: WorkbenchIntent; label: string; hint: string }> = [
  { command: '/write', intent: 'write', label: '写作章节', hint: '按当前设定与节拍直接出正文' },
  { command: '/continue', intent: 'continue', label: '续写', hint: '紧贴上文自然往下推进' },
  { command: '/rewrite', intent: 'rewrite', label: '改写', hint: '定向重写或去 AI 味精修' },
  { command: '/review', intent: 'review', label: '审阅', hint: '排查逻辑漏洞、OOC 与节奏问题' },
  { command: '/outline', intent: 'outline', label: '规划大纲', hint: '设计分卷走势、爽点与钩子' },
  { command: '/setting', intent: 'setting', label: '完善设定', hint: '补全人物动机、势力与世界规则' },
  { command: '/discuss', intent: 'discuss', label: '自由讨论', hint: '与编辑助手探讨灵感与走向' },
]

const LAYOUT_STORAGE_KEY = 'inkroom.workbench.layout.v1'

interface WorkbenchLayoutPrefs {
  leftOpen: boolean
  rightOpen: boolean
  nightMode: boolean
}

function readLayoutPrefs(): WorkbenchLayoutPrefs {
  try {
    const raw = window.localStorage.getItem(LAYOUT_STORAGE_KEY)
    if (!raw) return { leftOpen: true, rightOpen: true, nightMode: false }
    const parsed = JSON.parse(raw) as Partial<WorkbenchLayoutPrefs>
    return {
      leftOpen: parsed.leftOpen ?? true,
      rightOpen: parsed.rightOpen ?? true,
      nightMode: parsed.nightMode ?? false,
    }
  } catch {
    return { leftOpen: true, rightOpen: true, nightMode: false }
  }
}

function inferChapterTitle(content: string, chapterNumber: number): string {
  const firstLine = content.trim().split('\n')[0]?.replace(/^#+\s*/, '').trim() || ''
  if (firstLine && firstLine.length <= 40 && !/[。！？!?]$/.test(firstLine)) {
    return firstLine
  }
  return `第 ${chapterNumber} 章`
}

const terminalStatuses = new Set(['completed', 'failed', 'stopped', 'cancelled'])

function MessageMarkdown({ content }: { content: string }) {
  return <ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml>{content}</ReactMarkdown>
}

function ReplySourcesDrawer({ sources, open, onClose }: {
  sources: WorkbenchSource[]
  open: boolean
  onClose: () => void
}) {
  return <Drawer title="回复来源" open={open} onClose={onClose} size="large">
    <div className="reply-source-list">
      {sources.map((source, index) => <article key={`${source.source_type}:${source.source_id}:${source.version}:${source.start}:${index}`}>
        <header><strong>{source.title}</strong><Tag>{source.source_type}</Tag></header>
        <dl>
          <div><dt>来源 ID</dt><dd>{source.source_id}</dd></div>
          <div><dt>版本</dt><dd>版本 {source.version}</dd></div>
          <div><dt>文本位置</dt><dd>偏移 {source.start}-{source.end}</dd></div>
          <div><dt>相关度</dt><dd>{source.score}</dd></div>
        </dl>
        <p>{source.text}</p>
      </article>)}
    </div>
  </Drawer>
}

const proseIntents = new Set<string>(['write', 'continue', 'rewrite'])

function needsDiscussionFallback(assets: WorkbenchAsset[]) {
  if (!assets.some((asset) => asset.kind === 'character')) return true
  let length = 0
  for (const asset of assets) {
    if (!['world', 'character', 'outline'].includes(asset.kind)) continue
    length += Array.from(asset.content.slice(0, 800)).length
    if (length >= 400) return false
  }
  return true
}

function resolveAssetChapterId(
  asset: WorkbenchAsset,
  chapters: ChapterSummary[],
  activeChapterId?: string,
): string | undefined {
  if (asset.adopted_chapter_id && chapters.some((c) => c.id === asset.adopted_chapter_id)) {
    return asset.adopted_chapter_id
  }
  const prov = asset.provenance || {}
  const adoptedId = (prov.adoption as { chapter_id?: string } | undefined)?.chapter_id
  if (adoptedId && chapters.some((c) => c.id === adoptedId)) return adoptedId
  if (typeof prov.target_chapter_id === 'string' && chapters.some((c) => c.id === prov.target_chapter_id)) {
    return prov.target_chapter_id
  }
  if (typeof prov.chapter_index === 'number') {
    const byIdx = chapters.find((c) => c.chapter_index === prov.chapter_index)
    if (byIdx) return byIdx.id
  }
  const byTitle = chapters.find((c) => c.title.trim() === asset.title.trim())
  if (byTitle) return byTitle.id
  return asset.kind === 'chapter' && activeChapterId && chapters.some((c) => c.id === activeChapterId)
    ? activeChapterId
    : undefined
}

function resolveMessageTargetChapter(
  message: WorkbenchMessage,
  job: WorkbenchJob | undefined,
  chapters: ChapterSummary[],
): ChapterSummary | undefined {
  const targetId = job?.target_chapter_id ?? message.target_chapter_id
  if (targetId) return chapters.find((c) => c.id === targetId)
  if (message.intent === 'rewrite') {
    const idx = job?.chapter_index ?? message.chapter_index
    if (typeof idx === 'number') return chapters.find((c) => c.chapter_index === idx)
  }
  return undefined
}

interface ComposerPreset {
  id: number
  intent: WorkbenchIntent
  text: string
  targetChapterId?: string
}

function MessageCard({ message, job, chapters, nextChapterNumber, publishingId, onSave, onPublishChapter, onQuote, onSample }: {
  message: WorkbenchMessage
  job?: WorkbenchJob
  chapters: ChapterSummary[]
  nextChapterNumber: number
  publishingId?: string
  onSave: (draft: AssetDraft) => void
  onPublishChapter: (messageId: string, content: string, targetChapter?: ChapterSummary) => Promise<void>
  onQuote: (quote: string) => void
  onSample: (text: string) => Promise<void>
}) {
  const bodyRef = useRef<HTMLDivElement>(null)
  const [selected, setSelected] = useState('')
  const [sourcesOpen, setSourcesOpen] = useState(false)
  const content = job?.content || message.content
  const assistant = message.role === 'assistant'
  const sources = job?.sources?.length ? job.sources : message.sources || []
  const previousAttempts = (job?.previous_attempts || message.previous_attempts || []).filter((attempt) => attempt.content.trim())
  const isProse = Boolean(content && message.intent && proseIntents.has(message.intent))
  const targetChapter = resolveMessageTargetChapter(message, job, chapters)
  const targetNo = targetChapter ? targetChapter.chapter_index + 1 : nextChapterNumber
  const rememberSelection = () => {
    const selection = window.getSelection()
    if (!selection || selection.isCollapsed || !bodyRef.current?.contains(selection.anchorNode)) return setSelected('')
    setSelected(selection.toString().trim())
  }
  return <article className={`conversation-message ${assistant ? 'assistant' : 'user'}`}>
    <header><strong>{assistant ? 'AI 写作助手' : '我'}</strong>
      {message.intent && <Tag>{intentOptions.find((item) => item.value === message.intent)?.label || message.intent}</Tag>}
      {targetChapter && <Tag color="volcano">第 {targetNo} 章</Tag>}
      {job && !terminalStatuses.has(job.status) && <Tag color="processing">{job.status}</Tag>}
    </header>
    <div className="message-markdown" ref={bodyRef} onMouseUp={rememberSelection}>
      {content ? <MessageMarkdown content={content} /> : <Spin size="small" />}
    </div>
    {assistant && selected && (
      <div className="selection-bubble" role="toolbar" aria-label="划词快捷操作">
        <span>已选 {selected.length} 字</span>
        <Button size="small" type="link" onClick={() => { onQuote(selected); setSelected('') }}>引用追问</Button>
        <Button size="small" type="link" onClick={() => { void onSample(selected); setSelected('') }}>设为语感样章</Button>
        <Button size="small" type="link" onClick={() => onSave({ content: selected, sourceMessageId: message.id, title: '设定摘录' })}>存为摘录</Button>
      </div>
    )}
    {(job?.retrieval_available ?? message.retrieval_available) === false && <Alert className="message-retrieval-warning"
      type="warning" showIcon title="本次关键词检索不可用，回复仍包含固定设定与明确引用。" />}
    {job?.error && <Alert type="error" showIcon title={job.error} />}
    {assistant && previousAttempts.length > 0 && <details className="message-previous-attempts">
      <summary><HistoryOutlined />查看上次未完成内容（{previousAttempts.length}）</summary>
      {previousAttempts.map((attempt, index) => <section key={`${attempt.status}:${index}`}>
        <Tag>{attempt.status}</Tag><MessageMarkdown content={attempt.content} />
      </section>)}
    </details>}
    {assistant && (content || sources.length > 0) && <footer>
      {sources.length > 0 && <Button type="text" size="small" icon={<LinkOutlined />} aria-label={`查看来源 ${sources.length}`}
        onClick={() => setSourcesOpen(true)}>查看来源 ({sources.length})</Button>}
      {isProse && <Button type="primary" size="small" icon={<CheckCircleOutlined />}
        loading={publishingId === message.id}
        onClick={() => void onPublishChapter(message.id, content, targetChapter)}>
        {targetChapter ? `覆盖更新第 ${targetNo} 章` : `直接加入第 ${nextChapterNumber} 章`}
      </Button>}
      {isProse && <Button type="link" size="small" icon={<SaveOutlined />}
        onClick={() => onSave({
          content, sourceMessageId: message.id,
          title: targetChapter ? `第 ${targetNo} 章修订稿` : `第 ${nextChapterNumber} 章草稿`, kind: 'chapter',
        })}>{targetChapter ? `存为第 ${targetNo} 章修订稿` : `存为第 ${nextChapterNumber} 章草稿`}</Button>}
      {content && <Button type="text" size="small" icon={<SaveOutlined />} onClick={() => onSave({
        content, sourceMessageId: message.id, title: '对话摘录',
      })}>保存全文</Button>}
      {content && <Button type="text" size="small" disabled={!selected} onClick={() => onSave({
        content: selected, sourceMessageId: message.id, title: '对话选段',
      })}>保存选中</Button>}
    </footer>}
    <ReplySourcesDrawer sources={sources} open={sourcesOpen} onClose={() => setSourcesOpen(false)} />
  </article>
}

function starterCopy(novelType?: string) {
  if (novelType === 'romance') {
    return {
      settingHint: '梳理男女主性格反差、情感宿命与心动拉扯点，明确核心情绪爽点与关系升温线',
      setting: '请帮我梳理男女主性格反差、情感宿命与心动拉扯点，明确核心情绪爽点与关系升温线，输出可直接保存的设定卡片。',
      outlineHint: '规划前 10 章感情升温节奏、糖刀交替与每章情绪钩子',
      outline: '请帮我规划前 10 章的感情升温节奏，安排糖刀交替，写明每章的关系变化与情绪钩子。',
    }
  }
  return {
    settingHint: '明确主角欲望、对手施压点与世界规则',
    setting: '请帮我梳理本作的核心卖点、主角反差与3位关键配角的利益冲突，输出可直接保存的设定卡片。',
    outlineHint: '先定黄金三章和首卷爽点节拍',
    outline: '请帮我规划前 10 章的剧情推进节奏表，每章包含核心冲突、爽点/反差和章尾断章钩子。',
  }
}

function EmptyConversationStarters({ novelType, nextChapterNumber, hasChapters, onPrefill, onOpenWizard }: {
  novelType?: string
  nextChapterNumber: number
  hasChapters: boolean
  onPrefill: (intent: WorkbenchIntent, text: string) => void
  onOpenWizard: () => void
}) {
  const copy = starterCopy(novelType)
  return (
    <div className="empty-starters">
      <p className="empty-starters-lead">
        {hasChapters
          ? '点左侧章节可直接阅读修改，或从下方选一个动作继续创作'
          : '不知道从哪开始？点下面任意一张卡片，AI 立刻带你开写'}
      </p>
      <div className="starter-card-grid">
        <button type="button" className="starter-card primary" onClick={onOpenWizard}>
          <ThunderboltOutlined />
          <strong>写第 {nextChapterNumber} 章正文</strong>
          <span>先出 3 个场景节拍卡，改满意后直接生成正文</span>
        </button>
        <button
          type="button"
          className="starter-card"
          onClick={() => onPrefill('setting', copy.setting)}
        >
          <BulbOutlined />
          <strong>立核心设定与人物卡</strong>
          <span>{copy.settingHint}</span>
        </button>
        <button
          type="button"
          className="starter-card"
          onClick={() => onPrefill('outline', copy.outline)}
        >
          <CompassOutlined />
          <strong>规划前十章大纲与钩子</strong>
          <span>{copy.outlineHint}</span>
        </button>
      </div>
    </div>
  )
}

function ConversationComposer({
  disabled,
  selectedAssets,
  chapters,
  activeChapterId,
  preset,
  onRemoveAsset,
  onClearAssets,
  onSend,
}: {
  disabled: boolean
  selectedAssets: WorkbenchAsset[]
  chapters: WorkbenchOverview['chapters']
  activeChapterId?: string
  preset?: ComposerPreset
  onRemoveAsset: (assetId: string) => void
  onClearAssets: () => void
  onSend: (text: string, intent: WorkbenchIntent, targetChapterId?: string) => Promise<boolean>
}) {
  const [text, setText] = useState(preset?.text ?? '')
  const [intent, setIntent] = useState<WorkbenchIntent>(preset?.intent ?? 'discuss')
  const [chapterId, setChapterId] = useState<string | undefined>(preset?.targetChapterId)
  const [sending, setSending] = useState(false)
  const assetsCount = selectedAssets.length
  const needsChapter = ['continue', 'rewrite', 'review'].includes(intent)
  const missingContext = needsChapter && !chapterId && assetsCount === 0

  const changeIntent = (value: WorkbenchIntent, autoBindChapter = false) => {
    setIntent(value)
    if (!['continue', 'rewrite', 'review'].includes(value)) {
      setChapterId(undefined)
      return
    }
    if (autoBindChapter && !chapterId && assetsCount === 0 && chapters.length > 0) {
      setChapterId(activeChapterId || chapters[chapters.length - 1].id)
    }
  }

  const slashQuery = text.startsWith('/') && !text.includes('\n') && !text.includes(' ') ? text.toLowerCase() : ''
  const matchedCommands = slashQuery
    ? SLASH_COMMANDS.filter((item) => item.command.startsWith(slashQuery) || item.label.includes(slashQuery.slice(1)))
    : []

  const applySlashCommand = (cmd: typeof SLASH_COMMANDS[number]) => {
    changeIntent(cmd.intent, true)
    setText('')
  }

  const handleTextChange = (nextText: string) => {
    const match = nextText.match(/^(\/(?:write|continue|rewrite|review|outline|setting|discuss))\s+(.*)$/s)
    if (match) {
      const hit = SLASH_COMMANDS.find((item) => item.command === match[1])
      if (hit) {
        changeIntent(hit.intent, true)
        setText(match[2])
        return
      }
    }
    setText(nextText)
  }

  const send = async () => {
    if (!text.trim() || missingContext) return
    setSending(true)
    const sent = await onSend(text.trim(), intent, needsChapter ? chapterId : undefined)
    if (sent) setText('')
    setSending(false)
  }

  return <footer className="conversation-composer">
    {matchedCommands.length > 0 && (
      <div className="slash-menu" role="listbox" aria-label="快捷指令">
        {matchedCommands.map((cmd) => (
          <button key={cmd.command} type="button" onClick={() => applySlashCommand(cmd)}>
            <code>{cmd.command}</code>
            <strong>{cmd.label}</strong>
            <span>{cmd.hint}</span>
          </button>
        ))}
      </div>
    )}

    {assetsCount > 0 && (
      <div className="composer-refs" aria-label="已引用资产">
        <span className="composer-refs-label">附带资料：</span>
        {selectedAssets.map((asset) => (
          <Tag key={asset.id} closable onClose={() => onRemoveAsset(asset.id)}>
            {asset.title}
          </Tag>
        ))}
        {assetsCount >= 2 && (
          <Button type="link" size="small" onClick={onClearAssets}>清空</Button>
        )}
      </div>
    )}

    <div className="composer-controls">
      <div className="intent-pills" role="group" aria-label="常用创作模式">
        {QUICK_INTENTS.map((item) => (
          <button
            key={item.value}
            type="button"
            className={intent === item.value ? 'active' : ''}
            onClick={() => changeIntent(item.value, true)}
          >
            {item.label}
          </button>
        ))}
      </div>
      <Select size="small" aria-label="创作意图" value={intent} onChange={(value) => changeIntent(value, false)} options={intentOptions} />
      {needsChapter && <Select size="small" aria-label="目标章节" value={chapterId} onChange={setChapterId}
        placeholder={assetsCount ? '可选：选择正式章节' : '选择要处理的章节'}
        options={chapters.map((chapter) => ({ value: chapter.id, label: `第 ${chapter.chapter_index + 1} 章 · ${chapter.title}` }))} />}
      <span className="composer-meta-hint">
        {missingContext
          ? '请先选择一章，或在右侧勾选草稿'
          : assetsCount
            ? `已附带 ${assetsCount} 项资料`
            : 'Enter 发送 · Shift+Enter 换行'}
      </span>
    </div>
    <Input.TextArea aria-label="对话内容" value={text} onChange={(event) => handleTextChange(event.target.value)}
      autoSize={{ minRows: 2, maxRows: 7 }} placeholder={INTENT_PLACEHOLDERS[intent]}
      onPressEnter={(event) => { if (!event.shiftKey) { event.preventDefault(); void send() } }} />
    <Button type="primary" aria-label="发送" icon={<SendOutlined />} loading={sending}
      disabled={disabled || !text.trim() || missingContext} onClick={() => void send()} />
  </footer>
}

export default function ConversationWorkbench() {
  const { novelId = '' } = useParams<{ novelId: string }>()
  return <ConversationWorkbenchView novelId={novelId} />
}

function ConversationWorkbenchView({ novelId }: { novelId: string }) {
  const tenantId = useAuthStore((state) => state.currentTenantId)
  const { message, modal } = App.useApp()
  const [overview, setOverview] = useState<WorkbenchOverview>()
  const [overviewLoading, setOverviewLoading] = useState(true)
  const [fatalError, setFatalError] = useState('')
  const [activeConversationId, setActiveConversationId] = useState<string>()
  const [activeChapterId, setActiveChapterId] = useState<string>()
  const [messages, setMessages] = useState<WorkbenchMessage[]>([])
  const [jobs, setJobs] = useState<Record<string, WorkbenchJob>>({})
  const [conversationLoading, setConversationLoading] = useState(false)
  const [selectedAssetIds, setSelectedAssetIds] = useState<string[]>([])
  const [assetDraft, setAssetDraft] = useState<AssetDraft>()
  const [composerPreset, setComposerPreset] = useState<ComposerPreset>()
  const [styleOpen, setStyleOpen] = useState(false)
  const [wizardOpen, setWizardOpen] = useState(false)
  const [wizardGuidance, setWizardGuidance] = useState('')
  const [beatsPlan, setBeatsPlan] = useState<NextChapterBeatsResponse>()
  const [beatsPlanning, setBeatsPlanning] = useState(false)
  const [beatsStartedAt, setBeatsStartedAt] = useState<number>()
  const [beatsElapsed, setBeatsElapsed] = useState(0)
  const [assetActivity, setAssetActivity] = useState<string>()
  const [usageOpen, setUsageOpen] = useState(false)
  const [llmConfigOpen, setLlmConfigOpen] = useState(false)
  const [canvasAssetId, setCanvasAssetId] = useState<string>()
  const [publishingId, setPublishingId] = useState<string>()
  const [phaseUpdating, setPhaseUpdating] = useState(false)
  const [phaseBannerDismissed, setPhaseBannerDismissed] = useState(false)
  const [mobilePane, setMobilePane] = useState<'sessions' | 'chat' | 'assets'>('chat')
  const [streamError, setStreamError] = useState('')
  const [layout, setLayout] = useState<WorkbenchLayoutPrefs>(() => readLayoutPrefs())
  const [focusMode, setFocusMode] = useState(false)
  const wizardOpenRef = useRef(false)
  useEffect(() => { wizardOpenRef.current = wizardOpen }, [wizardOpen])
  const streams = useRef(new Map<string, AbortController>())
  const scopeRef = useRef('')
  const scopeKey = `${tenantId || ''}:${novelId}:${activeConversationId || ''}`
  useEffect(() => { scopeRef.current = scopeKey }, [scopeKey])

  useEffect(() => {
    try { window.localStorage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(layout)) }
    catch { /* ignore storage quota errors */ }
  }, [layout])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key === '\\') {
        event.preventDefault()
        setFocusMode((value) => !value)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const loadOverview = useCallback(async (signal?: AbortSignal) => {
    const value = await workbenchApi.overview(novelId, signal)
    setOverview(value)
    setActiveConversationId((current) => value.conversations.some((item) => item.id === current)
      ? current : value.conversations[0]?.id)
    return value
  }, [novelId])

  useEffect(() => {
    const controller = new AbortController()
    queueMicrotask(() => {
      if (controller.signal.aborted) return
      setOverviewLoading(true); setFatalError(''); setSelectedAssetIds([]); setCanvasAssetId(undefined); setActiveChapterId(undefined)
      void loadOverview(controller.signal).catch((error) => {
        if (!controller.signal.aborted) setFatalError(workbenchErrorMessage(error))
      }).finally(() => { if (!controller.signal.aborted) setOverviewLoading(false) })
    })
    return () => controller.abort()
  }, [loadOverview, tenantId])

  const watchJob = useCallback((job: WorkbenchJob, expectedScope: string, replace = false) => {
    if (terminalStatuses.has(job.status)) return
    const existing = streams.current.get(job.id)
    if (existing && !replace) return
    existing?.abort()
    const controller = new AbortController()
    streams.current.set(job.id, controller)
    void workbenchApi.streamJob(novelId, job.id, (snapshot) => {
      if (scopeRef.current !== expectedScope) return
      setJobs((current) => ({ ...current, [snapshot.id]: snapshot }))
      if (terminalStatuses.has(snapshot.status) && streams.current.get(snapshot.id) === controller) {
        streams.current.delete(snapshot.id)
        controller.abort()
      }
    }, controller.signal).then((snapshot) => {
      if (snapshot && scopeRef.current === expectedScope) setJobs((current) => ({ ...current, [snapshot.id]: snapshot }))
    }).catch((error) => {
      if (!controller.signal.aborted && scopeRef.current === expectedScope) {
        setStreamError(`${workbenchErrorMessage(error)}。任务已持久化，可刷新状态。`)
      }
    }).finally(() => {
      if (streams.current.get(job.id) === controller) streams.current.delete(job.id)
    })
  }, [novelId])

  const loadConversation = useCallback(async (conversationId: string, signal?: AbortSignal) => {
    const expectedScope = `${tenantId || ''}:${novelId}:${conversationId}`
    const detail = await workbenchApi.conversation(novelId, conversationId, signal)
    if (scopeRef.current !== expectedScope) return
    setMessages(detail.messages)
    const ids = [...new Set(detail.messages.map((item) => item.job_id).filter((id): id is string => Boolean(id)))]
    const snapshots = await Promise.allSettled(ids.map((id) => workbenchApi.job(novelId, id, signal)))
    if (scopeRef.current !== expectedScope) return
    const restored = snapshots.flatMap((result) => result.status === 'fulfilled' ? [result.value] : [])
    setJobs(Object.fromEntries(restored.map((item) => [item.id, item])))
    restored.forEach((item) => watchJob(item, expectedScope))
  }, [novelId, tenantId, watchJob])

  useEffect(() => {
    streams.current.forEach((controller) => controller.abort())
    streams.current.clear()
    const controller = new AbortController()
    queueMicrotask(() => {
      if (!controller.signal.aborted) {
        setMessages([]); setJobs({}); setStreamError(''); setConversationLoading(Boolean(activeConversationId))
      }
    })
    if (!activeConversationId) return () => controller.abort()
    void loadConversation(activeConversationId, controller.signal).catch((error) => {
      if (!controller.signal.aborted) message.error(workbenchErrorMessage(error))
    }).finally(() => { if (!controller.signal.aborted) setConversationLoading(false) })
    return () => controller.abort()
  }, [activeConversationId, loadConversation, message])

  const createConversation = async () => {
    try {
      const created = await workbenchApi.createConversation(novelId, { title: '新对话' })
      await loadOverview()
      setActiveConversationId(created.id)
      setMobilePane('chat')
    } catch (error) { message.error(workbenchErrorMessage(error)) }
  }
  const renameConversation = async (id: string, title: string) => {
    try { await workbenchApi.renameConversation(novelId, id, title); await loadOverview() }
    catch (error) { message.error(workbenchErrorMessage(error)) }
  }
  const ensureConversation = async (): Promise<string | undefined> => {
    if (activeConversationId) return activeConversationId
    try {
      const created = await workbenchApi.createConversation(novelId, { title: '创作主线' })
      await loadOverview()
      setActiveConversationId(created.id)
      return created.id
    } catch (error) {
      message.error(workbenchErrorMessage(error))
      return undefined
    }
  }
  const send = async (text: string, intent: WorkbenchIntent, targetChapterId?: string, isolateHistory = false) => {
    const convId = await ensureConversation()
    if (!convId) return false
    const chapters = overview?.chapters || []
    let resolvedTargetId = targetChapterId
    if (!resolvedTargetId && intent === 'rewrite') {
      const refChapter = (overview?.assets || []).find((item) => selectedAssetIds.includes(item.id) && item.kind === 'chapter')
      if (refChapter) resolvedTargetId = resolveAssetChapterId(refChapter, chapters, activeChapterId)
    }
    const chapter = chapters.find((item) => item.id === resolvedTargetId)
    const temp: WorkbenchMessage = {
      id: `local-${createIdempotencyKey()}`, conversation_id: convId, role: 'user', content: text,
      status: 'persisting', intent, sources: [], job_id: null, created_at: new Date().toISOString(),
    }
    setMessages((current) => [...current, temp])
    try {
      const job = await workbenchApi.createMessage(novelId, convId, {
        text, intent, reference_ids: selectedAssetIds,
        ...(isolateHistory ? { isolate_history: true } : {}),
        ...(chapter ? { chapter_index: chapter.chapter_index, target_chapter_id: chapter.id } : {}),
      }, createIdempotencyKey())
      setJobs((current) => ({ ...current, [job.id]: job }))
      await loadConversation(convId)
      watchJob(job, `${tenantId || ''}:${novelId}:${convId}`)
      return true
    } catch (error) {
      setMessages((current) => current.filter((item) => item.id !== temp.id))
      message.error(workbenchErrorMessage(error))
      return false
    }
  }
  const stop = async (job: WorkbenchJob) => {
    try { const value = await workbenchApi.stopJob(novelId, job.id); setJobs((current) => ({ ...current, [value.id]: value })) }
    catch (error) { message.error(workbenchErrorMessage(error)) }
  }
  const retry = async (job: WorkbenchJob) => {
    try {
      const value = await workbenchApi.retryJob(novelId, job.id, createIdempotencyKey())
      setJobs((current) => ({ ...current, [value.id]: value }))
      watchJob(value, scopeRef.current, true)
    } catch (error) { message.error(workbenchErrorMessage(error)) }
  }

  const nextChapterNumber = (overview?.chapters.length ?? 0) + 1
  const beatsCacheKey = `inkroom.beats.${novelId}.${nextChapterNumber}`

  useEffect(() => {
    if (!beatsPlanning || !beatsStartedAt) return
    const timer = window.setInterval(() => {
      setBeatsElapsed(Math.max(1, Math.round((Date.now() - beatsStartedAt) / 1000)))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [beatsPlanning, beatsStartedAt])

  useEffect(() => {
    if (!overview) return
    const controller = new AbortController()
    let pollTimer: number | undefined
    const syncStatus = async () => {
      if (typeof workbenchApi.beatsStatus !== 'function') return
      try {
        const status = await workbenchApi.beatsStatus(novelId, controller.signal)
        if (controller.signal.aborted || status.chapter_number !== nextChapterNumber) return
        if (status.plan) {
          setBeatsPlan(status.plan)
          try { window.sessionStorage.setItem(beatsCacheKey, JSON.stringify(status.plan)) } catch { /* ignore */ }
        }
        if (status.running) {
          setBeatsPlanning(true)
          setBeatsStartedAt(status.started_at ? Math.round(status.started_at * 1000) : Date.now())
          pollTimer = window.setTimeout(() => void syncStatus(), 2000)
        } else {
          setBeatsPlanning(false)
          setBeatsStartedAt(undefined)
        }
      } catch { /* fallback to sessionStorage */ }
    }
    queueMicrotask(() => {
      if (controller.signal.aborted) return
      try {
        const raw = window.sessionStorage.getItem(beatsCacheKey)
        if (raw) {
          const parsed = JSON.parse(raw) as NextChapterBeatsResponse
          if (parsed.chapter_number === nextChapterNumber) setBeatsPlan(parsed)
        }
      } catch { /* ignore */ }
      void syncStatus()
    })
    return () => { controller.abort(); if (pollTimer) window.clearTimeout(pollTimer) }
  }, [beatsCacheKey, nextChapterNumber, novelId, overview])

  const updateBeatsPlan = useCallback((next?: NextChapterBeatsResponse) => {
    setBeatsPlan(next)
    try {
      if (next) window.sessionStorage.setItem(beatsCacheKey, JSON.stringify(next))
      else window.sessionStorage.removeItem(beatsCacheKey)
    } catch { /* ignore */ }
  }, [beatsCacheKey])

  const saveStyleSample = async (text: string) => {
    try {
      const chars = Array.from(text)
      await workbenchApi.updateStyleProfile(novelId, { style_sample: chars.slice(0, 1200).join('') })
      message.success(chars.length > 1200 ? '已取前 1200 字设为语感样章' : '已设为本作语感样章')
    } catch {
      message.error('样章保存失败，请重试')
    }
  }

  const requestNextChapterBeats = async ({ guidance, selectedClueIds, phase, tuning }: {
    tuning: PacingTuning
    guidance: string
    selectedClueIds: string[]
    phase: StoryPhase
  }) => {
    if (beatsPlanning) return
    setBeatsPlanning(true)
    setBeatsStartedAt(Date.now())
    setBeatsElapsed(0)
    try {
      const value = await workbenchApi.planNextChapterBeats(novelId, {
        guidance,
        conversation_id: activeConversationId,
        reference_ids: selectedAssetIds,
        ...tuning,
        selected_foreshadowing_ids: selectedClueIds,
        story_phase: phase,
      })
      updateBeatsPlan({ ...tuning, ...value })
      if (!wizardOpenRef.current) {
        message.success(`第 ${value.chapter_number} 章场景节拍卡已就绪，点击「写第 ${value.chapter_number} 章」即可确认`)
      }
    } catch (error) {
      message.error(workbenchErrorMessage(error))
    } finally {
      setBeatsPlanning(false)
      setBeatsStartedAt(undefined)
      setBeatsElapsed(0)
    }
  }

  const confirmShortReplacement = (chapter: ChapterSummary & { content?: string }, replyLen: number) => {
    const existingLen = chapter.word_count || chapter.content?.length || 0
    if (existingLen < 600 || replyLen >= existingLen * 0.65) return true
    return modal.confirm({
      title: `确认覆盖第 ${chapter.chapter_index + 1} 章？`,
      content: `原章 ${existingLen} 字，当前回复仅 ${replyLen} 字，可能只是局部片段。建议取消并先存为修订稿，核对完整正文后再覆盖。`,
      okText: '仍然覆盖', cancelText: '取消', okButtonProps: { danger: true },
      focusable: { autoFocusButton: 'cancel' },
    })
  }

  const publishAsChapter = async (messageId: string, content: string, targetChapter?: ChapterSummary) => {
    if (targetChapter && !await confirmShortReplacement(targetChapter, content.trim().length)) return
    setPublishingId(messageId)
    try {
      const targetNo = targetChapter ? targetChapter.chapter_index + 1 : nextChapterNumber
      const title = inferChapterTitle(content, targetNo)
      const created = await workbenchApi.createAsset(novelId, {
        title, kind: 'chapter', content, source_message_id: messageId,
      })
      const receipt = await workbenchApi.adoptAsset(novelId, created.id, targetChapter ? {
        expected_version: created.version,
        acceptance: 'unreviewed',
        target_chapter_id: targetChapter.id,
        expected_chapter_version: targetChapter.version,
      } : {
        expected_version: created.version,
        acceptance: 'unreviewed',
        chapter_index: nextChapterNumber - 1,
      })
      if (targetChapter) updateBeatsPlan(undefined)
      await loadOverview()
      setCanvasAssetId(undefined)
      setActiveChapterId(receipt.chapter_id)
      message.success(targetChapter
        ? `已覆盖更新本书第 ${receipt.chapter_index + 1} 章，并已刷新故事记忆`
        : `已直接加入本书第 ${receipt.chapter_index + 1} 章，并已更新故事记忆`)
    } catch (error) {
      message.error(workbenchErrorMessage(error))
    } finally {
      setPublishingId(undefined)
    }
  }

  const repairIssue = (asset: WorkbenchAsset, issue: NonNullable<WorkbenchAsset['review']>['issues'][number]) => {
    setSelectedAssetIds((current) => current.includes(asset.id) ? current : [...current, asset.id])
    const targetChapterId = resolveAssetChapterId(asset, overview?.chapters || [], activeChapterId)
    const lines = [
      `请仅针对以下审阅问题定向修改《${asset.title}》，保留其余段落和已确认硬事实不变：`,
      `问题：${issue.description || '局部质量问题'}`,
      ...(issue.evidence ? [`原文片段：${issue.evidence}`] : []),
      ...(issue.suggestion ? [`修改建议：${issue.suggestion}`] : []),
    ]
    setComposerPreset({ id: Date.now(), intent: 'rewrite', text: lines.join('\n'), targetChapterId })
    setMobilePane('chat')
    message.info(targetChapterId
      ? '已锁定对应正式章节并带入审阅问题，修复后可直接覆盖更新原章'
      : '已带入审阅问题并附带对应草稿，点击发送即可修复')
  }

  const prefillComposer = (intent: WorkbenchIntent, text: string, targetChapterId?: string) => {
    setComposerPreset({ id: Date.now(), intent, text, targetChapterId })
    setMobilePane('chat')
  }

  const bindChapterAction = (chapter: ChapterSummary, intent: 'continue' | 'rewrite' | 'review', promptText: string) => {
    prefillComposer(intent, promptText, chapter.id)
    message.info(`已锁定第 ${chapter.chapter_index + 1} 章，可直接补充要求后点发送`)
  }

  const quoteToComposer = (quote: string) => {
    setComposerPreset({ id: Date.now(), intent: 'discuss', text: `针对下面这段内容：\n> ${quote}\n\n请帮我进一步展开或优化：` })
    setMobilePane('chat')
  }

  const openWizardWithGuidance = (guidanceText = '') => {
    if (guidanceText) setWizardGuidance(guidanceText)
    setWizardOpen(true)
  }

  const updateStoryPhase = async (nextPhase: StoryPhase, extraChapters = 0) => {
    setPhaseUpdating(true)
    try {
      const currentTarget = overview?.novel.target_chapters || 0
      const target_chapters = extraChapters > 0 ? Math.max(overview?.chapters.length || 0, currentTarget) + extraChapters : undefined
      const updated = await workbenchApi.updateStoryPhase(novelId, { story_phase: nextPhase, target_chapters })
      setOverview((prev) => prev ? {
        ...prev,
        novel: { ...prev.novel, story_phase: updated.story_phase, target_chapters: updated.target_chapters },
      } : prev)
      const label = nextPhase === 'finale' ? '大结局' : nextPhase === 'converging' ? '收网期' : '连载推进'
      message.success(extraChapters > 0 ? `已将目标总章数扩充至 ${updated.target_chapters} 章` : `创作阶段已切换为「${label}」`)
    } catch (error) {
      message.error(workbenchErrorMessage(error))
    } finally {
      setPhaseUpdating(false)
    }
  }

  const jobsByMessage = useMemo(() => Object.fromEntries(Object.values(jobs).map((job) => [job.message_id, job])), [jobs])
  const pendingJobs = Object.values(jobs).filter((job) => !messages.some((item) => item.id === job.message_id))
  const selectedAssets = useMemo(
    () => (overview?.assets || []).filter((asset) => selectedAssetIds.includes(asset.id)),
    [overview?.assets, selectedAssetIds],
  )
  const canvasAsset = useMemo(
    () => (overview?.assets || []).find((asset) => asset.id === canvasAssetId),
    [canvasAssetId, overview?.assets],
  )
  const activeChapter = useMemo(
    () => (overview?.chapters || []).find((chapter) => chapter.id === activeChapterId),
    [activeChapterId, overview?.chapters],
  )

  const hasSplitPane = Boolean(canvasAsset || activeChapter)
  const storyPhase: StoryPhase = overview?.novel.story_phase || 'expanding'
  const targetChapters = overview?.novel.target_chapters || 0
  const nearEnding = Boolean(
    !phaseBannerDismissed && targetChapters > 0 && storyPhase === 'expanding'
    && (overview?.chapters.length || 0) >= Math.floor(targetChapters * 0.8),
  )
  const showLeft = !focusMode && layout.leftOpen
  const showRight = !focusMode && layout.rightOpen

  if (fatalError) return <AppShell><Result status="error" title="工作台无法加载" subTitle={fatalError}
    extra={<Space><Button onClick={() => window.location.reload()}>重新加载</Button><Link to="/"><Button>返回书架</Button></Link></Space>} /></AppShell>
  if (overviewLoading || !overview) return <AppShell><div className="workbench-loading"><Skeleton active paragraph={{ rows: 12 }} /></div></AppShell>
  if (!overview.enabled) return <AppShell><Result status="info" title="创作工作台暂未启用"
    extra={<Link to="/"><Button type="primary">返回书架</Button></Link>} /></AppShell>

  return <AppShell minimal hideHeader>
    <main
      className={`conversation-workbench${layout.nightMode ? ' workbench-night' : ''}${focusMode ? ' workbench-focus' : ''}`}
      data-left-open={String(showLeft)}
      data-right-open={String(showRight)}
      data-canvas-open={String(hasSplitPane)}
    >
      <header className="workbench-header">
        <div className="workbench-header-left">
          <Tooltip title="返回书架">
            <Link to="/"><Button type="text" aria-label="返回书架" icon={<ArrowLeftOutlined />} /></Link>
          </Tooltip>
          <Tooltip title={showLeft ? '收起章节目录' : '展开章节目录'}>
            <Button
              type="text"
              aria-label="切换会话栏"
              icon={showLeft ? <MenuFoldOutlined /> : <MenuUnfoldOutlined />}
              onClick={() => {
                setFocusMode(false)
                setLayout((prev) => ({ ...prev, leftOpen: !prev.leftOpen }))
              }}
            />
          </Tooltip>
          <div className="workbench-title-group">
            <span>{overview.novel.novel_type}</span>
            <h1>{overview.novel.title || '未命名作品'}</h1>
          </div>
          <Tag>{overview.chapters.length}{targetChapters > 0 ? ` / ${targetChapters}` : ''} 章</Tag>
          <Select
            size="small"
            aria-label="创作阶段"
            className="phase-select"
            loading={phaseUpdating}
            value={storyPhase}
            onChange={(value) => void updateStoryPhase(value as StoryPhase)}
            options={[
              { value: 'expanding', label: '连载中' },
              { value: 'converging', label: '收网期' },
              { value: 'finale', label: '大结局' },
            ]}
          />
        </div>
        <div className="workbench-header-right">
          <Button
            type="primary"
            size="small"
            icon={<ThunderboltOutlined />}
            loading={beatsPlanning}
            onClick={() => openWizardWithGuidance('')}
          >
            {beatsPlanning
              ? `节拍生成中${beatsElapsed > 0 ? ` (${beatsElapsed}s)` : ''}…`
              : beatsPlan && beatsPlan.chapter_number === nextChapterNumber
                ? '待确认节拍'
                : '写下一章'}
          </Button>
          <Tooltip title="设置本作写作忌口与语感样章">
            <Button type="text" size="small" aria-label="文风与样章" icon={<HighlightOutlined />} onClick={() => setStyleOpen(true)} />
          </Tooltip>
          <Tooltip title={focusMode ? '退出专注模式 (Ctrl+\\)' : '专注写作模式 (Ctrl+\\)'}>
            <Button
              size="small"
              type={focusMode ? 'primary' : 'text'}
              ghost={focusMode}
              aria-label="专注写作模式"
              icon={focusMode ? <FullscreenExitOutlined /> : <FullscreenOutlined />}
              onClick={() => setFocusMode((value) => !value)}
            />
          </Tooltip>
          <Tooltip title={showRight ? '收起设定与账本' : '展开设定与账本'}>
            <Button
              size="small"
              type={showRight ? 'default' : 'text'}
              aria-label="切换资产栏"
              icon={<FolderOutlined />}
              onClick={() => {
                setFocusMode(false)
                setLayout((prev) => ({ ...prev, rightOpen: !prev.rightOpen }))
              }}
            />
          </Tooltip>
          <Tooltip title="查看 Token 消耗与预估 API 费用">
            <Button size="small" type="text" aria-label="Token 费用统计" icon={<BarChartOutlined />} onClick={() => setUsageOpen(true)} />
          </Tooltip>
          <Tooltip title="配置自定义 API Key 与读写双模型">
            <Button size="small" type="text" aria-label="配置自定义API" icon={<ApiOutlined />} onClick={() => setLlmConfigOpen(true)} />
          </Tooltip>
          <Tooltip title={layout.nightMode ? '切换日间暖纸模式' : '切换夜间护眼模式'}>
            <Button
              size="small"
              type="text"
              aria-label="切换夜间护眼模式"
              icon={layout.nightMode ? <SunOutlined /> : <MoonOutlined />}
              onClick={() => setLayout((prev) => ({ ...prev, nightMode: !prev.nightMode }))}
            />
          </Tooltip>
        </div>
      </header>

      <Segmented className="workbench-mobile-tabs" block value={mobilePane} onChange={setMobilePane} options={[
        { value: 'sessions', label: <span><BookOutlined />目录</span> },
        { value: 'chat', label: <span><EditOutlined />创作</span> },
        { value: 'assets', label: <span><FolderOutlined />资料</span> },
      ]} />

      <div className="workbench-grid">
        {showLeft && (
          <div className={mobilePane === 'sessions' ? 'mobile-active' : ''}>
            <ChapterNavigationSidebar
              novelId={novelId}
              novelTitle={overview.novel.title || '未命名作品'}
              overview={overview}
              activeConversationId={activeConversationId}
              activeChapterId={activeChapter?.id}
              nextChapterNumber={nextChapterNumber}
              loading={overviewLoading}
              disabledWrite={false}
              beatsPlanning={beatsPlanning}
              beatsElapsed={beatsElapsed}
              hasPendingBeats={Boolean(beatsPlan && beatsPlan.chapter_number === nextChapterNumber)}
              onSelectChapter={(chapter) => {
                setCanvasAssetId(undefined)
                setActiveChapterId(chapter.id)
                setMobilePane('chat')
              }}
              onStartNextChapter={() => openWizardWithGuidance('')}
              onSelectConversation={(id) => { setActiveConversationId(id); setMobilePane('chat') }}
              onCreateConversation={() => void createConversation()}
              onRenameConversation={(id, title) => void renameConversation(id, title)}
            />
          </div>
        )}

        <div className={`workbench-stage${hasSplitPane ? ' has-canvas' : ''} ${mobilePane === 'chat' ? 'mobile-active' : ''}`}>
          <section className="workbench-chat" aria-label="对话编辑区">
            {nearEnding && (
              <div className="phase-nudge-bar" role="status">
                <span>已写 {overview.chapters.length} / {targetChapters} 章，接近预设结局：</span>
                <Space size={6}>
                  <Button size="small" type="primary" ghost loading={phaseUpdating} onClick={() => void updateStoryPhase('converging')}>切入收网期</Button>
                  <Button size="small" loading={phaseUpdating} onClick={() => void updateStoryPhase('expanding', 20)}>再扩写 20 章</Button>
                  <Button size="small" type="text" onClick={() => setPhaseBannerDismissed(true)}>暂不切换</Button>
                </Space>
              </div>
            )}
            {streamError && <Alert closable type="warning" showIcon title={streamError} onClose={() => setStreamError('')} />}
            <div className="message-list" aria-live="polite">
              {conversationLoading ? <Skeleton active paragraph={{ rows: 8 }} />
                : messages.length || pendingJobs.length ? <>
                  {messages.map((item) => <MessageCard key={item.id} message={item} job={jobsByMessage[item.id]}
                    chapters={overview.chapters} nextChapterNumber={nextChapterNumber} publishingId={publishingId}
                    onSave={setAssetDraft} onPublishChapter={publishAsChapter} onQuote={quoteToComposer} onSample={saveStyleSample} />)}
                  {pendingJobs.map((job) => <MessageCard key={job.id} job={job} chapters={overview.chapters} nextChapterNumber={nextChapterNumber}
                    publishingId={publishingId} onSave={setAssetDraft} onPublishChapter={publishAsChapter} onQuote={quoteToComposer} onSample={saveStyleSample} message={{
                      id: job.message_id, conversation_id: job.conversation_id, role: 'assistant', content: job.content,
                      status: job.status, intent: job.intent, sources: job.sources, job_id: job.id,
                      chapter_index: job.chapter_index, target_chapter_id: job.target_chapter_id, created_at: job.created_at,
                    }} />)}
                </> : <EmptyConversationStarters
                  novelType={overview.novel.novel_type}
                  nextChapterNumber={nextChapterNumber}
                  hasChapters={overview.chapters.length > 0}
                  onPrefill={prefillComposer}
                  onOpenWizard={() => openWizardWithGuidance('')}
                />}
            </div>
            {Object.values(jobs).some((job) => !terminalStatuses.has(job.status)) && <div className="active-job-bar">
              <Spin size="small" />
              <span>AI 正在结合设定与账本创作中...</span>
              {Object.values(jobs).filter((job) => !terminalStatuses.has(job.status)).map((job) =>
                <Button key={job.id} danger size="small" icon={<StopOutlined />} onClick={() => void stop(job)}>停止生成</Button>)}
            </div>}
            {beatsPlanning && !wizardOpen && <div className="active-job-bar">
              <Spin size="small" />
              <span>正在后台规划第 {nextChapterNumber} 章场景节拍{beatsElapsed > 0 ? `（已用 ${beatsElapsed}s）` : ''}…</span>
              <Button size="small" type="link" onClick={() => setWizardOpen(true)}>查看进度</Button>
            </div>}
            {(publishingId || assetActivity) && <div className="active-job-bar">
              <Spin size="small" />
              <span>{assetActivity || '正在写入正式章节并刷新故事记忆…'}</span>
            </div>}
            {Object.values(jobs).filter((job) => ['failed', 'stopped', 'cancelled'].includes(job.status)).map((job) =>
              <div className="failed-job-bar" key={job.id}><span>{job.error || '任务未完成'}</span>
                <Button size="small" icon={<RedoOutlined />} onClick={() => void retry(job)}>重试任务</Button></div>)}
            <ConversationComposer
              key={composerPreset?.id ?? 0}
              disabled={false}
              selectedAssets={selectedAssets}
              chapters={overview.chapters}
              activeChapterId={activeChapter?.id}
              preset={composerPreset}
              onRemoveAsset={(assetId) => setSelectedAssetIds((ids) => ids.filter((id) => id !== assetId))}
              onClearAssets={() => setSelectedAssetIds([])}
              onSend={send}
            />
          </section>

          {canvasAsset ? (
            <DraftCanvasPanel
              novelType={overview.novel.novel_type}
              novelId={novelId}
              asset={canvasAsset}
              onClose={() => setCanvasAssetId(undefined)}
              onSaved={() => void loadOverview()}
            />
          ) : activeChapter ? (
            <ChapterReaderPanel
              novelType={overview.novel.novel_type}
              key={`${activeChapter.id}:${activeChapter.version}`}
              novelId={novelId}
              chapterSummary={activeChapter}
              onClose={() => setActiveChapterId(undefined)}
              onSaved={() => void loadOverview()}
              onContinueChapter={(chapter) => bindChapterAction(chapter, 'continue', `紧接第 ${chapter.chapter_index + 1} 章结尾自然往下续写，保持人物语气和节奏连贯：`)}
              onRewriteChapter={(chapter) => bindChapterAction(chapter, 'rewrite', `请润色改写第 ${chapter.chapter_index + 1} 章，去掉 AI 腔、增加对白交锋与细节画面感：`)}
              onReviewChapter={(chapter) => bindChapterAction(chapter, 'review', `请帮我审阅第 ${chapter.chapter_index + 1} 章的逻辑漏洞、人物一致性和阅读爽感，并给出可直接修改的建议。`)}
            />
          ) : null}
        </div>

        {showRight && (
          <div className={mobilePane === 'assets' ? 'mobile-active' : ''}>
            <AssetWorkspace
              novelType={overview.novel.novel_type}
              novelId={novelId}
              assets={overview.assets}
              legacySources={overview.legacy_sources || []}
              chapters={overview.chapters}
              selectedIds={selectedAssetIds}
              activeCanvasAssetId={canvasAsset?.id}
              draft={assetDraft}
              onDraftConsumed={() => setAssetDraft(undefined)}
              onSelectionChange={setSelectedAssetIds}
              onChanged={(adoptionTarget) => {
                if (adoptionTarget === 'existing') updateBeatsPlan(undefined)
                void loadOverview()
              }}
              onRepairIssue={repairIssue}
              onOpenCanvas={(asset) => {
                setActiveChapterId(undefined)
                setCanvasAssetId(asset.id)
                setMobilePane('chat')
              }}
              onCarryToNextChapter={(guidanceText) => openWizardWithGuidance(guidanceText)}
              onActivityChange={setAssetActivity}
            />
          </div>
        )}
      </div>

      {styleOpen && <StyleProfileDrawer novelId={novelId} novelType={overview.novel.novel_type} onClose={() => setStyleOpen(false)} />}
      <ChapterWizardDrawer key={nextChapterNumber}
        novelType={overview.novel.novel_type}
        novelId={novelId}
        nextChapterNumber={nextChapterNumber}
        referenceIds={selectedAssetIds}
        showDiscussionHint={needsDiscussionFallback(overview.assets)}
        guidance={wizardGuidance}
        storyPhase={storyPhase}
        plan={beatsPlan && beatsPlan.chapter_number === nextChapterNumber ? beatsPlan : undefined}
        planning={beatsPlanning}
        elapsedSec={beatsElapsed}
        open={wizardOpen}
        disabled={false}
        onClose={() => setWizardOpen(false)}
        onGuidanceChange={setWizardGuidance}
        onPhaseChange={(phase) => void updateStoryPhase(phase)}
        onPlanChange={updateBeatsPlan}
        onRequestBeats={requestNextChapterBeats}
        onGenerate={(compiledPrompt) => send(compiledPrompt, 'write', undefined, true)}
      />
      <UsageDashboardDrawer
        novelId={novelId}
        chapterCount={overview.chapters.length}
        open={usageOpen}
        onClose={() => setUsageOpen(false)}
        onOpenConfig={() => setLlmConfigOpen(true)}
      />
      <Drawer
        title={<Space><ApiOutlined /><span>自定义 API 与读写双模型配置</span></Space>}
        open={llmConfigOpen}
        onClose={() => setLlmConfigOpen(false)}
        size="large"
        destroyOnHidden
      >
        <LlmConfigPanel onSaved={() => setLlmConfigOpen(false)} />
      </Drawer>
    </main>
  </AppShell>
}
