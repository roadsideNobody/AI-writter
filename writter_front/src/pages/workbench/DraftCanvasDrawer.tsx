import { CheckOutlined, CloseOutlined, SaveOutlined, ThunderboltOutlined } from '@ant-design/icons'
import { Alert, App, Button, Drawer, Input, Space, Tag } from 'antd'
import { useMemo, useState, type SyntheticEvent } from 'react'
import { workbenchApi, workbenchErrorMessage } from '@/api/workbench'
import type { SpanPatchMode, SpanPatchResponse, WorkbenchAsset } from '@/types/workbench'
import { analyzeLocalReadability } from './readability'

const QUICK_MODES: Array<{ mode: SpanPatchMode; label: string; allowWhole?: boolean }> = [
  { mode: 'de_ai', label: '去 AI 味提节奏', allowWhole: true },
  { mode: 'dialogue', label: '转对话/动作' },
  { mode: 'conflict', label: '扩写冲突拉扯' },
  { mode: 'tighten', label: '压缩去水' },
]

function DraftCanvasBody({ novelId, asset, onClose, onSaved }: {
  novelId: string
  asset: WorkbenchAsset
  onClose: () => void
  onSaved: () => void
}) {
  const { message } = App.useApp()
  const [content, setContent] = useState(asset.content)
  const [selection, setSelection] = useState<{ start: number; end: number }>({ start: 0, end: 0 })
  const [instruction, setInstruction] = useState('')
  const [patching, setPatching] = useState(false)
  const [saving, setSaving] = useState(false)
  const [patchResult, setPatchResult] = useState<SpanPatchResponse>()

  const metrics = useMemo(() => analyzeLocalReadability(content), [content])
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
    try {
      const result = await workbenchApi.patchAssetSpan(novelId, asset.id, {
        expected_version: asset.version,
        start,
        end,
        mode,
        instruction: instruction.trim(),
      })
      setPatchResult(result)
    } catch (error) {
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
    message.success('已替换选中段落，点击“保存新版本”即可落库')
  }

  const saveVersion = async () => {
    if (!content.trim()) return
    setSaving(true)
    try {
      await workbenchApi.updateAsset(novelId, asset.id, {
        title: asset.title,
        kind: asset.kind,
        content,
        expected_version: asset.version,
      })
      message.success('稿纸新版本已保存')
      onSaved()
      onClose()
    } catch (error) {
      message.error(workbenchErrorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  return <div className="draft-canvas">
    <section className="readability-bar" aria-label="网文可读性体检">
      <Space wrap>
        <Tag>总字数 {metrics.word_count}</Tag>
        <Tag color={metrics.dialogue_count === 0 && metrics.word_count >= 500 ? 'warning' : 'success'}>
          对话 {metrics.dialogue_count} 句 ({metrics.dialogue_ratio}%)
        </Tag>
        <Tag color={metrics.cliche_total > 0 ? 'error' : 'default'}>
          AI 套话 {metrics.cliche_total} 处
        </Tag>
        <Tag color={hasSelection ? 'processing' : 'default'}>
          {hasSelection ? `已选中 ${selection.end - selection.start} 字 (${selection.start}-${selection.end})` : '未选中段落'}
        </Tag>
      </Space>
      {metrics.warnings.length > 0 && <Alert
        type="warning"
        showIcon
        style={{ marginTop: 8 }}
        title={metrics.warnings.join(' ')}
      />}
    </section>

    <section className="canvas-actions" style={{ marginTop: 12 }}>
      <Space wrap>
        {QUICK_MODES.map((item) => <Button
          key={item.mode}
          size="small"
          icon={<ThunderboltOutlined />}
          loading={patching}
          disabled={patching || (!hasSelection && !item.allowWhole)}
          onClick={() => void runPatch(item.mode, item.allowWhole)}
        >{item.label}</Button>)}
      </Space>
      <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
        <Input
          aria-label="局部改写指令"
          value={instruction}
          onChange={(event) => setInstruction(event.target.value)}
          placeholder="可选：输入针对选中段落的自定义修改要求（如：让反派语气更逼人）"
        />
        <Button type="primary" loading={patching} disabled={patching || !hasSelection}
          onClick={() => void runPatch('custom')}>改写选中段</Button>
      </div>
    </section>

    {patchResult && <section className="span-diff-box" aria-label="局部改写对比" style={{ marginTop: 12 }}>
      <div className="span-diff-old"><strong>原文片段</strong><p>{patchResult.original_span}</p></div>
      <div className="span-diff-new"><strong>建议改写</strong><p>{patchResult.replacement_span}</p></div>
      <Space style={{ marginTop: 8 }}>
        <Button type="primary" size="small" icon={<CheckOutlined />} onClick={acceptPatch}>接受替换</Button>
        <Button size="small" icon={<CloseOutlined />} onClick={() => setPatchResult(undefined)}>放弃</Button>
      </Space>
    </section>}

    <Input.TextArea
      aria-label="精修稿纸正文"
      value={content}
      onChange={(event) => setContent(event.target.value)}
      onSelect={handleSelect}
      rows={16}
      style={{ marginTop: 12, fontFamily: 'inherit', lineHeight: 1.8 }}
    />

    <footer style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 12 }}>
      <Button onClick={onClose}>关闭</Button>
      <Button type="primary" icon={<SaveOutlined />} loading={saving} disabled={!dirty} onClick={() => void saveVersion()}>
        保存新版本
      </Button>
    </footer>
  </div>
}

export function DraftCanvasDrawer({ novelId, asset, onClose, onSaved }: {
  novelId: string
  asset?: WorkbenchAsset
  onClose: () => void
  onSaved: () => void
}) {
  return <Drawer
    title={asset ? `稿纸精修 · ${asset.title} (v${asset.version})` : '稿纸精修'}
    open={Boolean(asset)}
    onClose={onClose}
    size="large"
    destroyOnHidden
  >
    {asset && <DraftCanvasBody key={`${asset.id}:${asset.version}`} novelId={novelId} asset={asset} onClose={onClose} onSaved={onSaved} />}
  </Drawer>
}
