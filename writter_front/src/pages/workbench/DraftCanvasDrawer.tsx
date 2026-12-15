import {
  CheckOutlined,
  CloseOutlined,
  FontSizeOutlined,
  SaveOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons'
import { Alert, App, Button, Drawer, Input, Space, Spin, Tag, Tooltip } from 'antd'
import { useCallback, useEffect, useMemo, useState, type SyntheticEvent } from 'react'
import { workbenchApi, workbenchErrorMessage } from '@/api/workbench'
import type { SpanPatchMode, SpanPatchResponse, WorkbenchAsset } from '@/types/workbench'
import { analyzeLocalReadability } from './readability'

const QUICK_MODES: Array<{ mode: SpanPatchMode; label: string; allowWhole?: boolean }> = [
  { mode: 'de_ai', label: '去 AI 味提节奏', allowWhole: true },
  { mode: 'dialogue', label: '转对话/动作' },
  { mode: 'conflict', label: '扩写冲突拉扯' },
  { mode: 'tighten', label: '压缩去水' },
]

interface CachedCanvasState {
  content: string
  patchResult?: SpanPatchResponse
  patching?: boolean
}

const canvasCache = new Map<string, CachedCanvasState>()

function DraftCanvasBody({ novelId, novelType, asset, embedded = false, onClose, onSaved }: {
  novelId: string
  novelType?: string
  asset: WorkbenchAsset
  embedded?: boolean
  onClose: () => void
  onSaved: (updated?: WorkbenchAsset) => void
}) {
  const { message } = App.useApp()
  const cacheKey = `${novelId}:${asset.id}:${asset.version}`
  const cached = canvasCache.get(cacheKey)
  const [content, setContent] = useState(cached?.content ?? asset.content)
  const [selection, setSelection] = useState<{ start: number; end: number }>({ start: 0, end: 0 })
  const [instruction, setInstruction] = useState('')
  const [patching, setPatching] = useState(Boolean(cached?.patching))
  const [saving, setSaving] = useState(false)
  const [patchResult, setPatchResult] = useState<SpanPatchResponse | undefined>(cached?.patchResult)
  const [fontSize, setFontSize] = useState<number>(16)

  useEffect(() => {
    canvasCache.set(cacheKey, { content, patchResult, patching })
  }, [cacheKey, content, patchResult, patching])

  const metrics = useMemo(() => analyzeLocalReadability(content, novelType), [content, novelType])
  const hasSelection = selection.end > selection.start
  const dirty = content !== asset.content

  const handleSelect = (event: SyntheticEvent<HTMLTextAreaElement>) => {
    const target = event.currentTarget
    setSelection({ start: target.selectionStart || 0, end: target.selectionEnd || 0 })
  }

  const runPatch = async (mode: SpanPatchMode, allowWhole = false) => {
    const start = hasSelection ? selection.start : (allowWhole ? 0 : -1)
    const end = hasSelection ? selection.end : (allowWhole ? content.length : -1)
    if (start < 0 || end <= start) {
      message.warning('请先在稿纸中划选要局部改写的段落')
      return
    }
    if (dirty) {
      message.warning('当前稿纸有未保存改动，请先保存新版本后再发起 AI 局部精修')
      return
    }
    setPatching(true)
    canvasCache.set(cacheKey, { content, patchResult, patching: true })
    try {
      const result = await workbenchApi.patchAssetSpan(novelId, asset.id, {
        expected_version: asset.version,
        start,
        end,
        mode,
        instruction: instruction.trim(),
      })
      canvasCache.set(cacheKey, { content, patchResult: result, patching: false })
      setPatchResult(result)
    } catch (error) {
      canvasCache.set(cacheKey, { content, patchResult, patching: false })
      message.error(workbenchErrorMessage(error))
    } finally {
      setPatching(false)
    }
  }

  const acceptPatch = () => {
    if (!patchResult) return
    const next = content.slice(0, patchResult.start) + patchResult.replacement_span + content.slice(patchResult.end)
    setContent(next)
    setPatchResult(undefined)
    setSelection({ start: patchResult.start, end: patchResult.start + patchResult.replacement_span.length })
    message.success('已替换选中段落，按 Ctrl+S 或点击“保存新版本”落库')
  }

  const saveVersion = useCallback(async () => {
    if (!content.trim() || !dirty || saving) return
    setSaving(true)
    try {
      const updated = await workbenchApi.updateAsset(novelId, asset.id, {
        title: asset.title,
        kind: asset.kind,
        content,
        expected_version: asset.version,
      })
      canvasCache.delete(cacheKey)
      message.success('稿纸新版本已保存')
      onSaved(updated)
      if (!embedded) onClose()
    } catch (error) {
      message.error(workbenchErrorMessage(error))
    } finally {
      setSaving(false)
    }
  }, [asset.id, asset.kind, asset.title, asset.version, cacheKey, content, dirty, embedded, message, novelId, onClose, onSaved, saving])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault()
        void saveVersion()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [saveVersion])

  return <div className={`draft-canvas${embedded ? ' draft-canvas-embedded' : ''}`}>
    {embedded && (
      <header className="draft-canvas-header">
        <div className="draft-canvas-title">
          <span>CANVAS</span>
          <strong>{asset.title}</strong>
          <Tag>v{asset.version}</Tag>
          {dirty && <Tag color="warning">未保存</Tag>}
          {patching && <Tag color="processing">AI 精修中…</Tag>}
        </div>
        <Space size={6}>
          <Tooltip title="切换正文字号">
            <Button
              size="small"
              type="text"
              aria-label="切换正文字号"
              icon={<FontSizeOutlined />}
              onClick={() => setFontSize((size) => (size >= 18 ? 15 : size + 1))}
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
            onClick={() => void saveVersion()}
          >
            保存新版本
          </Button>
          <Tooltip title="关闭分屏稿纸">
            <Button size="small" type="text" aria-label="关闭稿纸" icon={<CloseOutlined />} onClick={onClose} />
          </Tooltip>
        </Space>
      </header>
    )}

    <section className="readability-bar" aria-label="网文可读性体检">
      <Space wrap size={[6, 6]}>
        <Tag>总字数 {metrics.word_count}</Tag>
        <Tag color={metrics.dialogue_count === 0 && metrics.word_count >= 500 ? 'warning' : 'success'}>
          对话 {metrics.dialogue_count} 句 ({metrics.dialogue_ratio}%)
        </Tag>
        <Tag color={metrics.cliche_total > 0 ? 'error' : 'default'}>
          AI 套话 {metrics.cliche_total} 处
        </Tag>
        <Tag color={hasSelection ? 'processing' : 'default'}>
          {hasSelection ? `已选中 ${selection.end - selection.start} 字 (${selection.start}-${selection.end})` : '划选正文可局部精修'}
        </Tag>
      </Space>
      {metrics.warnings.length > 0 && <Alert
        type="warning"
        showIcon
        style={{ marginTop: 8 }}
        title={metrics.warnings.join(' ')}
      />}
    </section>

    <section className="canvas-actions">
      <Space wrap size={[6, 6]}>
        {QUICK_MODES.map((item) => <Button
          key={item.mode}
          size="small"
          icon={<ThunderboltOutlined />}
          loading={patching}
          disabled={patching || (!hasSelection && !item.allowWhole)}
          onClick={() => void runPatch(item.mode, item.allowWhole)}
        >{item.label}</Button>)}
      </Space>
      <div className="canvas-instruction-row">
        <Input
          size="small"
          aria-label="局部改写指令"
          value={instruction}
          onChange={(event) => setInstruction(event.target.value)}
          placeholder="可选：针对选中段落输入具体修改要求（如：让反派语气更逼人）"
          onPressEnter={() => { if (hasSelection && !patching) void runPatch('custom') }}
        />
        <Button size="small" type="primary" loading={patching} disabled={patching || !hasSelection}
          onClick={() => void runPatch('custom')}>改写选中段</Button>
      </div>
      {patching && (
        <div className="wizard-running-bar" role="status">
          <Spin size="small" />
          <span>AI 正在生成改写建议，完成后将在下方显示红/绿对比…</span>
        </div>
      )}
    </section>

    {patchResult && <section className="span-diff-box" aria-label="局部改写对比">
      <div className="span-diff-old"><strong>原文片段</strong><p>{patchResult.original_span}</p></div>
      <div className="span-diff-new"><strong>建议改写</strong><p>{patchResult.replacement_span}</p></div>
      <Space style={{ marginTop: 8 }}>
        <Button type="primary" size="small" icon={<CheckOutlined />} onClick={acceptPatch}>接受替换</Button>
        <Button size="small" icon={<CloseOutlined />} onClick={() => setPatchResult(undefined)}>放弃</Button>
      </Space>
    </section>}

    <div className="draft-canvas-editor-wrap">
      <Input.TextArea
        aria-label="精修稿纸正文"
        className="draft-canvas-textarea"
        value={content}
        onChange={(event) => setContent(event.target.value)}
        onSelect={handleSelect}
        rows={embedded ? undefined : 16}
        style={{ fontSize }}
      />
    </div>

    {!embedded && (
      <footer className="draft-canvas-footer">
        <Button onClick={onClose}>关闭</Button>
        <Button type="primary" icon={<SaveOutlined />} loading={saving} disabled={!dirty} onClick={() => void saveVersion()}>
          保存新版本
        </Button>
      </footer>
    )}
  </div>
}

export function DraftCanvasPanel({ novelId, novelType, asset, onClose, onSaved }: {
  novelId: string
  novelType?: string
  asset: WorkbenchAsset
  onClose: () => void
  onSaved: (updated?: WorkbenchAsset) => void
}) {
  return (
    <section className="workbench-canvas-pane" aria-label="分屏精修稿纸">
      <DraftCanvasBody
        key={`${asset.id}:${asset.version}`}
        novelId={novelId}
        novelType={novelType}
        asset={asset}
        embedded
        onClose={onClose}
        onSaved={onSaved}
      />
    </section>
  )
}

export function DraftCanvasDrawer({ novelId, novelType, asset, onClose, onSaved }: {
  novelId: string
  novelType?: string
  asset?: WorkbenchAsset
  onClose: () => void
  onSaved: () => void
}) {
  return <Drawer
    title={asset ? `稿纸精修 · ${asset.title} (v${asset.version})` : '稿纸精修'}
    open={Boolean(asset)}
    onClose={onClose}
    size="large"
  >
    {asset && <DraftCanvasBody key={`${asset.id}:${asset.version}`} novelId={novelId} novelType={novelType} asset={asset} onClose={onClose} onSaved={onSaved} />}
  </Drawer>
}
