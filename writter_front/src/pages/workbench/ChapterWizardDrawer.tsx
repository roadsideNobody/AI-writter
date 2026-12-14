import { DeleteOutlined, PlusOutlined, SendOutlined, ThunderboltOutlined } from '@ant-design/icons'
import { Alert, App, Button, Card, Drawer, Input, Space, Steps, Tag } from 'antd'
import { useState } from 'react'
import { workbenchApi, workbenchErrorMessage } from '@/api/workbench'
import type { ChapterBeatCard, NextChapterBeatsResponse } from '@/types/workbench'

function compileBeatsPrompt(plan: NextChapterBeatsResponse): string {
  const beatLines = plan.beats.map((beat, idx) => [
    `【场次 ${idx + 1}】地点：${beat.location || '待定'}｜人物：${beat.characters || '主角及对手'}`,
    `- 对手主动出招：${beat.opponent_move}`,
    `- 主角应对与转折：${beat.protagonist_action}`,
    `- 对白焦点：${beat.dialogue_focus}`,
    `- 本场结果变化：${beat.outcome}`,
  ].join('\n'))
  return [
    `请严格按以下已确认的第 ${plan.chapter_number} 章场景节拍直接撰写完整正文（章节名：《${plan.title}》）：`,
    `【本章核心目标】${plan.chapter_goal}`,
    ...beatLines,
    `【章尾动态断章钩子】${plan.exit_hook}`,
    '写作要求：直接输出小说正文，不要复述节拍提纲；突出人际对白交锋、情绪张力与局面推进，结尾切在动态悬崖边。',
  ].join('\n\n')
}

export function ChapterWizardDrawer({
  novelId,
  nextChapterNumber,
  referenceIds,
  initialGuidance,
  open,
  disabled,
  onClose,
  onGenerate,
}: {
  novelId: string
  nextChapterNumber: number
  referenceIds: string[]
  initialGuidance?: string
  open: boolean
  disabled: boolean
  onClose: () => void
  onGenerate: (compiledPrompt: string) => Promise<boolean>
}) {
  const { message } = App.useApp()
  const [guidance, setGuidance] = useState(initialGuidance || '')
  const [planning, setPlanning] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [plan, setPlan] = useState<NextChapterBeatsResponse>()

  const generateBeats = async () => {
    setPlanning(true)
    try {
      const value = await workbenchApi.planNextChapterBeats(novelId, { guidance: guidance.trim(), reference_ids: referenceIds })
      setPlan(value)
    } catch (error) {
      message.error(workbenchErrorMessage(error))
    } finally {
      setPlanning(false)
    }
  }

  const updateBeat = (index: number, field: keyof ChapterBeatCard, value: string) => {
    setPlan((current) => current ? {
      ...current,
      beats: current.beats.map((item, idx) => idx === index ? { ...item, [field]: value } : item),
    } : current)
  }

  const addBeat = () => {
    setPlan((current) => current ? {
      ...current,
      beats: [...current.beats, { location: '', characters: '', opponent_move: '', protagonist_action: '', dialogue_focus: '', outcome: '' }],
    } : current)
  }

  const removeBeat = (index: number) => {
    setPlan((current) => current && current.beats.length > 1 ? {
      ...current,
      beats: current.beats.filter((_, idx) => idx !== index),
    } : current)
  }

  const confirmAndWrite = async () => {
    if (!plan || plan.beats.length === 0) return
    setSubmitting(true)
    const sent = await onGenerate(compileBeatsPrompt(plan))
    setSubmitting(false)
    if (sent) {
      setPlan(undefined)
      setGuidance('')
      onClose()
    }
  }

  return <Drawer
    title={`三步写第 ${nextChapterNumber} 章`}
    open={open}
    onClose={onClose}
    size="large"
    destroyOnHidden
  >
    <Steps
      size="small"
      current={plan ? 1 : 0}
      style={{ marginBottom: 16 }}
      items={[
        { title: '1. 定方向出节拍' },
        { title: '2. 秒改场景节拍卡' },
        { title: '3. 确认流式出正文' },
      ]}
    />

    <section style={{ marginBottom: 16 }}>
      <Input.TextArea
        aria-label="本章核心想法"
        rows={3}
        value={guidance}
        onChange={(event) => setGuidance(event.target.value)}
        placeholder="可选：写一句本章最想发生的事件或冲突（留空将自动承接上章结尾、故事账本和临期伏笔）"
      />
      <Space style={{ marginTop: 8 }}>
        <Button type="primary" icon={<ThunderboltOutlined />} loading={planning} onClick={() => void generateBeats()}>
          {plan ? '重新生成节拍卡' : `生成第 ${nextChapterNumber} 章场景节拍卡`}
        </Button>
        {referenceIds.length > 0 && <Tag>将附带已勾选的 {referenceIds.length} 项资产</Tag>}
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
            onChange={(event) => setPlan({ ...plan, title: event.target.value })} />
        </label>
        <label className="wizard-field">
          <span>本章目标</span>
          <Input aria-label="本章目标" value={plan.chapter_goal}
            onChange={(event) => setPlan({ ...plan, chapter_goal: event.target.value })} />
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
          onChange={(event) => setPlan({ ...plan, exit_hook: event.target.value })}
          placeholder="章尾动态断章钩子" />

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Button onClick={onClose}>取消</Button>
          <Button type="primary" icon={<SendOutlined />} loading={submitting} disabled={disabled} onClick={() => void confirmAndWrite()}>
            确认节拍并生成正文
          </Button>
        </div>
      </Space>
    </section>}
  </Drawer>
}
