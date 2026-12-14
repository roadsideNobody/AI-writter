import { DeleteOutlined, PlusOutlined, SendOutlined, ThunderboltOutlined } from '@ant-design/icons'
import { Alert, Button, Card, Checkbox, Drawer, Input, Segmented, Space, Spin, Steps, Tag } from 'antd'
import { useEffect, useState } from 'react'
import { workbenchApi } from '@/api/workbench'
import type { ChapterBeatCard, NextChapterBeatsResponse, StoryLedgerResponse, StoryPhase } from '@/types/workbench'

const PHASE_OPTIONS: Array<{ value: StoryPhase; label: string }> = [
  { value: 'expanding', label: '连载推进' },
  { value: 'converging', label: '收网期' },
  { value: 'finale', label: '大结局' },
]

function compileBeatsPrompt(plan: NextChapterBeatsResponse, phase: StoryPhase): string {
  const beatLines = plan.beats.map((beat, idx) => [
    `【场次 ${idx + 1}】地点：${beat.location || '待定'}｜人物：${beat.characters || '主角及对手'}`,
    `- 对手主动出招：${beat.opponent_move}`,
    `- 主角应对与转折：${beat.protagonist_action}`,
    `- 对白焦点：${beat.dialogue_focus}`,
    `- 本场结果变化：${beat.outcome}`,
  ].join('\n'))
  const endingLabel = phase === 'finale' ? '【大结局终局落点与余韵】' : '【章尾动态断章钩子】'
  const endingReq = phase === 'finale'
    ? '写作要求：直接输出完整大结局正文，不要复述节拍提纲；完成核心主线兑现与人物弧光落地，自然收官并留有余韵，禁止强行抛出新反派或新悬崖。'
    : '写作要求：直接输出小说正文，不要复述节拍提纲；突出人际对白交锋、情绪张力与局面推进，结尾切在动态悬崖边。'
  return [
    `请严格按以下已确认的第 ${plan.chapter_number} 章场景节拍直接撰写完整正文（章节名：《${plan.title}》）：`,
    `【本章核心目标】${plan.chapter_goal}`,
    ...beatLines,
    `${endingLabel}${plan.exit_hook}`,
    endingReq,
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
  nextChapterNumber,
  referenceIds,
  hasSettingAssets = true,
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
  nextChapterNumber: number
  referenceIds: string[]
  hasSettingAssets?: boolean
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
  onRequestBeats: (payload: { guidance: string; selectedClueIds: string[]; phase: StoryPhase }) => Promise<void>
  onGenerate: (compiledPrompt: string) => Promise<boolean>
}) {
  const [openClues, setOpenClues] = useState<StoryLedgerResponse['foreshadowing']>([])
  const [selectedClueIds, setSelectedClueIds] = useState<string[]>([])
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    void workbenchApi.storyLedger(novelId, controller.signal).then((ledger) => {
      if (controller.signal.aborted) return
      const active = sortClues((ledger.foreshadowing || []).filter((item) => item.status === 'open'))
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
    const sent = await onGenerate(compileBeatsPrompt(plan, storyPhase))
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
        title="收网期：禁止新开无关副本，允许基于已有伏笔制造终局反转，集中回收已选主线伏笔。" />}
      {storyPhase === 'finale' && <Alert type="warning" showIcon style={{ marginBottom: 10 }}
        title="大结局终章：自动关闭强行断章悬崖，要求核心执念落地与人物余韵收官。" />}
      {!hasSettingAssets && nextChapterNumber === 1 && <Alert type="info" showIcon style={{ marginBottom: 10 }}
        title="暂未保存人物/世界观设定卡：将自动参考《故事起点》与近期讨论；把满意设定保存到右侧可让全书长期生效。" />}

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
        placeholder="可选：写一句本章最想发生的事件或冲突（留空将自动承接上章结尾、角色弧光、避重清单和已勾选伏笔）"
      />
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
          onClick={() => void onRequestBeats({ guidance: guidance.trim(), selectedClueIds, phase: storyPhase })}
        >
          {planning ? '正在生成场景节拍卡…' : plan ? '重新生成节拍卡' : `生成第 ${nextChapterNumber} 章场景节拍卡`}
        </Button>
        {selectedClueIds.length > 0 && <Tag color="volcano">已选 {selectedClueIds.length} 条伏笔</Tag>}
        {referenceIds.length > 0 && <Tag>附带 {referenceIds.length} 项资料</Tag>}
      </Space>
    </section>

    {plan && <section aria-label="场景节拍卡编辑区">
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
            <label className="wizard-field full"><span>对手出招</span><Input size="small" value={beat.opponent_move} onChange={(e) => updateBeat(idx, 'opponent_move', e.target.value)} /></label>
            <label className="wizard-field full"><span>主角应对</span><Input size="small" value={beat.protagonist_action} onChange={(e) => updateBeat(idx, 'protagonist_action', e.target.value)} /></label>
            <label className="wizard-field full"><span>对白焦点</span><Input size="small" value={beat.dialogue_focus} onChange={(e) => updateBeat(idx, 'dialogue_focus', e.target.value)} /></label>
            <label className="wizard-field full"><span>局面变化</span><Input size="small" value={beat.outcome} onChange={(e) => updateBeat(idx, 'outcome', e.target.value)} /></label>
          </div>
        </Card>)}

        <Button size="small" type="dashed" icon={<PlusOutlined />} onClick={addBeat}>新增场次节拍</Button>

        <Input.TextArea aria-label="章尾断章钩子" rows={2} value={plan.exit_hook}
          onChange={(event) => onPlanChange({ ...plan, exit_hook: event.target.value })}
          placeholder={storyPhase === 'finale' ? '大结局终局落点与情绪余韵' : '章尾动态断章钩子'} />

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
