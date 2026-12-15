import { EyeInvisibleOutlined, ReloadOutlined, StarFilled, StarOutlined, ThunderboltOutlined } from '@ant-design/icons'
import { Alert, App, Button, Empty, Skeleton, Space, Tag, Tooltip } from 'antd'
import { useCallback, useEffect, useState } from 'react'
import { workbenchApi, workbenchErrorMessage } from '@/api/workbench'
import type { StoryLedgerResponse } from '@/types/workbench'

function relationshipDetails(state: StoryLedgerResponse['relationship_state']) {
  const fields = [
    ['关系阶段', state?.stage], ['当前拉扯', state?.tension_source],
    ['最近心动', state?.last_warm_moment], ['未说出口', state?.unspoken_feelings],
  ] as const
  return fields.filter(([, value]) => typeof value === 'string' && value.trim())
}

export function StoryLedgerPanel({ novelId, onCarryToNextChapter }: {
  novelId: string
  onCarryToNextChapter?: (guidance: string) => void
}) {
  const { message } = App.useApp()
  const [ledger, setLedger] = useState<StoryLedgerResponse>()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [updatingId, setUpdatingId] = useState<string>()

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true)
    setError('')
    try {
      setLedger(await workbenchApi.storyLedger(novelId, signal))
    } catch (err) {
      if (!signal?.aborted) setError(workbenchErrorMessage(err))
    } finally {
      if (!signal?.aborted) setLoading(false)
    }
  }, [novelId])

  useEffect(() => {
    const controller = new AbortController()
    queueMicrotask(() => {
      if (!controller.signal.aborted) void load(controller.signal)
    })
    return () => controller.abort()
  }, [load])

  const patchForeshadowing = async (
    id: string,
    payload: { priority?: 'major' | 'minor'; status?: 'open' | 'resolved' | 'ignored' },
    feedback: string,
  ) => {
    setUpdatingId(id)
    try {
      const next = await workbenchApi.updateForeshadowing(novelId, id, payload)
      setLedger(next)
      message.success(feedback)
    } catch (err) {
      message.error(workbenchErrorMessage(err))
    } finally {
      setUpdatingId(undefined)
    }
  }

  if (loading) return <Skeleton active paragraph={{ rows: 6 }} />
  if (error) return <Alert type="error" showIcon title={error} />
  if (!ledger) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无故事账本" />

  const patterns = ledger.recent_narrative_patterns || []
  const relationship = relationshipDetails(ledger.relationship_state)
  const hasData = Boolean(relationship.length ||
    ledger.characters.length || ledger.open_conflicts.length || ledger.foreshadowing.length || ledger.timeline.current_time || patterns.length,
  )
  if (!hasData) {
    return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="采纳首章后将自动沉淀动态故事账本（人物弧光、伏笔、近期桥段）" />
  }

  return <div className="story-ledger-panel" aria-label="动态故事账本">
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
      <Space size={4} wrap>
        <Tag>已更新至第 {ledger.updated_through_chapter} 章</Tag>
        {ledger.timeline.current_time && <Tag color="blue">{ledger.timeline.current_time}</Tag>}
      </Space>
      <Button size="small" type="text" icon={<ReloadOutlined />} onClick={() => void load()}>刷新</Button>
    </div>

    {relationship.length > 0 && <section style={{ marginBottom: 12 }}>
      <strong>感情温度计</strong>
      <article className="ledger-item">
        {relationship.map(([label, value]) => <p key={label}>{label}：{value}</p>)}
      </article>
    </section>}

    {ledger.foreshadowing.length > 0 && <section style={{ marginBottom: 12 }}>
      <strong>伏笔账本</strong>
      {ledger.foreshadowing.map((item, idx) => {
        const fid = item.id || `fs-${idx + 1}`
        const isIgnored = item.status === 'ignored'
        const isResolved = item.status === 'resolved'
        const isMajor = item.priority === 'major'
        return <article key={fid} className={`ledger-item${isIgnored ? ' ledger-item-muted' : ''}`}>
          <div className="ledger-item-head">
            <Space size={4} wrap>
              <Tag color={isIgnored ? 'default' : item.due_soon ? 'error' : isResolved ? 'success' : 'warning'}>
                {isIgnored ? '已留白' : item.due_soon ? '即将到期' : isResolved ? '已回收' : '待回收'}
              </Tag>
              <Tag color={isMajor ? 'volcano' : 'default'}>{isMajor ? '主线' : '次要'}</Tag>
              {item.introduced_chapter && <small>第{item.introduced_chapter}章</small>}
              {item.target_chapter && <small>→第{item.target_chapter}章</small>}
            </Space>
            <Space size={2}>
              {!isResolved && (
                <Tooltip title={isMajor ? '改为次要线索' : '标为主线必收'}>
                  <Button
                    size="small"
                    type="text"
                    aria-label={isMajor ? `降为次要 ${fid}` : `标为主线 ${fid}`}
                    loading={updatingId === fid}
                    icon={isMajor ? <StarFilled style={{ color: '#e64b32' }} /> : <StarOutlined />}
                    onClick={() => void patchForeshadowing(fid, { priority: isMajor ? 'minor' : 'major' }, isMajor ? '已改为次要线索' : '已标为主线必收')}
                  />
                </Tooltip>
              )}
              {!isResolved && (
                <Tooltip title={isIgnored ? '恢复追踪' : '设为留白（不再催收）'}>
                  <Button
                    size="small"
                    type="text"
                    aria-label={isIgnored ? `恢复伏笔 ${fid}` : `留白伏笔 ${fid}`}
                    loading={updatingId === fid}
                    icon={<EyeInvisibleOutlined />}
                    onClick={() => void patchForeshadowing(fid, { status: isIgnored ? 'open' : 'ignored' }, isIgnored ? '已恢复追踪该伏笔' : '已设为留白，写章时不再催收')}
                  />
                </Tooltip>
              )}
            </Space>
          </div>
          <p>{item.description}</p>
          {onCarryToNextChapter && item.status === 'open' && (
            <Button
              size="small"
              type="link"
              style={{ padding: 0, marginTop: 4 }}
              icon={<ThunderboltOutlined />}
              onClick={() => onCarryToNextChapter(`请在本章自然推进并回收伏笔：${item.description}`)}
            >
              带入下一章
            </Button>
          )}
        </article>
      })}
    </section>}

    {ledger.characters.length > 0 && <section style={{ marginBottom: 12 }}>
      <strong>人物动态弧光</strong>
      {ledger.characters.map((char, idx) => <article key={char.name || idx} className="ledger-item">
        <div className="ledger-item-head">
          <strong>{char.name || '未命名角色'}</strong>
          <Space size={4} wrap>
            {char.arc_stage && <Tag color="geekblue">{char.arc_stage}</Tag>}
            {char.emotional_state && <Tag>{char.emotional_state}</Tag>}
            {char.arc_stagnant && <Tag color="error">弧光停滞 {char.stagnant_chapters} 章</Tag>}
          </Space>
        </div>
        {char.core_belief && <p>执念：{char.core_belief}</p>}
        {typeof char.voice_style === 'string' && char.voice_style.trim() && <p>口吻：{char.voice_style}</p>}
        {char.goal && <p>目标：{char.goal}</p>}
        {char.physical_state && <small>状态：{char.physical_state}</small>}
        {char.unknown_to_character && char.unknown_to_character.length > 0 && (
          <small style={{ display: 'block' }}>未知边界：{char.unknown_to_character.join('；')}</small>
        )}
      </article>)}
    </section>}

    {ledger.open_conflicts.length > 0 && <section style={{ marginBottom: 12 }}>
      <strong>未解冲突</strong>
      {ledger.open_conflicts.map((item, idx) => <article key={item.id || idx} className="ledger-item">
        <p>{item.description}</p>
      </article>)}
    </section>}

    {patterns.length > 0 && <section>
      <strong>近 {patterns.length} 章桥段避重指纹</strong>
      {patterns.map((pat, idx) => <article key={pat.chapter_number || idx} className="ledger-item">
        <small>第 {pat.chapter_number || idx + 1} 章</small>
        <p>{[pat.opening_type, pat.conflict_method, pat.resolution_method, pat.ending_mode].filter(Boolean).join(' · ') || '已记录'}</p>
      </article>)}
    </section>}
  </div>
}
