import {
  CloseOutlined,
  EditOutlined,
  FontSizeOutlined,
  HighlightOutlined,
  SafetyCertificateOutlined,
  SaveOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons'
import { Alert, App, Button, Input, Skeleton, Space, Tag, Tooltip } from 'antd'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { novelApi } from '@/api/novel'
import { workbenchErrorMessage } from '@/api/workbench'
import type { ChapterDetail, ChapterSummary } from '@/types/novel'
import { analyzeLocalReadability } from './readability'

export function ChapterReaderPanel({
  novelId,
  novelType,
  chapterSummary,
  onClose,
  onSaved,
  onContinueChapter,
  onRewriteChapter,
  onReviewChapter,
}: {
  novelId: string
  novelType?: string
  chapterSummary: ChapterSummary
  onClose: () => void
  onSaved: () => void
  onContinueChapter: (chapter: ChapterSummary) => void
  onRewriteChapter: (chapter: ChapterSummary) => void
  onReviewChapter: (chapter: ChapterSummary) => void
}) {
  const { message } = App.useApp()
  const [detail, setDetail] = useState<ChapterDetail>()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [title, setTitle] = useState(chapterSummary.title)
  const [content, setContent] = useState('')
  const [saving, setSaving] = useState(false)
  const [fontSize, setFontSize] = useState(16)

  const loadChapter = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const value = await novelApi.chapter(novelId, chapterSummary.id)
      setDetail(value)
      setTitle(value.title)
      setContent(value.content || '')
    } catch (err) {
      setError(workbenchErrorMessage(err))
    } finally {
      setLoading(false)
    }
  }, [chapterSummary.id, novelId])

  useEffect(() => {
    queueMicrotask(() => void loadChapter())
  }, [loadChapter])

  const metrics = useMemo(() => analyzeLocalReadability(content, novelType), [content, novelType])
  const dirty = Boolean(detail && (title !== detail.title || content !== (detail.content || '')))

  const save = useCallback(async () => {
    if (!detail || !dirty || saving || !content.trim()) return
    setSaving(true)
    try {
      const updated = await novelApi.updateChapter(novelId, detail.id, {
        title: title.trim() || detail.title,
        content,
        expected_version: detail.version,
      })
      setDetail(updated)
      setTitle(updated.title)
      setContent(updated.content || '')
      message.success(`第 ${chapterSummary.chapter_index + 1} 章已保存`)
      onSaved()
    } catch (err) {
      message.error(workbenchErrorMessage(err))
    } finally {
      setSaving(false)
    }
  }, [chapterSummary.chapter_index, content, detail, dirty, message, novelId, onSaved, saving, title])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault()
        void save()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [save])

  return (
    <section className="workbench-canvas-pane chapter-reader-pane" aria-label="正式章节阅读与编辑">
      <header className="draft-canvas-header">
        <div className="draft-canvas-title">
          <Tag color="volcano">第 {chapterSummary.chapter_index + 1} 章</Tag>
          <strong>{title || '未命名章节'}</strong>
          {dirty && <Tag color="warning">未保存</Tag>}
        </div>
        <Space size={6}>
          <Tooltip title="切换正文字号">
            <Button
              size="small"
              type="text"
              aria-label="切换章节字号"
              icon={<FontSizeOutlined />}
              onClick={() => setFontSize((size) => (size >= 19 ? 15 : size + 1))}
            >
              {fontSize}px
            </Button>
          </Tooltip>
          <Button
            size="small"
            type="primary"
            icon={<SaveOutlined />}
            loading={saving}
            disabled={!dirty}
            onClick={() => void save()}
          >
            保存章节
          </Button>
          <Tooltip title="返回纯对话视图">
            <Button size="small" type="text" aria-label="关闭章节阅读" icon={<CloseOutlined />} onClick={onClose} />
          </Tooltip>
        </Space>
      </header>

      {loading ? (
        <div style={{ padding: 20 }}><Skeleton active paragraph={{ rows: 12 }} /></div>
      ) : error ? (
        <div style={{ padding: 20 }}>
          <Alert type="error" showIcon title={error} />
          <Button style={{ marginTop: 12 }} onClick={() => void loadChapter()}>重新加载</Button>
        </div>
      ) : (
        <div className="draft-canvas draft-canvas-embedded chapter-reader-body">
          <div className="chapter-quick-bar">
            <Space wrap size={[6, 6]}>
              <Button size="small" type="primary" ghost icon={<ThunderboltOutlined />}
                onClick={() => onContinueChapter(chapterSummary)}>让 AI 顺着续写</Button>
              <Button size="small" icon={<EditOutlined />}
                onClick={() => onRewriteChapter(chapterSummary)}>让 AI 改写本章</Button>
              <Button size="small" icon={<SafetyCertificateOutlined />}
                onClick={() => onReviewChapter(chapterSummary)}>让 AI 审阅挑刺</Button>
            </Space>
            <Space size={4} wrap>
              <Tag>{metrics.word_count} 字</Tag>
              <Tag color={metrics.dialogue_count === 0 && metrics.word_count >= 500 ? 'warning' : 'success'}>
                对话 {metrics.dialogue_ratio}%
              </Tag>
              {metrics.cliche_total > 0 && <Tag color="error">AI 套话 {metrics.cliche_total} 处</Tag>}
            </Space>
          </div>

          <Input
            aria-label="正式章节标题"
            className="chapter-title-input"
            value={title}
            prefix={<HighlightOutlined style={{ color: '#9b6b56' }} />}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="章节标题"
          />

          <div className="draft-canvas-editor-wrap">
            <Input.TextArea
              aria-label="正式章节正文"
              className="draft-canvas-textarea"
              value={content}
              onChange={(event) => setContent(event.target.value)}
              style={{ fontSize }}
              placeholder="在这里直接阅读或修改本章正文（按 Ctrl+S 保存）"
            />
          </div>
        </div>
      )}
    </section>
  )
}
