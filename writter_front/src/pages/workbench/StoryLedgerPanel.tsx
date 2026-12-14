import { ReloadOutlined, ThunderboltOutlined } from '@ant-design/icons'
import { Alert, Button, Empty, Skeleton, Space, Tag } from 'antd'
import { useCallback, useEffect, useState } from 'react'
import { workbenchApi, workbenchErrorMessage } from '@/api/workbench'
import type { StoryLedgerResponse } from '@/types/workbench'

export function StoryLedgerPanel({ novelId, onCarryToNextChapter }: {
  novelId: string
  onCarryToNextChapter?: (guidance: string) => void
}) {
  const [ledger, setLedger] = useState<StoryLedgerResponse>()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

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

  if (loading) return <Skeleton active paragraph={{ rows: 6 }} />
  if (error) return <Alert type="error" showIcon title={error} />
  if (!ledger) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无故事账本" />

  const hasData = Boolean(
    ledger.characters.length || ledger.open_conflicts.length || ledger.foreshadowing.length || ledger.timeline.current_time,
  )
  if (!hasData) {
    return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="采纳首章后将自动沉淀动态故事账本（时间线、人物状态、伏笔）" />
  }

  return <div className="story-ledger-panel" aria-label="动态故事账本">
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
      <Space size={4}>
        <Tag>已更新至第 {ledger.updated_through_chapter} 章</Tag>
        {ledger.timeline.current_time && <Tag color="blue">{ledger.timeline.current_time}</Tag>}
      </Space>
      <Button size="small" type="text" icon={<ReloadOutlined />} onClick={() => void load()}>刷新</Button>
    </div>

    {ledger.foreshadowing.length > 0 && <section style={{ marginBottom: 12 }}>
      <strong>伏笔账本</strong>
      {ledger.foreshadowing.map((item, idx) => <article key={item.id || idx} className="ledger-item">
        <div className="ledger-item-head">
          <Space size={4} wrap>
            <Tag color={item.due_soon ? 'error' : item.status === 'resolved' ? 'success' : 'warning'}>
              {item.due_soon ? '即将到期' : item.status === 'resolved' ? '已回收' : '待回收'}
            </Tag>
            {item.introduced_chapter && <small>第{item.introduced_chapter}章埋设</small>}
            {item.target_chapter && <small>预计第{item.target_chapter}章回收</small>}
          </Space>
          {onCarryToNextChapter && item.status !== 'resolved' && (
            <Button
              size="small"
              type="link"
              icon={<ThunderboltOutlined />}
              onClick={() => onCarryToNextChapter(`请在本章自然推进并回收伏笔：${item.description}`)}
            >
              带入下一章
            </Button>
          )}
        </div>
        <p>{item.description}</p>
      </article>)}
    </section>}

    {ledger.open_conflicts.length > 0 && <section style={{ marginBottom: 12 }}>
      <strong>未解冲突</strong>
      {ledger.open_conflicts.map((item, idx) => <article key={item.id || idx} className="ledger-item">
        <p>{item.description}</p>
      </article>)}
    </section>}

    {ledger.characters.length > 0 && <section>
      <strong>人物动态状态</strong>
      {ledger.characters.map((char, idx) => <article key={char.name || idx} className="ledger-item">
        <div><strong>{char.name || '未命名角色'}</strong> {char.emotional_state && <Tag>{char.emotional_state}</Tag>}</div>
        {char.goal && <p>目标：{char.goal}</p>}
        {char.physical_state && <small>状态：{char.physical_state}</small>}
        {char.unknown_to_character && char.unknown_to_character.length > 0 && (
          <small style={{ display: 'block' }}>未知边界：{char.unknown_to_character.join('；')}</small>
        )}
      </article>)}
    </section>}
  </div>
}
