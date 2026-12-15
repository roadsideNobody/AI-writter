import { App, ConfigProvider } from 'antd'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import ConversationWorkbench from './ConversationWorkbench'
import { analyzeLocalReadability } from './readability'

const { api, novelApi, tenantApi } = vi.hoisted(() => ({
  api: {
    getStyleProfile: vi.fn(), updateStyleProfile: vi.fn(),
    overview: vi.fn(), createConversation: vi.fn(), conversation: vi.fn(), renameConversation: vi.fn(),
    createMessage: vi.fn(), job: vi.fn(), stopJob: vi.fn(), retryJob: vi.fn(), streamJob: vi.fn(),
    createAsset: vi.fn(), updateAsset: vi.fn(), assetVersions: vi.fn(), copyAsset: vi.fn(),
    reviewAsset: vi.fn(), adoptAsset: vi.fn(), patchAssetSpan: vi.fn(), storyLedger: vi.fn(),
    updateStoryPhase: vi.fn(), updateForeshadowing: vi.fn(), beatsStatus: vi.fn(), planNextChapterBeats: vi.fn(), search: vi.fn(), reindex: vi.fn(),
  },
  novelApi: { genreTaxonomy: vi.fn(), list: vi.fn(), chapter: vi.fn(), updateChapter: vi.fn(), exportManuscript: vi.fn() },
  tenantApi: { getLlmConfig: vi.fn(), saveLlmConfig: vi.fn(), testLlmConfig: vi.fn(), llmUsage: vi.fn() },
}))

vi.mock('@/components/AppShell', () => ({ AppShell: ({ children }: { children: ReactNode }) => children }))
vi.mock('@/api/workbench', () => ({
  workbenchApi: api,
  workbenchErrorMessage: () => '请求失败',
}))
vi.mock('@/api/novel', () => ({ novelApi }))
vi.mock('@/api/auth', () => ({ tenantApi }))

const conversation = { id: 'conversation-1', title: '第一幕讨论', created_at: '2026-10-13T08:00:00Z', updated_at: '2026-10-13T08:00:00Z' }
const chapterAsset = {
  id: 'asset-1', title: '车站重逢', kind: 'chapter', content: '雨夜的旧车站。', version: 2,
  source_message_id: 'message-1', provenance: null, review: {
    asset_version: 2, basis: 'basis-1', content_hash: 'hash-1',
    gate: { decision: 'pass', score: 92 },
    issues: [{ severity: 'low', description: '站台空间关系可以更清楚', suggestion: '补一处方位锚点' }],
  }, adopted_chapter_id: null,
  created_at: '2026-10-13T08:00:00Z', updated_at: '2026-10-13T08:00:00Z',
}
const completedJob = {
  id: 'job-1', conversation_id: conversation.id, message_id: 'message-1', status: 'completed', content: '**先写冲突。**',
  error: null, sources: [], intent: 'discuss', chapter_index: null, target_chapter_id: null,
  created_at: '2026-10-13T08:00:00Z', updated_at: '2026-10-13T08:01:00Z',
}

function overview() {
  return {
    enabled: true,
    novel: { id: 'novel-1', novel_type: 'suspense', title: '雾站来信', status: 'draft' },
    conversations: [conversation], assets: [chapterAsset],
    chapters: [{ id: 'chapter-1', chapter_index: 0, title: '第一章', word_count: 1200, status: 'draft', version: 3, review_status: 'passed', quality_score: 91 }],
  }
}

function cachePendingBeats() {
  const key = 'inkroom.beats.novel-1.2'
  window.sessionStorage.setItem(key, JSON.stringify({
    chapter_number: 2, story_phase: 'expanding', title: '过期节拍', chapter_goal: '追查失物',
    beats: [], due_foreshadowing: [], exit_hook: '列车到站。',
  }))
  return key
}

function mount() {
  const router = createMemoryRouter([{ path: '/novels/:novelId', element: <ConversationWorkbench /> }], {
    initialEntries: ['/novels/novel-1'],
  })
  render(<ConfigProvider theme={{ token: { motion: false } }}><App><RouterProvider router={router} /></App></ConfigProvider>)
  return router
}

const browserGetComputedStyle = window.getComputedStyle.bind(window)
beforeEach(() => {
  window.sessionStorage.clear()
  api.storyLedger.mockResolvedValue({ foreshadowing: [], characters: [] })
  api.beatsStatus.mockResolvedValue({ chapter_number: 2, running: false, started_at: null, plan: null })
  vi.spyOn(window, 'getComputedStyle').mockImplementation((element) => browserGetComputedStyle(element))
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.clearAllMocks() })

describe('conversation workbench', () => {
  it('keeps the workspace unified without exposing legacy studio links', async () => {
    api.overview.mockResolvedValue(overview())
    api.conversation.mockResolvedValue({ conversation, messages: [] })

    mount()

    expect(await screen.findByRole('heading', { name: '雾站来信' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /原工作台|自动流水线/ })).not.toBeInTheDocument()
  })

  it('sends the selected asset as an explicit reference and restores message jobs', async () => {
    api.overview.mockResolvedValue(overview())
    api.conversation.mockResolvedValue({ conversation, messages: [{
      id: 'message-1', conversation_id: conversation.id, role: 'assistant', content: '**先写冲突。**',
      status: 'completed', intent: 'discuss', sources: [], job_id: 'job-1', created_at: '2026-10-13T08:01:00Z',
    }] })
    api.job.mockResolvedValue(completedJob)
    api.createMessage.mockResolvedValue({ ...completedJob, id: 'job-2', status: 'queued', content: '' })
    api.streamJob.mockImplementation(async (_novelId: string, _jobId: string, onSnapshot: (value: unknown) => void) => {
      const snapshot = { ...completedJob, id: 'job-2', status: 'completed', content: '继续推进。' }
      onSnapshot(snapshot)
      return snapshot
    })

    mount()

    expect(await screen.findByRole('heading', { name: '雾站来信' })).toBeInTheDocument()
    expect(await screen.findByText('先写冲突。')).toBeInTheDocument()
    await waitFor(() => expect(api.job).toHaveBeenCalledWith('novel-1', 'job-1', expect.anything()))
    fireEvent.click(screen.getByRole('checkbox', { name: '引用资产 车站重逢' }))
    await userEvent.type(screen.getByRole('textbox', { name: '对话内容' }), '把冲突推到站台上')
    fireEvent.click(screen.getByRole('button', { name: '发送' }))

    await waitFor(() => expect(api.createMessage).toHaveBeenCalledWith(
      'novel-1', conversation.id,
      { text: '把冲突推到站台上', intent: 'discuss', reference_ids: ['asset-1'] },
      expect.any(String),
    ))
  })

  it('shows degraded retrieval and exposes the chapter review evidence', async () => {
    api.overview.mockResolvedValue(overview())
    api.conversation.mockResolvedValue({ conversation, messages: [{
      id: 'message-1', conversation_id: conversation.id, role: 'assistant', content: '仍按固定设定回答。',
      status: 'completed', intent: 'review', sources: [], job_id: 'job-1', retrieval_available: false,
      created_at: '2026-10-13T08:01:00Z',
    }] })
    api.job.mockResolvedValue({ ...completedJob, retrieval_available: false })

    mount()

    expect(await screen.findByText('本次关键词检索不可用，回复仍包含固定设定与明确引用。')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '查看审阅结果' }))
    expect(screen.getByText('92')).toBeInTheDocument()
    expect(within(screen.getByRole('dialog')).getByText('站台空间关系可以更清楚')).toBeInTheDocument()
  })

  it('requires a deliberate adoption choice before changing an official chapter', async () => {
    api.overview.mockResolvedValue(overview())
    api.conversation.mockResolvedValue({ conversation, messages: [] })
    api.adoptAsset.mockResolvedValue({ asset_id: 'asset-1', chapter_id: 'chapter-2', chapter_index: 1, chapter_version: 1 })

    mount()

    fireEvent.click(await screen.findByRole('button', { name: '采用为章节' }))
    expect(screen.getByRole('dialog')).toHaveTextContent('采用章节草稿')
    expect(screen.getByText('追加为新章节')).toBeInTheDocument()
    expect(screen.getByRole('spinbutton', { name: '章节序号' })).toHaveDisplayValue('2')
    fireEvent.click(screen.getByRole('button', { name: '确认采用' }))

    await waitFor(() => expect(api.adoptAsset).toHaveBeenCalledWith('novel-1', 'asset-1', {
      expected_version: 2,
      acceptance: 'reviewed',
      chapter_index: 1,
    }))
  })

  it.each([
    { target_chapter_id: 'chapter-1' },
    { chapter_index: 0 },
    { target_chapter_id: 'deleted', adoption: { chapter_id: 'chapter-1' } },
  ])('defaults adoption to the matching official chapter for %j', async (provenance) => {
    api.overview.mockResolvedValue({ ...overview(), assets: [{ ...chapterAsset, provenance }] })
    api.conversation.mockResolvedValue({ conversation, messages: [] })
    api.adoptAsset.mockResolvedValue({ chapter_id: 'chapter-1', chapter_index: 0 })
    const key = cachePendingBeats()
    mount()

    fireEvent.click(await screen.findByRole('button', { name: '采用为章节' }))
    expect(screen.getByRole('radio', { name: '替换现有章节' })).toBeChecked()
    expect(screen.getByRole('dialog')).toHaveTextContent('检测到该草稿对应第 1 章')
    expect(screen.getByRole('dialog')).toHaveTextContent('第 1 章 · 第一章')
    fireEvent.click(screen.getByRole('button', { name: '确认采用' }))
    await waitFor(() => expect(api.adoptAsset).toHaveBeenCalledWith('novel-1', 'asset-1', {
      expected_version: 2, acceptance: 'reviewed', target_chapter_id: 'chapter-1', expected_chapter_version: 3,
    }))
    await waitFor(() => expect(window.sessionStorage.getItem(key)).toBeNull())
  })

  it('allows switching an inferred replacement to append without losing the next chapter number', async () => {
    api.overview.mockResolvedValue({ ...overview(), assets: [{ ...chapterAsset, adopted_chapter_id: 'chapter-1' }] })
    api.conversation.mockResolvedValue({ conversation, messages: [] })
    api.adoptAsset.mockResolvedValue({ chapter_id: 'chapter-2', chapter_index: 1 })
    mount()
    fireEvent.click(await screen.findByRole('button', { name: '采用为章节' }))
    expect(screen.getByRole('radio', { name: '替换现有章节' })).toBeChecked()
    fireEvent.click(screen.getByRole('radio', { name: '追加为新章节' }))
    expect(await screen.findByRole('spinbutton', { name: '章节序号' })).toHaveDisplayValue('2')
    fireEvent.click(screen.getByRole('button', { name: '确认采用' }))
    await waitFor(() => expect(api.adoptAsset).toHaveBeenCalledWith('novel-1', 'asset-1', {
      expected_version: 2, acceptance: 'reviewed', chapter_index: 1,
    }))
  })

  it('allows rewrite with explicit asset references and no official chapter target', async () => {
    api.overview.mockResolvedValue(overview())
    api.conversation.mockResolvedValue({ conversation, messages: [] })
    api.createMessage.mockResolvedValue({ ...completedJob, status: 'queued', content: '' })
    api.streamJob.mockResolvedValue(completedJob)

    mount()

    fireEvent.click(await screen.findByRole('checkbox', { name: '引用资产 车站重逢' }))
    fireEvent.mouseDown(screen.getByRole('combobox', { name: '创作意图' }))
    fireEvent.click(await screen.findByText('改写'))
    await userEvent.type(screen.getByRole('textbox', { name: '对话内容' }), '按引用草稿重写结尾')
    fireEvent.click(screen.getByRole('button', { name: '发送' }))

    await waitFor(() => expect(api.createMessage).toHaveBeenCalledWith(
      'novel-1', conversation.id,
      { text: '按引用草稿重写结尾', intent: 'rewrite', reference_ids: ['asset-1'] },
      expect.any(String),
    ))
  })

  it('does not submit a stale chapter target after switching away from a chapter intent', async () => {
    api.overview.mockResolvedValue(overview())
    api.conversation.mockResolvedValue({ conversation, messages: [] })
    api.createMessage.mockResolvedValue({ ...completedJob, status: 'queued', content: '' })
    api.streamJob.mockResolvedValue(completedJob)

    mount()

    fireEvent.mouseDown(await screen.findByRole('combobox', { name: '创作意图' }))
    fireEvent.click(await screen.findByText('改写'))
    fireEvent.mouseDown(screen.getByRole('combobox', { name: '目标章节' }))
    const chapterMatches = await screen.findAllByText(/第 1 章/)
    fireEvent.click(chapterMatches[chapterMatches.length - 1])
    fireEvent.mouseDown(screen.getByRole('combobox', { name: '创作意图' }))
    fireEvent.click(await screen.findByText('讨论'))
    await userEvent.type(screen.getByRole('textbox', { name: '对话内容' }), '只讨论下一幕')
    fireEvent.click(screen.getByRole('button', { name: '发送' }))

    await waitFor(() => expect(api.createMessage).toHaveBeenCalledWith(
      'novel-1', conversation.id,
      { text: '只讨论下一幕', intent: 'discuss', reference_ids: [] },
      expect.any(String),
    ))
  })

  it('replaces a terminal stream subscription when the same persisted job is retried', async () => {
    const runningJob = { ...completedJob, status: 'running', content: '未完成段落' }
    const failedJob = { ...runningJob, status: 'failed', error: '连接中断' }
    const queuedJob = { ...failedJob, status: 'queued', error: null }
    const retriedJob = { ...queuedJob, status: 'completed', content: '重试后的完整段落' }
    api.overview.mockResolvedValue(overview())
    api.conversation.mockResolvedValue({ conversation, messages: [{
      id: 'message-1', conversation_id: conversation.id, role: 'assistant', content: '',
      status: 'running', intent: 'discuss', sources: [], job_id: 'job-1', created_at: '2026-10-13T08:01:00Z',
    }] })
    api.job.mockResolvedValue(runningJob)
    api.retryJob.mockResolvedValue(queuedJob)
    api.streamJob.mockImplementationOnce((_novelId: string, _jobId: string, onSnapshot: (value: unknown) => void, signal: AbortSignal) => {
      return new Promise((_resolve, reject) => {
        queueMicrotask(() => onSnapshot(failedJob))
        signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true })
      })
    }).mockImplementationOnce(async (_novelId: string, _jobId: string, onSnapshot: (value: unknown) => void) => {
      onSnapshot(retriedJob)
      return retriedJob
    })

    mount()

    await waitFor(() => expect(api.streamJob).toHaveBeenCalledTimes(1))
    fireEvent.click(await screen.findByRole('button', { name: /重试任务/ }))
    await waitFor(() => expect(api.streamJob).toHaveBeenCalledTimes(2))
    expect(await screen.findByText('重试后的完整段落')).toBeInTheDocument()
  })

  it('shows exact reply sources and retained partial attempts', async () => {
    const source = {
      source_type: 'asset', source_id: 'asset-source-9', title: '人物动机', version: 4,
      start: 120, end: 248, text: '她隐瞒了车站事故。', score: 0.87,
    }
    api.overview.mockResolvedValue(overview())
    api.conversation.mockResolvedValue({ conversation, messages: [{
      id: 'message-1', conversation_id: conversation.id, role: 'assistant', content: '当前完整回复。',
      status: 'completed', intent: 'discuss', sources: [source], job_id: 'job-1', created_at: '2026-10-13T08:01:00Z',
    }] })
    api.job.mockResolvedValue({
      ...completedJob, content: '当前完整回复。', sources: [source],
      previous_attempts: [{ status: 'failed', content: '上一次保留的未完成回复。' }],
    })

    mount()

    fireEvent.click(await screen.findByRole('button', { name: '查看来源 1' }))
    expect(screen.getByText('asset-source-9')).toBeInTheDocument()
    expect(screen.getByText('版本 4')).toBeInTheDocument()
    expect(screen.getByText('偏移 120-248')).toBeInTheDocument()
    fireEvent.click(screen.getByText('查看上次未完成内容（1）'))
    expect(screen.getByText('上一次保留的未完成回复。')).toBeInTheDocument()
  })

  it('prefills targeted rewrite from review issue and offers quick chapter draft save', async () => {
    api.overview.mockResolvedValue(overview())
    api.conversation.mockResolvedValue({ conversation, messages: [{
      id: 'message-2', conversation_id: conversation.id, role: 'assistant', content: '站台灯光忽明忽暗。',
      status: 'completed', intent: 'write', sources: [], job_id: 'job-write', created_at: '2026-10-13T08:02:00Z',
    }] })
    api.job.mockResolvedValue({ ...completedJob, id: 'job-write', message_id: 'message-2', intent: 'write', content: '站台灯光忽明忽暗。' })
    api.createMessage.mockResolvedValue({ ...completedJob, id: 'job-repair', status: 'queued', content: '' })
    api.streamJob.mockResolvedValue({ ...completedJob, id: 'job-repair', status: 'completed', content: '已修复站台方位。' })

    mount()

    expect(await screen.findByRole('button', { name: /存为第 2 章草稿/ })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '查看审阅结果' }))
    fireEvent.click(screen.getByRole('button', { name: '按此建议修复' }))

    const input = screen.getByRole('textbox', { name: '对话内容' }) as HTMLTextAreaElement
    expect(input.value).toContain('站台空间关系可以更清楚')
    expect(input.value).toContain('补一处方位锚点')
    fireEvent.click(screen.getByRole('button', { name: '发送' }))

    await waitFor(() => expect(api.createMessage).toHaveBeenCalledWith(
      'novel-1', conversation.id,
      expect.objectContaining({ intent: 'rewrite', reference_ids: ['asset-1'] }),
      expect.any(String),
    ))
  })

  it('opens draft canvas for De-AI span polish and shows live story ledger tab', async () => {
    api.overview.mockResolvedValue(overview())
    api.conversation.mockResolvedValue({ conversation, messages: [] })
    api.patchAssetSpan.mockResolvedValue({
      asset_id: 'asset-1', asset_version: 2, start: 0, end: 7,
      original_span: '雨夜的旧车站。', replacement_span: '“车不等人。”她拽住他的袖口。',
      readability_before: { word_count: 7, dialogue_count: 0, dialogue_ratio: 0, first_dialogue_offset: -1, longest_dialogue_gap: 7, cliche_hits: [], cliche_total: 0, warnings: [] },
      readability_after: { word_count: 14, dialogue_count: 1, dialogue_ratio: 42.9, first_dialogue_offset: 0, longest_dialogue_gap: 8, cliche_hits: [], cliche_total: 0, warnings: [] },
    })
    api.updateAsset.mockResolvedValue({ ...chapterAsset, version: 3, content: '“车不等人。”她拽住他的袖口。' })
    api.storyLedger.mockResolvedValue({
      chapter_count: 3, updated_through_chapter: 3, timeline: { current_time: '凌晨两点半' },
      locations: [], characters: [{ name: '汤寒光', goal: '守住失物盒', unknown_to_character: ['雨衣人真实姓名'] }],
      open_conflicts: [{ id: 'c1', description: '门外雨衣人索要手机' }],
      foreshadowing: [{ id: 'f1', description: '残缺便签落款', introduced_chapter: 1, target_chapter: 5, status: 'open', due_soon: true }],
      revealed_secrets: [], unrevealed_secrets: [],
    })

    mount()

    fireEvent.click(await screen.findByRole('button', { name: '稿纸精修' }))
    expect(await screen.findByLabelText('网文可读性体检')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /去 AI 味提节奏/ }))
    expect(await screen.findByText('“车不等人。”她拽住他的袖口。')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /接受替换/ }))
    fireEvent.click(screen.getByRole('button', { name: /保存新版本/ }))
    await waitFor(() => expect(api.updateAsset).toHaveBeenCalledWith('novel-1', 'asset-1', expect.objectContaining({
      expected_version: 2, content: '“车不等人。”她拽住他的袖口。',
    })))

    fireEvent.click(screen.getByText('故事账本'))
    expect(await screen.findByText('即将到期')).toBeInTheDocument()
    expect(screen.getByText('残缺便签落款')).toBeInTheDocument()
    expect(screen.getByText(/雨衣人真实姓名/)).toBeInTheDocument()
  })

  it('explains the discussion fallback when only a story summary is saved', async () => {
    const summary = { ...chapterAsset, kind: 'world', title: '故事起点', content: '一座旧车站' }
    api.overview.mockResolvedValue({ ...overview(), assets: [summary], chapters: [] })
    api.conversation.mockResolvedValue({ conversation, messages: [] })
    mount()
    fireEvent.click(await screen.findByRole('button', { name: /写下一章/ }))
    expect(await screen.findByText(/自动参考《故事起点》与.*讨论/)).toBeInTheDocument()
  })

  it('prefills romance characters and a ten-chapter relationship arc from the starter cards', async () => {
    const data = overview()
    api.overview.mockResolvedValue({ ...data, novel: { ...data.novel, novel_type: 'romance' }, chapters: [] })
    api.conversation.mockResolvedValue({ conversation, messages: [] })
    mount()

    fireEvent.click(await screen.findByText('立核心设定与人物卡'))
    const composerText = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: '对话内容' }).value
    expect(composerText()).toMatch(/男女主性格反差.*心动拉扯.*情绪爽点.*关系升温/)
    expect(composerText()).not.toContain('配角的利益冲突')
    fireEvent.click(screen.getByText('规划前十章大纲与钩子'))
    expect(composerText()).toMatch(/前 10 章.*感情升温.*糖刀交替.*情绪钩子/)
  })

  it('shows the romance relationship thermometer and character voice in the ledger', async () => {
    const data = overview()
    api.overview.mockResolvedValue({ ...data, novel: { ...data.novel, novel_type: 'romance' } })
    api.conversation.mockResolvedValue({ conversation, messages: [] })
    api.storyLedger.mockResolvedValue({
      chapter_count: 1, updated_through_chapter: 1, timeline: {}, open_conflicts: [], foreshadowing: [],
      characters: [{ name: '许峥', voice_style: '紧张时转移话题' }],
      relationship_state: { stage: '信任破冰', tension_source: '误会尚未解开', last_warm_moment: '留灯等她' },
    })
    mount()
    fireEvent.click(await screen.findByText('故事账本'))
    expect(await screen.findByText('感情温度计')).toBeInTheDocument()
    expect(screen.getByText(/信任破冰/)).toBeInTheDocument()
    expect(screen.getByText(/留灯等她/)).toBeInTheDocument()
    expect(screen.getByText(/口吻：紧张时转移话题/)).toBeInTheDocument()
  })

  it('limits paperwork and low dialogue warnings to romance', () => {
    const text = '协议收据笔录审讯'.repeat(125)
    for (const phrase of ['事务/调查词汇偏密', '言情章节对话占比偏低']) {
      expect(analyzeLocalReadability(text, 'romance').warnings.join('')).toContain(phrase)
      expect(analyzeLocalReadability(text, 'suspense').warnings.join('')).not.toContain(phrase)
    }
    const boundary = '协议'.repeat(3) + '风'.repeat(494)
    expect(analyzeLocalReadability(boundary, 'romance').warnings.join('')).not.toContain('事务/调查')
  })

  it('shows romance beat labels and sends emotional payoff and clear timeline instructions', async () => {
    const data = overview()
    api.overview.mockResolvedValue({ ...data, novel: { ...data.novel, novel_type: 'romance' } })
    api.conversation.mockResolvedValue({ conversation, messages: [] })
    api.planNextChapterBeats.mockResolvedValue({
      warnings: ['建议使用生活中常见的职业。'], chapter_number: 2, title: '第二把伞', chapter_goal: '试着靠近', due_foreshadowing: [],
      beats: [{
        location: '车站', characters: '周舟、余安', opponent_move: '把伞偏向她',
        protagonist_action: '悄悄挪近', dialogue_focus: '还顺路吗', outcome: '重新并肩',
      }],
      exit_hook: '明天还等我吗？',
    })
    api.createMessage.mockResolvedValue({ ...completedJob, intent: 'write', status: 'queued' })
    api.streamJob.mockResolvedValue({ ...completedJob, intent: 'write', content: '雨停了。' })
    mount()

    fireEvent.click(await screen.findByRole('button', { name: /写下一章/ }))
    expect(screen.getByLabelText('本章核心想法')).toHaveAttribute('placeholder', expect.stringContaining('情感节点'))
    fireEvent.click(screen.getByRole('button', { name: /生成第 2 章场景节拍卡/ }))
    expect(await screen.findByLabelText('对方举动 / 情感触发')).toHaveValue('把伞偏向她')
    expect(screen.getByText('建议使用生活中常见的职业。')).toBeInTheDocument()
    expect(screen.getByLabelText('主角反应与心防')).toHaveValue('悄悄挪近')
    expect(screen.getByLabelText('对白与潜台词')).toHaveValue('还顺路吗')
    fireEvent.change(screen.getByLabelText('关系 / 情绪变化'), { target: { value: '她主动牵了他的手' } })
    expect(screen.getByLabelText('章尾情绪余韵钩子')).toHaveValue('明天还等我吗？')
    fireEvent.click(screen.getByRole('button', { name: /确认节拍并生成正文/ }))
    await waitFor(() => expect(api.createMessage).toHaveBeenCalled())
    const request = api.createMessage.mock.calls[0][2]
    expect(request.intent).toBe('write')
    expect(request.text).not.toContain('建议使用生活中常见的职业')
    expect(request.text).toContain('她主动牵了他的手')
    expect(request.text).toMatch(/情绪兑现的余韵.*时间线切换.*一两句/)
    expect(request.text).not.toMatch(/切在动态悬崖边|对手主动出招/)
  })

  it('keeps suspense starter, beat labels and cliffhanger in the 3-step wizard', async () => {
    api.overview.mockResolvedValue(overview())
    api.conversation.mockResolvedValue({ conversation, messages: [] })
    api.planNextChapterBeats.mockResolvedValue({
      chapter_number: 2, title: '推门进来的雨衣人', chapter_goal: '反套出对方漏洞',
      beats: [{
        location: '收银台', characters: '汤寒光、雨衣人',
        opponent_move: '亮出假凭证索要手机', protagonist_action: '故意报错颜色试探',
        dialogue_focus: '围绕凭证真伪针锋相对', outcome: '对方露馅强抢',
      }],
      exit_hook: '锁屏手机突然响起，来电人竟是自己。',
      due_foreshadowing: [{ description: '便签缺页', due_soon: true }],
    })
    api.createMessage.mockResolvedValue({ ...completedJob, id: 'job-beats', intent: 'write', status: 'queued', content: '' })
    api.streamJob.mockResolvedValue({ ...completedJob, id: 'job-beats', intent: 'write', status: 'completed', content: '自动门叮咚一声开了。' })

    mount()

    expect(await screen.findByText(/对手施压点/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /写下一章/ }))
    await userEvent.type(screen.getByRole('textbox', { name: '本章核心想法' }), '雨衣人进门对峙')
    fireEvent.click(screen.getByRole('button', { name: /生成第 2 章场景节拍卡/ }))
    expect(await screen.findByDisplayValue('推门进来的雨衣人')).toBeInTheDocument()
    expect(api.planNextChapterBeats).toHaveBeenCalledWith('novel-1', expect.objectContaining({ conversation_id: conversation.id }))
    expect(screen.getByLabelText('对手出招')).toHaveValue('亮出假凭证索要手机')
    expect(screen.getByLabelText('局面变化')).toHaveValue('对方露馅强抢')
    expect(screen.getByLabelText('章尾断章钩子')).toBeInTheDocument()
    expect(screen.getByText(/便签缺页/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /确认节拍并生成正文/ }))

    await waitFor(() => expect(api.createMessage).toHaveBeenCalledWith(
      'novel-1', conversation.id,
      expect.objectContaining({
        intent: 'write', isolate_history: true,
        text: expect.stringContaining('推门进来的雨衣人'),
      }),
      expect.any(String),
    ))
    expect(api.createMessage.mock.calls[0][2].text).toContain('切在动态悬崖边')
  })

  it('compares historical asset version side-by-side and restores it as a new version', async () => {
    api.overview.mockResolvedValue(overview())
    api.conversation.mockResolvedValue({ conversation, messages: [] })
    api.assetVersions.mockResolvedValue([
      chapterAsset,
      { ...chapterAsset, version: 1, title: '车站重逢', content: '初版旧车站草稿。' },
    ])
    api.updateAsset.mockResolvedValue({ ...chapterAsset, version: 3, content: '初版旧车站草稿。' })

    mount()

    fireEvent.click(await screen.findByRole('button', { name: '管理资产 车站重逢' }))
    fireEvent.click(await screen.findByText('版本历史'))
    fireEvent.click(await screen.findByRole('button', { name: '与当前版本对比' }))
    expect(await screen.findByLabelText('版本对比')).toBeInTheDocument()
    expect(screen.getByText('历史版本 v1（车站重逢）')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '恢复 v1 为新版本' }))

    await waitFor(() => expect(api.updateAsset).toHaveBeenCalledWith('novel-1', 'asset-1', expect.objectContaining({
      expected_version: 2, content: '初版旧车站草稿。',
    })))
  })

  it('supports slash commands, focus mode, night mode, and carrying ledger foreshadowing to chapter wizard', async () => {
    window.localStorage.clear()
    api.overview.mockResolvedValue(overview())
    api.conversation.mockResolvedValue({ conversation, messages: [] })
    api.createMessage.mockResolvedValue({ ...completedJob, id: 'job-slash', intent: 'write', status: 'queued', content: '' })
    api.streamJob.mockResolvedValue({ ...completedJob, id: 'job-slash', intent: 'write', status: 'completed', content: '站台灯灭了。' })
    api.storyLedger.mockResolvedValue({
      chapter_count: 1, updated_through_chapter: 1, timeline: { current_time: '雨夜' },
      locations: [], characters: [], open_conflicts: [],
      foreshadowing: [{ id: 'f1', description: '失踪的检票员怀表', introduced_chapter: 1, target_chapter: 2, status: 'open', due_soon: true }],
      revealed_secrets: [], unrevealed_secrets: [],
    })

    mount()

    expect(await screen.findByText(/立核心设定与人物卡/)).toBeInTheDocument()

    // Focus mode hides both sidebars; toggling back restores them
    fireEvent.click(screen.getByRole('button', { name: '专注写作模式' }))
    expect(screen.queryByLabelText('章节与会话')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('作品资产')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '专注写作模式' }))
    expect(screen.getByLabelText('作品资产')).toBeInTheDocument()

    // Clicking a chapter in the left TOC opens live Chapter Reader and binds AI Continue
    novelApi.chapter.mockResolvedValue({
      id: 'chapter-1', chapter_index: 0, title: '第一章', content: '站台上的灯一盏盏灭了。',
      word_count: 11, status: 'draft', version: 3,
    })
    fireEvent.click(await screen.findByText(/第 1 章 · 第一章/))
    expect(await screen.findByLabelText('正式章节阅读与编辑')).toBeInTheDocument()
    expect(await screen.findByDisplayValue('站台上的灯一盏盏灭了。')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /让 AI 顺着续写/ }))
    expect((screen.getByRole('textbox', { name: '对话内容' }) as HTMLTextAreaElement).value).toContain('第 1 章')

    // Night mode toggle updates workbench class
    fireEvent.click(screen.getByRole('button', { name: '切换夜间护眼模式' }))
    expect(document.querySelector('.conversation-workbench.workbench-night')).not.toBeNull()

    // Carry open foreshadowing directly into 3-step chapter wizard
    fireEvent.click(screen.getByText('故事账本'))
    fireEvent.click(await screen.findByRole('button', { name: /带入下一章/ }))
    const guidanceBox = await screen.findByRole('textbox', { name: '本章核心想法' }) as HTMLTextAreaElement
    expect(guidanceBox.value).toContain('失踪的检票员怀表')
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))

    // Slash command switches intent and strips prefix cleanly
    const input = screen.getByRole('textbox', { name: '对话内容' })
    await userEvent.clear(input)
    await userEvent.type(input, '/write 雨夜进站')
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    await waitFor(() => expect(api.createMessage).toHaveBeenCalledWith(
      'novel-1', conversation.id,
      { text: '雨夜进站', intent: 'write', reference_ids: [] },
      expect.any(String),
    ))
  })

  it('publishes AI prose reply directly as the next official chapter in one click', async () => {
    api.overview.mockResolvedValue(overview())
    api.conversation.mockResolvedValue({ conversation, messages: [{
      id: 'message-prose', conversation_id: conversation.id, role: 'assistant',
      content: '夜班车停在三号站台，门开了一条缝。',
      status: 'completed', intent: 'write', sources: [], job_id: 'job-prose', created_at: '2026-10-13T08:02:00Z',
    }] })
    api.job.mockResolvedValue({ ...completedJob, id: 'job-prose', message_id: 'message-prose', intent: 'write', content: '夜班车停在三号站台，门开了一条缝。' })
    api.createAsset.mockResolvedValue({ ...chapterAsset, id: 'asset-new', version: 1, title: '第 2 章', content: '夜班车停在三号站台，门开了一条缝。' })
    api.adoptAsset.mockResolvedValue({ asset_id: 'asset-new', chapter_id: 'chapter-2', chapter_index: 1, chapter_version: 1 })

    mount()

    fireEvent.click(await screen.findByRole('button', { name: /直接加入第 2 章/ }))
    await waitFor(() => expect(api.createAsset).toHaveBeenCalledWith('novel-1', expect.objectContaining({
      kind: 'chapter', source_message_id: 'message-prose',
    })))
    await waitFor(() => expect(api.adoptAsset).toHaveBeenCalledWith('novel-1', 'asset-new', {
      expected_version: 1, acceptance: 'unreviewed', chapter_index: 1,
    }))
  })

  it('supports story-phase switching, near-ending nudge, foreshadowing ignore/selection, and arc stagnation display', async () => {
    const baseOverview = overview()
    api.overview.mockResolvedValue({
      ...baseOverview,
      novel: { ...baseOverview.novel, story_phase: 'expanding', target_chapters: 1 },
    })
    api.conversation.mockResolvedValue({ conversation, messages: [] })
    api.updateStoryPhase.mockResolvedValue({ story_phase: 'converging', target_chapters: 1 })
    const ledgerPayload = {
      chapter_count: 1, target_chapters: 1, story_phase: 'expanding', near_ending: true,
      updated_through_chapter: 4, timeline: { current_time: '暴雨夜' }, locations: [],
      characters: [{
        name: '汤寒光', arc_stage: '被动守势', core_belief: '绝不报警',
        last_shift_chapter: 1, stagnant_chapters: 4, arc_stagnant: true,
      }],
      open_conflicts: [],
      foreshadowing: [{
        id: 'fs-1', description: '失物盒里的备用钥匙', introduced_chapter: 1, target_chapter: 2,
        priority: 'major', status: 'open', due_soon: true,
      }],
      recent_narrative_patterns: [{
        chapter_number: 4, opening_type: '停电切入', conflict_method: '假证件试探', resolution_method: '报错颜色', ending_mode: '门外脚步声',
      }],
      revealed_secrets: [], unrevealed_secrets: [],
    }
    api.storyLedger.mockResolvedValue(ledgerPayload)
    api.updateForeshadowing.mockResolvedValue({
      ...ledgerPayload,
      foreshadowing: [{ ...ledgerPayload.foreshadowing[0], status: 'ignored', due_soon: false }],
    })
    api.planNextChapterBeats.mockResolvedValue({
      chapter_number: 2, story_phase: 'converging', title: '收网前夜', chapter_goal: '解开钥匙去向',
      beats: [{ location: '后巷', characters: '汤寒光', opponent_move: '封堵出口', protagonist_action: '亮出钥匙', dialogue_focus: '摊牌', outcome: '逼出真名' }],
      exit_hook: '雨停了，旧锁开了。', due_foreshadowing: [],
    })

    mount()

    // Near-ending nudge allows 1-click switch into converging phase
    fireEvent.click(await screen.findByRole('button', { name: '切入收网期' }))
    await waitFor(() => expect(api.updateStoryPhase).toHaveBeenCalledWith('novel-1', {
      story_phase: 'converging', target_chapters: undefined,
    }))

    // Story ledger shows dynamic arc stagnation + trope fingerprint + ignore foreshadowing
    fireEvent.click(screen.getByText('故事账本'))
    expect(await screen.findByText('弧光停滞 4 章')).toBeInTheDocument()
    expect(screen.getByText(/停电切入/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '留白伏笔 fs-1' }))
    await waitFor(() => expect(api.updateForeshadowing).toHaveBeenCalledWith('novel-1', 'fs-1', { status: 'ignored' }))
    expect(await screen.findByText('已留白')).toBeInTheDocument()

    // Wizard passes selected foreshadowing IDs and active story_phase to backend
    api.storyLedger.mockResolvedValue(ledgerPayload)
    fireEvent.click(screen.getByRole('button', { name: /写下一章/ }))
    expect(await screen.findByLabelText('本章计划回收伏笔')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /生成第 2 章场景节拍卡/ }))
    await waitFor(() => expect(api.planNextChapterBeats).toHaveBeenCalledWith('novel-1', expect.objectContaining({
      selected_foreshadowing_ids: ['fs-1'],
      story_phase: 'converging',
    })))
  })

  it('preserves in-flight beats generation across drawer close and restores pending beats on reload', async () => {
    api.overview.mockResolvedValue(overview())
    api.conversation.mockResolvedValue({ conversation, messages: [] })
    const savedPlan = {
      chapter_number: 2, story_phase: 'expanding', title: '井口回音', chapter_goal: '探明井下异响',
      beats: [{ location: '井台', characters: '陈碑', opponent_move: '铁链震动', protagonist_action: '探灯下照', dialogue_focus: '隔井对喊', outcome: '认出熟悉声音' }],
      exit_hook: '手机屏幕忽然黑屏。', due_foreshadowing: [],
    }
    api.beatsStatus.mockResolvedValue({ chapter_number: 2, running: false, started_at: null, plan: savedPlan })

    mount()

    // Restored pending beats immediately reflect on the CTA and drawer without regenerating
    expect(await screen.findByRole('button', { name: /待确认节拍/ })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /待确认节拍/ }))
    expect(await screen.findByDisplayValue('井口回音')).toBeInTheDocument()

    // Closing and reopening preserves the beats card intact
    fireEvent.click(screen.getByRole('button', { name: '暂存并关闭' }))
    fireEvent.click(screen.getByRole('button', { name: /待确认节拍/ }))
    expect(await screen.findByDisplayValue('井口回音')).toBeInTheDocument()
  })

  it('opens token usage dashboard and custom BYOK API configuration drawer with connectivity test', async () => {
    api.overview.mockResolvedValue(overview())
    api.conversation.mockResolvedValue({ conversation, messages: [] })
    tenantApi.llmUsage.mockResolvedValue({
      pricing: { currency: 'CNY', input_per_1m: 2, output_per_1m: 3, cached_input_per_1m: 0.5 },
      summary: { calls: 4, prompt_tokens: 20000, completion_tokens: 5000, cached_tokens: 4000, total_tokens: 25000, elapsed_ms: 48000, avg_elapsed_ms: 12000, estimated_cost: 0.053 },
      by_action: [{ action: 'write', calls: 2, prompt_tokens: 12000, completion_tokens: 4000, cached_tokens: 2000, total_tokens: 16000, estimated_cost: 0.035 }],
      recent: [{ id: 'u1', novel_id: 'novel-1', action: 'write', provider: 'deepseek', model: 'deepseek-chat', source: 'byok', prompt_tokens: 6000, completion_tokens: 2000, cached_tokens: 1000, total_tokens: 8000, estimated: false, elapsed_ms: 11000, status: 'ok', estimated_cost: 0.017, created_at: '2026-12-14T08:00:00Z' }],
    })
    tenantApi.getLlmConfig.mockResolvedValue({
      enabled: false, provider: 'deepseek', base_url: '', has_api_key: true, api_key_hint: 'sk-20****b2b1',
      model_name: 'deepseek-chat', writer_provider: '', writer_base_url: '', has_writer_api_key: false,
      writer_api_key_hint: '', writer_model_name: '', writer_temperature: 0.85,
      pricing: { currency: 'CNY', input_per_1m: 2, output_per_1m: 3, cached_input_per_1m: 0.5 },
    })
    tenantApi.testLlmConfig.mockResolvedValue({ ok: true, provider: 'deepseek', model: 'deepseek-chat', latency_ms: 420, reply_preview: 'OK' })

    mount()

    fireEvent.click(await screen.findByRole('button', { name: 'Token 费用统计' }))
    expect((await screen.findAllByText('¥0.053')).length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText('自有API')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /API 与单价设置/ }))
    expect(await screen.findByText(/sk-20\*\*\*\*b2b1/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /测试主模型连通性/ }))
    expect(await screen.findByText(/连通成功 · deepseek-chat · 延迟 420ms/)).toBeInTheDocument()
  })

  it('shows starter cards and auto-creates a default conversation on brand-new novels with zero conversations', async () => {
    api.overview.mockResolvedValue({ ...overview(), conversations: [], chapters: [] })
    api.createConversation.mockResolvedValue(conversation)
    api.conversation.mockResolvedValue({ conversation, messages: [] })
    api.createMessage.mockResolvedValue({ ...completedJob, id: 'job-first', intent: 'setting', status: 'queued', content: '' })
    api.streamJob.mockResolvedValue({ ...completedJob, id: 'job-first', intent: 'setting', status: 'completed', content: '主角：陈砚' })

    mount()

    expect(await screen.findByText('立核心设定与人物卡')).toBeInTheDocument()
    fireEvent.click(screen.getByText('立核心设定与人物卡'))
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    await waitFor(() => expect(api.createConversation).toHaveBeenCalledWith('novel-1', { title: '创作主线' }))
    await waitFor(() => expect(api.createMessage).toHaveBeenCalledWith(
      'novel-1', conversation.id,
      expect.objectContaining({ intent: 'setting' }),
      expect.any(String),
    ))
  })

  function mountRewrite(wordCount: number, content: string) {
    const current = overview()
    current.chapters[0].word_count = wordCount
    api.overview.mockResolvedValue(current)
    api.conversation.mockResolvedValue({
      conversation,
      messages: [{
        id: 'message-rewrite', conversation_id: conversation.id, role: 'assistant',
        content,
        status: 'completed', intent: 'rewrite', sources: [], job_id: 'job-rewrite',
        chapter_index: 0, target_chapter_id: 'chapter-1', created_at: '2026-12-14T08:38:00Z',
      }],
    })
    api.job.mockResolvedValue({
      ...completedJob, id: 'job-rewrite', message_id: 'message-rewrite', intent: 'rewrite',
      chapter_index: 0, target_chapter_id: 'chapter-1',
      content,
    })
    api.createAsset.mockResolvedValue({
      ...chapterAsset, id: 'asset-rev1', version: 1, title: '第一章 糨糊还没干',
      content,
    })
    api.adoptAsset.mockResolvedValue({ asset_id: 'asset-rev1', chapter_id: 'chapter-1', chapter_index: 0, chapter_version: 3 })

    mount()
  }

  it('requires explicit confirmation before a short reply overwrites a long chapter', async () => {
    const key = cachePendingBeats()
    mountRewrite(2000, `  ${'字'.repeat(200)}  `)
    const publish = await screen.findByRole('button', { name: /覆盖更新第 1 章/ })
    fireEvent.click(publish)
    expect(await screen.findByText(/2000 字.*200 字.*局部片段/)).toBeInTheDocument()
    expect(api.createAsset).not.toHaveBeenCalled()
    expect(api.adoptAsset).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /取\s*消/ }))
    await waitFor(() => expect(screen.queryByRole('button', { name: '仍然覆盖' })).not.toBeInTheDocument())
    expect(api.adoptAsset).not.toHaveBeenCalled()
    expect(window.sessionStorage.getItem(key)).not.toBeNull()
    fireEvent.click(publish)
    fireEvent.click(await screen.findByRole('button', { name: '仍然覆盖' }))
    await waitFor(() => expect(api.adoptAsset).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(window.sessionStorage.getItem(key)).toBeNull())
  })

  it('binds rewrite replies to the original chapter and overwrites it in one click at 65%', async () => {
    mountRewrite(1200, '字'.repeat(780))
    expect(await screen.findByRole('button', { name: /覆盖更新第 1 章/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /存为第 1 章修订稿/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /直接加入第 2 章/ })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /覆盖更新第 1 章/ }))
    await waitFor(() => expect(api.adoptAsset).toHaveBeenCalledWith('novel-1', 'asset-rev1', {
      expected_version: 1, acceptance: 'unreviewed',
      target_chapter_id: 'chapter-1', expected_chapter_version: 3,
    }))
  })
})


describe('writing preferences and editorial feedback', () => {
  it('loads style settings and saves edited rules with a pasted sample', async () => {
    api.overview.mockResolvedValue(overview())
    api.conversation.mockResolvedValue({ conversation, messages: [] })
    novelApi.genreTaxonomy.mockResolvedValue([{ value: 'suspense', subgenres: [{ value: 'fair_play', label: '本格推理' }],
      pace_options: [{ value: 'balanced', label: '起伏均衡' }] }])
    api.getStyleProfile.mockResolvedValue({ subgenre: 'fair_play', narrative_pace: 'balanced', style_rules: [], style_sample: '' })
    api.updateStyleProfile.mockResolvedValue({})
    const user = userEvent.setup()
    mount()
    fireEvent.click(await screen.findByRole('button', { name: '文风与样章' }))
    fireEvent.click(await screen.findByText('避免审讯式盘问'))
    fireEvent.click(screen.getByText('添加忌口'))
    fireEvent.change(screen.getByLabelText('忌口 2'), { target: { value: '少用副词' } })
    const sample = '雨又落下来。'.repeat(100)
    await user.click(screen.getByLabelText('语感样章'))
    await user.paste(sample)
    fireEvent.click(screen.getByText('保存文风'))
    await waitFor(() => expect(api.updateStyleProfile).toHaveBeenCalledWith('novel-1', {
      subgenre: 'fair_play', narrative_pace: 'balanced', style_rules: ['避免审讯式盘问', '少用副词'], style_sample: sample,
    }))
  })

  it('sets only the sample from selected prose', async () => {
    api.overview.mockResolvedValue(overview())
    api.conversation.mockResolvedValue({ conversation, messages: [{
      id: 'sample', role: 'assistant', content: '手里的伞偏了半寸。', status: 'completed', intent: 'write', sources: [], job_id: null,
    }] })
    api.updateStyleProfile.mockResolvedValue({})
    mount()
    const paragraph = await screen.findByText('手里的伞偏了半寸。')
    const range = document.createRange()
    range.selectNodeContents(paragraph)
    const selection = window.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)
    fireEvent.mouseUp(paragraph)
    fireEvent.click(screen.getByText('设为语感样章'))
    expect(api.updateStyleProfile).toHaveBeenCalledWith('novel-1', { style_sample: '手里的伞偏了半寸。' })
    expect(await screen.findByText('已设为本作语感样章')).toBeInTheDocument()
  })

  it('keeps pacing collapsed and passes tuning from planning through drafting', async () => {
    api.overview.mockResolvedValue(overview())
    api.conversation.mockResolvedValue({ conversation, messages: [] })
    api.storyLedger.mockResolvedValue({ foreshadowing: [], characters: [], strand_hint: '本章可穿插人物羁绊。' })
    api.planNextChapterBeats.mockResolvedValue({ chapter_number: 2, title: '归来', chapter_goal: '重逢',
      beats: [{ location: '车站', characters: '甲、乙', opponent_move: '出现', protagonist_action: '等候',
        dialogue_focus: '道歉', outcome: '并肩' }], exit_hook: '要上车吗？', due_foreshadowing: [] })
    api.createMessage.mockResolvedValue({ ...completedJob, intent: 'write', status: 'queued' })
    api.streamJob.mockResolvedValue({ ...completedJob, intent: 'write' })
    mount()
    fireEvent.click(await screen.findByRole('button', { name: /写下一章/ }))
    expect(await screen.findByText('本章可穿插人物羁绊。')).toBeInTheDocument()
    const toggle = screen.getByText('节奏与篇幅微调')
    expect(toggle.closest('details')).not.toHaveAttribute('open')
    fireEvent.click(toggle)
    for (const choice of ['感情互动', '关键抉择', '展开 4000–5000 字']) fireEvent.click(screen.getByText(choice))
    fireEvent.click(screen.getByRole('button', { name: /生成第 2 章场景节拍卡/ }))
    await waitFor(() => expect(api.planNextChapterBeats).toHaveBeenCalledWith('novel-1', expect.objectContaining({
      chapter_focus: 'fire', hook_preference: 'choice', word_budget: 'rich',
    })))
    fireEvent.click(await screen.findByRole('button', { name: /确认节拍并生成正文/ }))
    await waitFor(() => expect(api.createMessage).toHaveBeenCalled())
    expect(api.createMessage.mock.calls[0][2].text).toMatch(/4000–5000.*感情互动[\s\S]*关键抉择/)
  })

  it('shows blocking issues first with a dimension and a verified quotation', async () => {
    const issues = [
      { type: 'character', priority_action: 'must_fix', evidence_valid: false, evidence: '没在文中', description: '动机不明' },
      { dimension: 'clarity', priority_action: 'must_fix', evidence_valid: true, evidence: '旧车站', description: '来意不明' },
    ]
    const review = { ...chapterAsset.review, gate: { decision: 'patch', score: 0.75 }, issues }
    api.overview.mockResolvedValue({ ...overview(), assets: [{ ...chapterAsset, review }] })
    api.conversation.mockResolvedValue({ conversation, messages: [] })
    mount()
    expect(await screen.findByText('阻断 1 项 · 2 个问题')).toBeInTheDocument()
    expect(screen.getByText('反谜语人')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '查看审阅结果' }))
    const drawer = within(screen.getByRole('dialog'))
    expect(drawer.getByText('阻断 1 项 · 2 个问题')).toBeInTheDocument()
    expect(drawer.getAllByRole('article')[0]).toHaveTextContent('原文：“旧车站”')
    expect(drawer.getByText('人物一致')).toBeInTheDocument()
  })

  it('uses density thresholds and checks both extremes of mobile paragraph length', () => {
    const warnings = (text: string) => analyzeLocalReadability(text).warnings.join('')
    expect(warnings('她轻轻推门，缓缓走进屋。')).toBe('')
    expect(warnings('风'.repeat(220))).toBe('')
    expect(warnings('风'.repeat(221))).toContain('砖头段')
    expect(warnings('雨停。\n'.repeat(5))).toBe('')
    expect(warnings('雨停。\n'.repeat(6))).toContain('电报')
    expect(warnings('“谁？”\n'.repeat(6))).toBe('')
    expect(warnings('默默'.repeat(6) + '风'.repeat(988))).toContain('万能副词')
    expect(warnings('他说道：“走。”'.repeat(3) + '“等。”'.repeat(3))).toContain('对话标签')
  })
})
