import { DeleteOutlined, PlusOutlined, SendOutlined, ThunderboltOutlined } from '@ant-design/icons'
import { Alert, Button, Card, Checkbox, Drawer, Input, Segmented, Space, Spin, Steps, Tag } from 'antd'
import { useEffect, useState } from 'react'
import { workbenchApi } from '@/api/workbench'
import type { ChapterBeatCard, NextChapterBeatsResponse, PacingTuning, StoryLedgerResponse, StoryPhase } from '@/types/workbench'

const PHASE_OPTIONS: Array<{ value: StoryPhase; label: string }> = [
  { value: 'expanding', label: '连载推进' },
  { value: 'converging', label: '收网期' },
  { value: 'finale', label: '大结局' },
]

function beatFieldLabels(novelType?: string) {
  if (novelType === 'romance') {
    return {
      opponent_move: '对方举动 / 情感触发', protagonist_action: '主角反应与心防',
      dialogue_focus: '对白与潜台词', outcome: '关系 / 情绪变化', exit_hook: '章尾情绪余韵钩子',
      guidance: '可选：写下本章想发生的情感节点、甜/虐拉扯或关系变化',
    }
  }
  return {
    opponent_move: '对手出招', protagonist_action: '主角应对',
    dialogue_focus: '对白焦点', outcome: '局面变化', exit_hook: '章尾断章钩子',
    guidance: '可选：写一句本章最想发生的事件或冲突（留空将自动承接上章结尾、角色弧光、避重清单和已勾选伏笔）',
  }
}

const defaults: PacingTuning = { chapter_focus: 'auto', hook_preference: 'auto', word_budget: 'crisp' }
const focusLabels = { auto: '自然承接', quest: '主线推进', fire: '感情互动', transition: '过渡休整' }
const hookLabels = { auto: '顺应情节', emotion: '情绪余韵', desire: '未竟心愿', choice: '关键抉择', crisis: '危机迫近' }
const budgetLabels = { crisp: '轻快 2500–3200 字', rich: '展开 4000–5000 字' }

function PacingOptions({ value, change, finale, disabled }: {
  value: PacingTuning; change: (v: PacingTuning) => void; finale: boolean; disabled: boolean
}) {
  const rows = [
    ['chapter_focus', '本章重心', focusLabels], ['hook_preference', '章尾偏好', hookLabels],
    ['word_budget', '篇幅手感', budgetLabels],
  ] as const
  return <details style={{ marginTop: 12 }}>
    <summary style={{ cursor: 'pointer' }}>节奏与篇幅微调</summary>
    {rows.map(([key, label, labels]) => <div key={key} style={{ marginTop: 10 }}>
      <div style={{ marginBottom: 4 }}>{label}</div>
      {finale && key === 'hook_preference' ? '大结局自然收官' : <Space wrap size={4}>
        {Object.entries(labels).map(([option, text]) => <Button key={option} size="small" disabled={disabled}
          type={value[key] === option ? 'primary' : 'default'} aria-pressed={value[key] === option}
          onClick={() => change({ ...value, [key]: option })}>{text}</Button>)}
      </Space>}
    </div>)}
  </details>
}

function writingRequirements(phase: StoryPhase, romance: boolean, hook: PacingTuning['hook_preference']): string {
  const repair = '若节拍细节存在常识瑕疵或物件、主语不通顺，优先按现实逻辑和前后连贯自动修正。'
  if (romance) {
    const ending = phase === 'finale'
      ? '兑现两人的感情承诺，写清最终选择，留下生活余韵。'
      : hook !== 'auto' ? `用${hookLabels[hook]}收尾，落在两人的关系变化上。` : '结尾落在让人心动、揪心或期待下一章情绪兑现的余韵处。'
    return `写作要求：直接输出完整正文，不要复述节拍提纲。充分展开环境细节、多轮自然对白与情绪拉扯，${ending}新出现的背景、手续或时间线切换用一两句自然带明，不要写得云里雾里。${repair}`
  }
  return phase === 'finale'
    ? `写作要求：直接输出完整大结局正文，不要复述节拍提纲；完成核心主线兑现与人物弧光落地，自然收官并留有余韵，禁止强行抛出新反派或新悬崖。${repair}`
    : `写作要求：直接输出小说正文，不要复述节拍提纲；充分展开场景动作、人际对白交锋与局面推进，${hook === 'auto' ? '结尾切在动态悬崖边' : `以${hookLabels[hook]}收尾`}。${repair}`
}

function compileBeatsPrompt(plan: NextChapterBeatsResponse, phase: StoryPhase, novelType?: string): string {
  const romance = novelType === 'romance'
  const labels = romance ? beatFieldLabels(novelType) : {
    opponent_move: '对手主动出招', protagonist_action: '主角应对与转折',
    dialogue_focus: '对白焦点', outcome: '本场结果变化', exit_hook: '章尾动态断章钩子',
  }
  const defaultCharacters = romance ? '男女主' : '主角及对手'
  const beatLines = plan.beats.map((beat, idx) => [
    `【场次 ${idx + 1}】地点：${beat.location || '待定'}｜人物：${beat.characters || defaultCharacters}`,
    `- ${labels.opponent_move}：${beat.opponent_move}`,
    `- ${labels.protagonist_action}：${beat.protagonist_action}`,
    `- ${labels.dialogue_focus}：${beat.dialogue_focus}`,
    `- ${labels.outcome}：${beat.outcome}`,
  ].join('\n'))
  const hook = plan.hook_preference ?? 'auto'
  const budget = plan.word_budget ?? 'crisp'
  const perBeat = Math.round((budget === 'rich' ? 4400 : 2850) / Math.max(1, plan.beats.length))
  const minWords = budget === 'rich' ? 3600 : 2500
  const endingLabel = phase === 'finale' ? '大结局终局落点与余韵' : hook === 'auto' ? labels.exit_hook : hookLabels[hook]
  return [
    `请以下列第 ${plan.chapter_number} 章场景节拍为剧情骨架，自然展开为完整、连贯、有呼吸感的小说正文（章节名：《${plan.title}》）：`,
    `【本章核心目标】${plan.chapter_goal}`,
    ...beatLines,
    `【${endingLabel}】${plan.exit_hook}`,
    `篇幅硬目标：${budgetLabels[budget]}（不少于 ${minWords} 字，每场戏充分展开约 ${perBeat} 字的画面、多轮对白与情绪过渡，严禁写成提纲拼贴）。本章重心：${focusLabels[plan.chapter_focus ?? 'auto']}。`,
    writingRequirements(phase, romance, hook),
  ].join('\n\n')
}

function sortClues(clues: StoryLedgerResponse['foreshadowing']): StoryLedgerResponse['foreshadowing'] {
  return [...clues].sort((a, b) => {
    const score = (item: StoryLedgerResponse['foreshadowing'][number]) =>
      (item.priority === 'major' ? 4 : 0) + (item.due_soon ? 2 : 0)
    return score(b) - score(a)
  })
}

export function ChapterWizardDrawer({
  novelId,
  novelType,
  nextChapterNumber,
  referenceIds,
  showDiscussionHint,
  guidance,
  storyPhase = 'expanding',
  plan,
  planning,
  elapsedSec = 0,
  open,
  disabled,
  onClose,
  onGuidanceChange,
  onPhaseChange,
  onPlanChange,
  onRequestBeats,
  onGenerate,
}: {
  novelId: string
  novelType?: string
  nextChapterNumber: number
  referenceIds: string[]
  showDiscussionHint: boolean
  guidance: string
  storyPhase?: StoryPhase
  plan?: NextChapterBeatsResponse
  planning: boolean
  elapsedSec?: number
  open: boolean
  disabled: boolean
  onClose: () => void
  onGuidanceChange: (value: string) => void
  onPhaseChange?: (phase: StoryPhase) => void
  onPlanChange: (next?: NextChapterBeatsResponse) => void
  onRequestBeats: (payload: { guidance: string; selectedClueIds: string[]; phase: StoryPhase; tuning: PacingTuning }) => Promise<void>
  onGenerate: (compiledPrompt: string) => Promise<boolean>
}) {
  const labels = beatFieldLabels(novelType)
  const [strandHint, setStrandHint] = useState('')
  const [preferences, setPreferences] = useState<PacingTuning>(defaults)
  const tuning: PacingTuning = {
    chapter_focus: plan?.chapter_focus ?? preferences.chapter_focus,
    hook_preference: plan?.hook_preference ?? preferences.hook_preference,
    word_budget: plan?.word_budget ?? preferences.word_budget,
  }
  const [openClues, setOpenClues] = useState<StoryLedgerResponse['foreshadowing']>([])
  const [selectedClueIds, setSelectedClueIds] = useState<string[]>([])
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    void workbenchApi.storyLedger(novelId, controller.signal).then((ledger) => {
      if (controller.signal.aborted) return
      const active = sortClues((ledger.foreshadowing || []).filter((item) => item.status === 'open'))
      setStrandHint(ledger.strand_hint ?? '')
      setOpenClues(active)
      setSelectedClueIds((prev) => {
        if (prev.length > 0) return prev.filter((id) => active.some((item) => item.id === id))
        return active.filter((item) => item.due_soon || item.priority === 'major').slice(0, 2)
          .map((item) => item.id).filter((id): id is string => Boolean(id))
      })
    }).catch(() => { /* optional ledger prefetch */ })
    return () => controller.abort()
  }, [novelId, open])

  const updateBeat = (index: number, field: keyof ChapterBeatCard, value: string) => {
    if (!plan) return
    onPlanChange({
      ...plan,
      beats: plan.beats.map((item, idx) => idx === index ? { ...item, [field]: value } : item),
    })
  }

  const addBeat = () => {
    if (!plan) return
    onPlanChange({
      ...plan,
      beats: [...plan.beats, { location: '', characters: '', opponent_move: '', protagonist_action: '', dialogue_focus: '', outcome: '' }],
    })
  }

  const removeBeat = (index: number) => {
    if (!plan || plan.beats.length <= 1) return
    onPlanChange({
      ...plan,
      beats: plan.beats.filter((_, idx) => idx !== index),
    })
  }

  const confirmAndWrite = async () => {
    if (!plan || plan.beats.length === 0) return
    setSubmitting(true)
    const sent = await onGenerate(compileBeatsPrompt(plan, storyPhase, novelType))
    setSubmitting(false)
    if (sent) {
      onPlanChange(undefined)
      onGuidanceChange('')
      onClose()
    }
  }

  return <Drawer
    title={`三步写第 ${nextChapterNumber} 章`}
    open={open}
    onClose={onClose}
    size="large"
  >
    <Steps
      size="small"
      current={plan ? 1 : 0}
      style={{ marginBottom: 16 }}
      items={[
        { title: '1. 定阶段与伏笔' },
        { title: '2. 秒改场景节拍卡' },
        { title: '3. 确认流式出正文' },
      ]}
    />

    <section style={{ marginBottom: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10, gap: 8 }}>
        <span style={{ fontSize: 12, color: '#6b6761' }}>本章创作阶段：</span>
        <Segmented size="small" value={storyPhase} onChange={(v) => onPhaseChange?.(v as StoryPhase)} options={PHASE_OPTIONS} />
      </div>
      {storyPhase === 'converging' && <Alert type="info" showIcon style={{ marginBottom: 10 }}
        title={novelType === 'romance' ? '收网期：通过两人的选择回应旧误会与感情承诺，集中回收已选伏笔。'
          : '收网期：禁止新开无关副本，允许基于已有伏笔制造终局反转，集中回收已选主线伏笔。'} />}
      {storyPhase === 'finale' && <Alert type="warning" showIcon style={{ marginBottom: 10 }}
        title={novelType === 'romance' ? '大结局终章：写清两人的最终选择，兑现感情承诺，留下生活余韵。'
          : '大结局终章：自动关闭强行断章悬崖，要求核心执念落地与人物余韵收官。'} />}
      {showDiscussionHint && <Alert type="info" showIcon style={{ marginBottom: 10 }}
        title="人物卡或设定内容较少，规划时将自动参考《故事起点》与当前会话的近期讨论。把确定的设定保存到右侧，后续章节也能使用。" />}

      {!plan && strandHint && <Alert type="info" showIcon style={{ marginBottom: 10 }} title={strandHint} />}
      {openClues.length > 0 && (
        <div className="wizard-clues-box" aria-label="本章计划回收伏笔">
          <div className="wizard-clues-title">
            <strong>本章计划推进/回收的伏笔（共 {openClues.length} 条 · 已选 {selectedClueIds.length} 条）</strong>
            <small>建议单章勾 1-2 条，防机械填坑</small>
          </div>
          <div className="wizard-clues-scroll">
            <Checkbox.Group
              value={selectedClueIds}
              onChange={(values) => setSelectedClueIds(values as string[])}
              style={{ display: 'flex', flexDirection: 'column', gap: 6 }}
            >
              {openClues.map((clue, idx) => {
                const cid = clue.id || `fs-${idx + 1}`
                return (
                  <Checkbox key={cid} value={cid}>
                    <Space size={4} wrap>
                      <Tag color={clue.priority === 'major' ? 'volcano' : 'default'}>{clue.priority === 'major' ? '主线' : '次要'}</Tag>
                      <span>{clue.description}</span>
                    </Space>
                  </Checkbox>
                )
              })}
            </Checkbox.Group>
          </div>
        </div>
      )}

      <Input.TextArea
        aria-label="本章核心想法"
        rows={3}
        value={guidance}
        onChange={(event) => onGuidanceChange(event.target.value)}
        placeholder={labels.guidance}
      />
      <PacingOptions value={tuning} finale={storyPhase === 'finale'} disabled={planning} change={(next) => {
        setPreferences(next)
        if (plan) onPlanChange({ ...plan, ...next })
      }} />
      {planning && (
        <div className="wizard-running-bar" role="status">
          <Spin size="small" />
          <span>正在结合故事账本、角色弧光与避重清单规划第 {nextChapterNumber} 章场景节拍{elapsedSec > 0 ? `（已用 ${elapsedSec}s）` : ''}，关闭抽屉不会中断，可稍后回来查看…</span>
        </div>
      )}
      <Space style={{ marginTop: 8 }} wrap>
        <Button
          type="primary"
          icon={<ThunderboltOutlined />}
          loading={planning}
          disabled={planning}
          onClick={() => void onRequestBeats({ guidance: guidance.trim(), selectedClueIds, phase: storyPhase, tuning })}
        >
          {planning ? '正在生成场景节拍卡…' : plan ? '重新生成节拍卡' : `生成第 ${nextChapterNumber} 章场景节拍卡`}
        </Button>
        {selectedClueIds.length > 0 && <Tag color="volcano">已选 {selectedClueIds.length} 条伏笔</Tag>}
        {referenceIds.length > 0 && <Tag>附带 {referenceIds.length} 项资料</Tag>}
      </Space>
    </section>

    {plan && <section aria-label="场景节拍卡编辑区">
      {plan.warnings?.length ? <Alert
        type="warning" showIcon style={{ marginBottom: 10 }} title={plan.warnings.join(' ')}
      /> : null}
      {plan.due_foreshadowing.length > 0 && <Alert
        type="info"
        showIcon
        style={{ marginBottom: 12 }}
        title={`已自动纳入 ${plan.due_foreshadowing.length} 条临期伏笔：${plan.due_foreshadowing.map((item) => item.description).join('；')}`}
      />}
      <Space orientation="vertical" style={{ width: '100%' }} size={12}>
        <label className="wizard-field">
          <span>章节名</span>
          <Input aria-label="章节标题" value={plan.title}
            onChange={(event) => onPlanChange({ ...plan, title: event.target.value })} />
        </label>
        <label className="wizard-field">
          <span>本章目标</span>
          <Input aria-label="本章目标" value={plan.chapter_goal}
            onChange={(event) => onPlanChange({ ...plan, chapter_goal: event.target.value })} />
        </label>

        {plan.beats.map((beat, idx) => <Card
          key={idx}
          size="small"
          title={`场次 ${idx + 1}`}
          extra={plan.beats.length > 1 && <Button type="text" danger size="small" icon={<DeleteOutlined />}
            aria-label={`删除场次 ${idx + 1}`} onClick={() => removeBeat(idx)} />}
        >
          <div className="wizard-beat-grid">
            <label className="wizard-field"><span>地点</span><Input size="small" value={beat.location} onChange={(e) => updateBeat(idx, 'location', e.target.value)} /></label>
            <label className="wizard-field"><span>人物</span><Input size="small" value={beat.characters} onChange={(e) => updateBeat(idx, 'characters', e.target.value)} /></label>
            {(['opponent_move', 'protagonist_action', 'dialogue_focus', 'outcome'] as const).map((field) => (
              <label key={field} className="wizard-field full">
                <span>{labels[field]}</span>
                <Input size="small" value={beat[field]} onChange={(e) => updateBeat(idx, field, e.target.value)} />
              </label>
            ))}
          </div>
        </Card>)}

        <Button size="small" type="dashed" icon={<PlusOutlined />} onClick={addBeat}>新增场次节拍</Button>

        <label className="wizard-field">
          <span>{labels.exit_hook}</span>
          <Input.TextArea aria-label={labels.exit_hook} rows={2} value={plan.exit_hook}
            onChange={(event) => onPlanChange({ ...plan, exit_hook: event.target.value })}
            placeholder={storyPhase === 'finale' ? '大结局终局落点与情绪余韵' : labels.exit_hook} />
        </label>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Button onClick={onClose}>暂存并关闭</Button>
          <Button type="primary" icon={<SendOutlined />} loading={submitting} disabled={disabled} onClick={() => void confirmAndWrite()}>
            确认节拍并生成正文
          </Button>
        </div>
      </Space>
    </section>}
  </Drawer>
}
