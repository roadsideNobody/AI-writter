import {
  BookOutlined,
  DownloadOutlined,
  EditOutlined,
  MessageOutlined,
  PlusOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons'
import { App, Button, Empty, Input, Modal, Segmented, Skeleton, Tooltip } from 'antd'
import { useState } from 'react'
import { novelApi } from '@/api/novel'
import { workbenchErrorMessage } from '@/api/workbench'
import type { ChapterSummary } from '@/types/novel'
import type { WorkbenchOverview } from '@/types/workbench'

export function ChapterNavigationSidebar({
  novelId,
  novelTitle,
  overview,
  activeConversationId,
  activeChapterId,
  nextChapterNumber,
  loading,
  disabledWrite,
  beatsPlanning = false,
  beatsElapsed = 0,
  hasPendingBeats = false,
  onSelectChapter,
  onStartNextChapter,
  onSelectConversation,
  onCreateConversation,
  onRenameConversation,
}: {
  novelId: string
  novelTitle: string
  overview?: WorkbenchOverview
  activeConversationId?: string
  activeChapterId?: string
  nextChapterNumber: number
  loading: boolean
  disabledWrite: boolean
  beatsPlanning?: boolean
  beatsElapsed?: number
  hasPendingBeats?: boolean
  onSelectChapter: (chapter: ChapterSummary) => void
  onStartNextChapter: () => void
  onSelectConversation: (id: string) => void
  onCreateConversation: () => void
  onRenameConversation: (id: string, title: string) => void
}) {
  const { message } = App.useApp()
  const [tab, setTab] = useState<'chapters' | 'sessions'>('chapters')
  const [renaming, setRenaming] = useState<{ id: string; title: string }>()
  const [exporting, setExporting] = useState(false)
  const chapters = overview?.chapters || []

  const exportBook = async () => {
    setExporting(true)
    try {
      const blob = await novelApi.exportManuscript(novelId, 'txt')
      const url = window.URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = `${novelTitle || '作品全集'}.txt`
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      window.URL.revokeObjectURL(url)
      message.success('全书 TXT 已开始下载')
    } catch (error) {
      message.error(workbenchErrorMessage(error))
    } finally {
      setExporting(false)
    }
  }

  return (
    <aside className="workbench-conversations" aria-label="章节与会话">
      <div className="sidebar-primary-cta">
        <Button
          type="primary"
          block
          icon={<ThunderboltOutlined />}
          loading={beatsPlanning}
          disabled={disabledWrite}
          onClick={onStartNextChapter}
        >
          {beatsPlanning
            ? `节拍生成中${beatsElapsed > 0 ? ` (${beatsElapsed}s)` : ''}…`
            : hasPendingBeats
              ? `继续确认第 ${nextChapterNumber} 章节拍`
              : `写第 ${nextChapterNumber} 章`}
        </Button>
      </div>

      <div className="sidebar-tab-wrap">
        <Segmented
          block
          size="small"
          value={tab}
          onChange={(value) => setTab(value as 'chapters' | 'sessions')}
          options={[
            { value: 'chapters', label: `章节目录 (${chapters.length})` },
            { value: 'sessions', label: '历史对话' },
          ]}
        />
      </div>

      {tab === 'chapters' ? (
        <>
          <div className="conversation-list chapter-toc-list" aria-label="章节目录">
            {loading ? (
              <Skeleton active paragraph={{ rows: 6 }} />
            ) : chapters.length ? (
              chapters.map((chapter) => (
                <button
                  type="button"
                  key={chapter.id}
                  className={activeChapterId === chapter.id ? 'active' : ''}
                  onClick={() => onSelectChapter(chapter)}
                >
                  <span className="chapter-toc-icon"><BookOutlined /></span>
                  <span>
                    <strong>第 {chapter.chapter_index + 1} 章 · {chapter.title || '未命名'}</strong>
                    <small>{chapter.word_count} 字 · {chapter.review_status === 'passed' ? '已过审' : '可编辑'}</small>
                  </span>
                  <span className="chapter-toc-arrow">›</span>
                </button>
              ))
            ) : (
              <div className="chapter-toc-empty">
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description="还没有正式章节"
                />
                <p>点上方「写第 1 章」按节拍直接生成，或在右侧对话框让 AI 先立设定与大纲。</p>
              </div>
            )}
          </div>
          {chapters.length > 0 && (
            <footer className="sidebar-footer">
              <Button
                size="small"
                block
                icon={<DownloadOutlined />}
                loading={exporting}
                onClick={() => void exportBook()}
              >
                导出全书 (.txt)
              </Button>
            </footer>
          )}
        </>
      ) : (
        <>
          <div className="sessions-subbar">
            <span>共 {overview?.conversations.length || 0} 个对话</span>
            <Tooltip title="新建对话">
              <Button size="small" type="text" aria-label="新建会话" icon={<PlusOutlined />} onClick={onCreateConversation}>
                新对话
              </Button>
            </Tooltip>
          </div>
          <div className="conversation-list" aria-label="创作会话">
            {loading ? <Skeleton active paragraph={{ rows: 6 }} /> : overview?.conversations.length ? overview.conversations.map((conversation) => (
              <button
                type="button"
                className={activeConversationId === conversation.id ? 'active' : ''}
                key={conversation.id}
                onClick={() => onSelectConversation(conversation.id)}
              >
                <span><MessageOutlined /></span>
                <span>
                  <strong>{conversation.title}</strong>
                  <small>{new Date(conversation.updated_at).toLocaleString('zh-CN')}</small>
                </span>
                <span
                  role="button"
                  tabIndex={0}
                  aria-label={`重命名 ${conversation.title}`}
                  onClick={(event) => {
                    event.stopPropagation()
                    setRenaming({ id: conversation.id, title: conversation.title })
                  }}
                >
                  <EditOutlined />
                </span>
              </button>
            )) : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无会话" />}
          </div>
        </>
      )}

      <Modal
        title="重命名会话"
        open={Boolean(renaming)}
        onCancel={() => setRenaming(undefined)}
        okText="保存"
        onOk={() => {
          if (renaming?.title.trim()) onRenameConversation(renaming.id, renaming.title.trim())
          setRenaming(undefined)
        }}
      >
        <Input
          aria-label="会话名称"
          value={renaming?.title || ''}
          maxLength={80}
          onChange={(event) => setRenaming((value) => value ? { ...value, title: event.target.value } : value)}
        />
      </Modal>
    </aside>
  )
}
