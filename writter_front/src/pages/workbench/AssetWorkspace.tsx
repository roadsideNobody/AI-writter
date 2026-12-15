import {
  CheckCircleOutlined,
  ClockCircleOutlined,
  CopyOutlined,
  DatabaseOutlined,
  EditOutlined,
  FileAddOutlined,
  FileSearchOutlined,
  HistoryOutlined,
  MoreOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons'
import {
  Alert,
  App,
  Button,
  Checkbox,
  Drawer,
  Dropdown,
  Empty,
  Form,
  Input,
  InputNumber,
  Modal,
  Radio,
  Segmented,
  Select,
  Tag,
  Tooltip,
} from 'antd'
import { useEffect, useMemo, useState } from 'react'
import { novelApi } from '@/api/novel'
import { workbenchApi, workbenchErrorMessage } from '@/api/workbench'
import type { ChapterSummary, NovelResponse } from '@/types/novel'
import type {
  AdoptionAcceptance,
  AssetReviewIssue,
  WorkbenchAsset,
  WorkbenchAssetKind,
  WorkbenchSource,
} from '@/types/workbench'
import { DraftCanvasDrawer } from './DraftCanvasDrawer'
import { StoryLedgerPanel } from './StoryLedgerPanel'

export interface AssetDraft {
  content: string
  sourceMessageId?: string
  title?: string
  kind?: WorkbenchAssetKind
}

interface AssetFormValues {
  title: string
  kind: WorkbenchAssetKind
  content: string
}

interface AdoptionFormValues {
  acceptance: AdoptionAcceptance
  target: 'append' | 'existing'
  chapter_number?: number
  target_chapter_id?: string
}

type AssetFilterGroup = 'all' | 'chapter' | 'setting' | 'outline'

const kindOptions: Array<{ value: WorkbenchAssetKind; label: string }> = [
  { value: 'idea', label: '灵感' },
  { value: 'world', label: '世界设定' },
  { value: 'character', label: '角色' },
  { value: 'outline', label: '大纲' },
  { value: 'chapter', label: '章节草稿' },
  { value: 'reference', label: '参考资料' },
]

function kindLabel(kind: WorkbenchAssetKind): string {
  return kindOptions.find((item) => item.value === kind)?.label || kind
}

function reviewLabel(asset: WorkbenchAsset): string {
  const gate = asset.review?.gate
  if (gate && typeof gate === 'object') {
    const decision = (gate as { decision?: string }).decision
    if (decision === 'pass') return '已通过'
    if (decision) return '有审阅问题'
  }
  return asset.review ? '已审阅' : '未审阅'
}

function formatScore(score: unknown): string | undefined {
  if (typeof score !== 'number' || Number.isNaN(score)) return undefined
  if (score > 0 && score <= 1) return String(Math.round(score * 100))
  return String(Math.round(score * 10) / 10)
}

function defaultAcceptance(asset?: WorkbenchAsset): AdoptionAcceptance {
  if (!asset?.review) return 'unreviewed'
  const gate = asset.review.gate
  if (gate && typeof gate === 'object' && (gate as { decision?: string }).decision === 'pass') return 'reviewed'
  return 'with_issues'
}

function AssetEditor({ novelId, draft, editing, onClose, onSaved }: {
  novelId: string
  draft?: AssetDraft
  editing?: WorkbenchAsset
  onClose: () => void
  onSaved: (asset: WorkbenchAsset) => void
}) {
  const { message } = App.useApp()
  const [form] = Form.useForm<AssetFormValues>()
  const [saving, setSaving] = useState(false)
  const open = Boolean(draft || editing)
  useEffect(() => {
    if (!open) return
    form.setFieldsValue(editing ? {
      title: editing.title, kind: editing.kind, content: editing.content,
    } : {
      title: draft?.title || '', kind: draft?.kind || 'idea', content: draft?.content || '',
    })
  }, [draft, editing, form, open])
  const submit = async () => {
    const values = await form.validateFields()
    setSaving(true)
    try {
      const asset = editing
        ? await workbenchApi.updateAsset(novelId, editing.id, { ...values, expected_version: editing.version })
        : await workbenchApi.createAsset(novelId, {
          ...values,
          ...(draft?.sourceMessageId ? { source_message_id: draft.sourceMessageId } : {}),
        })
      onSaved(asset)
      onClose()
      message.success(editing ? '资产已更新' : '资产已保存')
    } catch (error) {
      message.error(workbenchErrorMessage(error))
    } finally {
      setSaving(false)
    }
  }
  return <Modal title={editing ? '编辑资产' : '保存为资产'} open={open} onCancel={onClose}
    onOk={() => void submit()} confirmLoading={saving} okText="保存" destroyOnHidden>
    <Form form={form} layout="vertical" requiredMark={false}>
      <Form.Item name="title" label="名称" rules={[{ required: true, message: '请填写资产名称' }]}>
        <Input maxLength={100} />
      </Form.Item>
      <Form.Item name="kind" label="类型" rules={[{ required: true }]}><Select options={kindOptions} /></Form.Item>
      <Form.Item name="content" label="内容" rules={[{ required: true, message: '资产内容不能为空' }]}>
        <Input.TextArea rows={12} />
      </Form.Item>
    </Form>
  </Modal>
}

function inferDefaultAdoptionTarget(asset: WorkbenchAsset | undefined, chapters: ChapterSummary[]) {
  if (!asset) return
  const provenance = asset.provenance
  const adoption = provenance?.adoption as { chapter_id?: string } | undefined
  for (const id of [asset.adopted_chapter_id, provenance?.target_chapter_id, adoption?.chapter_id]) {
    const matched = chapters.find((chapter) => chapter.id === id)
    if (matched) return matched
  }
  return chapters.find((chapter) => chapter.chapter_index === provenance?.chapter_index)
}

function AdoptionDialog({ novelId, asset, chapters, onClose, onAdopted, onActivityChange }: {
  novelId: string
  asset?: WorkbenchAsset
  chapters: ChapterSummary[]
  onClose: () => void
  onAdopted: (target: AdoptionFormValues['target']) => void
  onActivityChange?: (activity?: string) => void
}) {
  const { message } = App.useApp()
  const [form] = Form.useForm<AdoptionFormValues>()
  const matched = inferDefaultAdoptionTarget(asset, chapters)
  const defaultTarget = matched ? 'existing' : 'append'
  const target = Form.useWatch('target', form) ?? defaultTarget
  const [saving, setSaving] = useState(false)
  const submit = async () => {
    if (!asset) return
    const values = await form.validateFields()
    const selected = chapters.find((chapter) => chapter.id === values.target_chapter_id)
    if (values.target === 'existing' && !selected) {
      message.warning('目标章节已不存在，请重新选择')
      return
    }
    setSaving(true)
    onActivityChange?.(`正在将《${asset.title}》采纳为正式章节并更新故事记忆…`)
    try {
      await workbenchApi.adoptAsset(novelId, asset.id, {
        expected_version: asset.version,
        acceptance: values.acceptance,
        ...(values.target === 'existing' && selected ? {
          target_chapter_id: selected.id,
          expected_chapter_version: selected.version,
        } : { chapter_index: Math.max(0, (values.chapter_number ?? chapters.length + 1) - 1) }),
      })
      message.success('章节草稿已采用')
      onAdopted(values.target)
      onClose()
    } catch (error) {
      message.error(workbenchErrorMessage(error))
    } finally {
      setSaving(false)
      onActivityChange?.(undefined)
    }
  }
  return <Modal
    title="采用章节草稿"
    open={Boolean(asset)}
    onCancel={() => { if (!saving) onClose() }}
    onOk={() => void submit()}
    okText="确认采用"
    confirmLoading={saving}
    closable={!saving}
    mask={{ closable: !saving }}
    cancelButtonProps={{ disabled: saving }}
    destroyOnHidden
  >
    <Alert type="warning" showIcon title={matched
      ? `检测到该草稿对应第 ${matched.chapter_index + 1} 章，默认覆盖更新原章，也可手动切为追加。`
      : '采用后将写入正式章节，并更新作品进度与记忆。'} />
    <Form form={form} layout="vertical" clearOnDestroy initialValues={{
      acceptance: defaultAcceptance(asset), target: defaultTarget,
      target_chapter_id: matched?.id, chapter_number: chapters.length + 1,
    }}>
      <Form.Item name="acceptance" label="审阅结论" rules={[{ required: true }]}>
        <Select options={[
          { value: 'reviewed', label: '已审阅通过' },
          { value: 'with_issues', label: '带问题采用' },
          { value: 'unreviewed', label: '未经审阅采用' },
        ]} />
      </Form.Item>
      <Form.Item name="target" label="采用位置"><Radio.Group options={[
        { value: 'append', label: '追加为新章节' }, { value: 'existing', label: '替换现有章节' },
      ]} /></Form.Item>
      {target === 'existing' ? <Form.Item name="target_chapter_id" label="目标章节"
        rules={[{ required: true, message: '请选择目标章节' }]}>
        <Select options={chapters.map((chapter) => ({
          value: chapter.id, label: `第 ${chapter.chapter_index + 1} 章 · ${chapter.title}`,
        }))} />
      </Form.Item> : <Form.Item name="chapter_number" label="章节序号"
        rules={[{ required: true, message: '请填写章节序号' }]}>
        <InputNumber min={1} max={Math.max(chapters.length + 101, 101)} />
      </Form.Item>}
    </Form>
  </Modal>
}

function SourceDrawer({ sources, available, open, onClose }: {
  sources: WorkbenchSource[]
  available: boolean
  open: boolean
  onClose: () => void
}) {
  return <Drawer title="检索来源" open={open} onClose={onClose} size="large">
    {!available && <Alert type="warning" showIcon title="关键词检索暂不可用，固定设定仍会继续参与创作。" />}
    {sources.length ? <ul className="workbench-plain-list">
      {sources.map((source, index) => <li key={`${source.source_id}:${source.start}:${index}`}>
        <article className="source-hit">
          <header><strong>{source.title}</strong><Tag>v{source.version}</Tag><span>{source.start}-{source.end}</span></header>
          <p>{source.text}</p><small>{source.source_type} · 匹配度 {source.score.toFixed(3)}</small>
        </article>
      </li>)}
    </ul> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有匹配来源" />}
  </Drawer>
}

function isBlocking(issue: AssetReviewIssue) {
  return issue.priority_action === 'must_fix' && !issue.issue_resolved && issue.evidence_valid === true
}

function dimension(issue: AssetReviewIssue) {
  const labels: Record<string, string> = {
    clarity: '反谜语人', realism: '现实常识', consistency: '连续性', continuity: '连续性', character: '人物一致',
    logic: '情节逻辑', plot_hole: '情节漏洞', padding: '冗余', pacing: '节奏', voice: '人物口吻', cliche: '套话',
    power_system: '能力边界', tension_gap: '张力', genre_promise: '题材兑现', trope_misuse: '桥段', genre_logic: '题材逻辑',
  }
  const text = `${issue.dimension ?? ''} ${issue.description ?? ''}`
  if (/反谜语人|前提不清|难以理解|缺少交代|归属不明/.test(text)) return '反谜语人'
  if (/现实常识|法理|现实流程|不合常理/.test(text)) return '现实常识'
  return labels[String(issue.dimension)] ?? labels[String(issue.type)] ?? '编辑建议'
}

function reviewSummary(issues: AssetReviewIssue[]) {
  const active = issues.filter((issue) => !issue.issue_resolved)
  return `阻断 ${active.filter(isBlocking).length} 项 · ${active.length} 个问题`
}

function ReviewPreview({ asset }: { asset: WorkbenchAsset }) {
  const review = asset.review
  if (!review) return <small>v{asset.version} · {reviewLabel(asset)}</small>
  const issues = review.issues.filter((issue) => !issue.issue_resolved)
  const first = issues.find(isBlocking) ?? issues.find((issue) => issue.evidence) ?? issues[0]
  const score = formatScore(review.gate.score)
  return <>
    <small>{reviewSummary(issues)}</small>
    {first && <p><Tag>{dimension(first)}</Tag>{first.evidence && first.evidence_valid !== false ? `“${first.evidence}”` : first.description}</p>}
    <small>v{asset.version} · {reviewLabel(asset)} {score && <Tag>{score} 分</Tag>}</small>
  </>
}

function ReviewDrawer({ asset, onClose, onRepairIssue }: {
  asset?: WorkbenchAsset
  onClose: () => void
  onRepairIssue?: (asset: WorkbenchAsset, issue: NonNullable<WorkbenchAsset['review']>['issues'][number]) => void
}) {
  const review = asset?.review
  const ordered = [...(review?.issues ?? [])].sort((a, b) => Number(isBlocking(b)) - Number(isBlocking(a)))
  const decisions: Record<string, string> = { pass: '通过', patch: '局部修订', refactor: '结构调整', human_review: '待人工复核' }
  const decision = decisions[review?.gate.decision ?? ''] ?? '待处理'
  return <Drawer title="章节审阅结果" open={Boolean(asset)} onClose={onClose} size="large">
    {review ? <div className="asset-review-result">
      <header><div><span>审阅批注</span><strong>{reviewSummary(ordered)}</strong></div>
        <div><span>v{review.asset_version} · {decision}</span></div>
        <div><span>参考分</span><Tag>{formatScore(review.gate.score) ?? '—'}</Tag></div></header>
      <section><h3>审阅问题</h3>{ordered.length ? ordered.map((issue, index) => <article key={index}>
        <div><Tag color={isBlocking(issue) ? 'error' : 'default'}>{issue.issue_resolved ? '已解决' : isBlocking(issue) ? '阻断' : '建议'}</Tag>
          <Tag color="blue">{dimension(issue)}</Tag>
          <strong>{issue.description || '未命名问题'}</strong></div>
        {issue.evidence && <blockquote>{issue.evidence_valid === false ? '待核对摘录' : '原文'}：“{issue.evidence}”</blockquote>}{issue.suggestion && <small>{issue.suggestion}</small>}
        {asset && onRepairIssue && <div style={{ marginTop: 8 }}>
          <Button size="small" type="primary" ghost onClick={() => { onRepairIssue(asset, issue); onClose() }}>按此建议修复</Button>
        </div>}
      </article>) : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有发现问题" />}</section>
    </div> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无审阅结果" />}
  </Drawer>
}

export function AssetWorkspace({
  novelId,
  novelType,
  assets,
  legacySources,
  chapters,
  selectedIds,
  activeCanvasAssetId,
  draft,
  onDraftConsumed,
  onSelectionChange,
  onChanged,
  onRepairIssue,
  onOpenCanvas,
  onCarryToNextChapter,
  onActivityChange,
}: {
  novelId: string
  novelType?: string
  assets: WorkbenchAsset[]
  legacySources: WorkbenchSource[]
  chapters: ChapterSummary[]
  selectedIds: string[]
  activeCanvasAssetId?: string
  draft?: AssetDraft
  onDraftConsumed: () => void
  onSelectionChange: (ids: string[]) => void
  onChanged: (adoptionTarget?: AdoptionFormValues['target']) => void
  onRepairIssue?: (asset: WorkbenchAsset, issue: NonNullable<WorkbenchAsset['review']>['issues'][number]) => void
  onOpenCanvas?: (asset: WorkbenchAsset) => void
  onCarryToNextChapter?: (guidance: string) => void
  onActivityChange?: (activity?: string) => void
}) {
  const { message } = App.useApp()
  const [editorDraft, setEditorDraft] = useState<AssetDraft>()
  const [editing, setEditing] = useState<WorkbenchAsset>()
  const [history, setHistory] = useState<WorkbenchAsset[]>([])
  const [historyAsset, setHistoryAsset] = useState<WorkbenchAsset>()
  const [compareVersion, setCompareVersion] = useState<WorkbenchAsset>()
  const [historyOpen, setHistoryOpen] = useState(false)
  const [copying, setCopying] = useState<WorkbenchAsset>()
  const [novels, setNovels] = useState<NovelResponse[]>([])
  const [copyTarget, setCopyTarget] = useState<string>()
  const [adopting, setAdopting] = useState<WorkbenchAsset>()
  const [polishing, setPolishing] = useState<WorkbenchAsset>()
  const [reviewDetails, setReviewDetails] = useState<WorkbenchAsset>()
  const [activeTab, setActiveTab] = useState<'assets' | 'ledger'>('assets')
  const [kindFilter, setKindFilter] = useState<AssetFilterGroup>('all')
  const [sources, setSources] = useState<WorkbenchSource[]>([])
  const [sourceOpen, setSourceOpen] = useState(false)
  const [searchAvailable, setSearchAvailable] = useState(true)
  const [searching, setSearching] = useState(false)
  const [reviewingId, setReviewingId] = useState<string>()

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds])
  const filteredAssets = useMemo(() => {
    if (kindFilter === 'all') return assets
    if (kindFilter === 'chapter') return assets.filter((item) => item.kind === 'chapter')
    if (kindFilter === 'setting') return assets.filter((item) => item.kind === 'world' || item.kind === 'character')
    return assets.filter((item) => item.kind === 'outline' || item.kind === 'idea' || item.kind === 'reference')
  }, [assets, kindFilter])

  const toggle = (assetId: string, checked: boolean) => onSelectionChange(
    checked ? [...selectedIds, assetId] : selectedIds.filter((id) => id !== assetId),
  )
  const openHistory = async (asset: WorkbenchAsset) => {
    setHistoryAsset(asset)
    setCompareVersion(undefined)
    setHistoryOpen(true)
    try { setHistory(await workbenchApi.assetVersions(novelId, asset.id)) }
    catch (error) { message.error(workbenchErrorMessage(error)) }
  }
  const restoreVersion = async (version: WorkbenchAsset) => {
    if (!historyAsset) return
    try {
      await workbenchApi.updateAsset(novelId, historyAsset.id, {
        title: version.title, kind: historyAsset.kind, content: version.content, expected_version: historyAsset.version,
      })
      message.success(`已将 v${version.version} 恢复为新版本`)
      setHistoryOpen(false)
      setCompareVersion(undefined)
      onChanged()
    } catch (error) { message.error(workbenchErrorMessage(error)) }
  }
  const openCopy = async (asset: WorkbenchAsset) => {
    setCopying(asset)
    try { setNovels((await novelApi.list()).filter((novel) => novel.id !== novelId)) }
    catch { message.error('作品列表读取失败') }
  }
  const copy = async () => {
    if (!copying || !copyTarget) return
    try {
      await workbenchApi.copyAsset(novelId, copying.id, {
        target_novel_id: copyTarget, expected_version: copying.version,
      })
      message.success('资产副本已保存到目标作品')
      setCopying(undefined)
    } catch (error) { message.error(workbenchErrorMessage(error)) }
  }
  const review = async (asset: WorkbenchAsset) => {
    setReviewingId(asset.id)
    onActivityChange?.(`正在审阅章节草稿《${asset.title}》…`)
    try { const value = await workbenchApi.reviewAsset(novelId, asset.id, asset.version); setReviewDetails(value); message.success('章节草稿已审阅'); onChanged() }
    catch (error) { message.error(workbenchErrorMessage(error)) }
    finally { setReviewingId(undefined); onActivityChange?.(undefined) }
  }
  const search = async (query: string) => {
    if (!query.trim()) return
    setSearching(true)
    try { const result = await workbenchApi.search(novelId, query.trim()); setSources(result.hits); setSearchAvailable(result.available); setSourceOpen(true) }
    catch (error) { message.error(workbenchErrorMessage(error)) }
    finally { setSearching(false) }
  }
  const reindex = async () => {
    try { await workbenchApi.reindex(novelId); message.success('检索索引已更新') }
    catch (error) { message.error(workbenchErrorMessage(error)) }
  }
  const handleOpenCanvas = (asset: WorkbenchAsset) => {
    if (onOpenCanvas) onOpenCanvas(asset)
    else setPolishing(asset)
  }

  return <>
    <aside className="workbench-assets" aria-label="作品资产">
      <header className="pane-heading"><div><span>NOTES</span><h2>设定与资料</h2></div>
        <div className="asset-header-actions">
          <Tooltip title="新建设定/草稿"><Button size="small" aria-label="新建资产" icon={<FileAddOutlined />} onClick={() => setEditorDraft({ content: '' })}>新建</Button></Tooltip>
          <Tooltip title="刷新检索索引"><Button size="small" type="text" aria-label="重建检索索引" icon={<ReloadOutlined />} onClick={() => void reindex()} /></Tooltip>
        </div>
      </header>
      <div className="asset-tab-wrap">
        <Segmented block size="small" value={activeTab} onChange={(value) => setActiveTab(value as 'assets' | 'ledger')}
          options={[{ value: 'assets', label: `设定与草稿 (${assets.length})` }, { value: 'ledger', label: '故事账本' }]} />
      </div>
      {activeTab === 'ledger' ? (
        <div className="asset-list">
          <StoryLedgerPanel novelId={novelId} onCarryToNextChapter={onCarryToNextChapter} />
        </div>
      ) : <>
        <Input.Search aria-label="检索来源" placeholder="搜设定、人物或已写章节" enterButton={<FileSearchOutlined />}
          loading={searching} onSearch={(value) => void search(value)} />
        {assets.length >= 3 && (
          <div className="asset-kind-filters" role="group" aria-label="按类型筛选资产">
            {([
              ['all', '全部'],
              ['chapter', '章节草稿'],
              ['setting', '设定/角色'],
              ['outline', '大纲/灵感'],
            ] as Array<[AssetFilterGroup, string]>).map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={kindFilter === key ? 'active' : ''}
                onClick={() => setKindFilter(key)}
              >
                {label}
              </button>
            ))}
          </div>
        )}
        <div className="asset-list" aria-live="polite">
          {filteredAssets.length ? filteredAssets.map((asset) => {
            const isActiveCanvas = activeCanvasAssetId === asset.id
            return <article className={`asset-row${isActiveCanvas ? ' canvas-active' : ''}`} key={asset.id}>
              <Checkbox aria-label={`引用资产 ${asset.title}`} checked={selectedSet.has(asset.id)}
                onChange={(event) => toggle(asset.id, event.target.checked)} />
              <div className="asset-copy">
                <header><strong>{asset.title}</strong><Tag>{kindLabel(asset.kind)}</Tag></header>
                <p>{asset.content}</p>
                <ReviewPreview asset={asset} />
              </div>
              <Dropdown trigger={['click']} menu={{ items: [
                { key: 'edit', icon: <EditOutlined />, label: '编辑', onClick: () => setEditing(asset) },
                { key: 'history', icon: <HistoryOutlined />, label: '版本历史', onClick: () => void openHistory(asset) },
                { key: 'copy', icon: <CopyOutlined />, label: '复制到其他作品', onClick: () => void openCopy(asset) },
              ] }}><Button size="small" type="text" aria-label={`管理资产 ${asset.title}`} icon={<MoreOutlined />} /></Dropdown>
              {asset.kind === 'chapter' && <div className="asset-chapter-actions">
                <Button size="small" type={isActiveCanvas ? 'primary' : 'default'} ghost={isActiveCanvas}
                  aria-label="稿纸精修" icon={<ThunderboltOutlined />} onClick={() => handleOpenCanvas(asset)}>
                  {isActiveCanvas ? '已打开稿纸' : '稿纸精修'}
                </Button>
                {asset.review && <Button size="small" aria-label="查看审阅结果" onClick={() => setReviewDetails(asset)}>审阅结果</Button>}
                <Button size="small" aria-label="审阅章节草稿" loading={reviewingId === asset.id} disabled={Boolean(reviewingId)}
                  icon={<SafetyCertificateOutlined />} onClick={() => void review(asset)}>审阅</Button>
                <Button size="small" type="primary" aria-label="采用为章节" icon={<CheckCircleOutlined />} onClick={() => setAdopting(asset)}>采用</Button>
              </div>}
            </article>
          }) : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={assets.length ? '当前分类下暂无资产' : '暂无资产'} />}
          {legacySources.length > 0 && <section className="legacy-sources" aria-label="原始设定">
            <header><DatabaseOutlined /><strong>原始设定</strong><Tag>只读</Tag></header>
            {legacySources.map((source) => <article key={source.source_id}>
              <div><strong>{source.title}</strong><p>{source.text}</p></div>
              <Button size="small" onClick={() => setEditorDraft({
                title: source.title, content: source.text,
                kind: source.title.includes('角色') ? 'character' : source.title.includes('大纲') ? 'outline' : 'world',
              })}>另存为资产</Button>
            </article>)}
          </section>}
        </div>
      </>}
    </aside>
    <AssetEditor novelId={novelId} draft={editorDraft || draft} editing={editing}
      onClose={() => { setEditorDraft(undefined); setEditing(undefined); if (draft) onDraftConsumed() }} onSaved={() => onChanged()} />
    <Drawer title="资产版本历史与分支对比" open={historyOpen} onClose={() => { setHistoryOpen(false); setCompareVersion(undefined) }} size="large">
      {compareVersion && historyAsset && <section className="span-diff-box" aria-label="版本对比" style={{ marginBottom: 14 }}>
        <div className="span-diff-old"><strong>历史版本 v{compareVersion.version}（{compareVersion.title}）</strong><p>{compareVersion.content}</p></div>
        <div className="span-diff-new"><strong>当前版本 v{historyAsset.version}（{historyAsset.title}）</strong><p>{historyAsset.content}</p></div>
        <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
          <Button size="small" type="primary" onClick={() => void restoreVersion(compareVersion)}>恢复 v{compareVersion.version} 为新版本</Button>
          <Button size="small" onClick={() => setCompareVersion(undefined)}>关闭对比</Button>
        </div>
      </section>}
      {history.length ? <ul className="workbench-plain-list">
        {history.map((version) => <li key={version.version}>
          <article className="asset-version">
            <header><ClockCircleOutlined /><strong>v{version.version}</strong><span>{version.title}</span>
              {historyAsset && version.version !== historyAsset.version && <Button size="small" type="link"
                onClick={() => setCompareVersion(version)}>与当前版本对比</Button>}
            </header><p>{version.content}</p>
          </article>
        </li>)}
      </ul> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无历史版本" />}
    </Drawer>
    <Modal title="复制到其他作品" open={Boolean(copying)} onCancel={() => setCopying(undefined)} onOk={() => void copy()}
      okText="复制" okButtonProps={{ disabled: !copyTarget }} destroyOnHidden>
      <Select aria-label="目标作品" value={copyTarget} onChange={setCopyTarget} placeholder="选择目标作品" style={{ width: '100%' }}
        options={novels.map((novel) => ({ value: novel.id, label: novel.title || '未命名作品' }))} />
    </Modal>
    <AdoptionDialog novelId={novelId} asset={adopting} chapters={chapters} onClose={() => setAdopting(undefined)} onAdopted={onChanged} onActivityChange={onActivityChange} />
    <ReviewDrawer asset={reviewDetails} onClose={() => setReviewDetails(undefined)} onRepairIssue={onRepairIssue} />
    <DraftCanvasDrawer novelType={novelType} novelId={novelId} asset={polishing} onClose={() => setPolishing(undefined)} onSaved={() => onChanged()} />
    <SourceDrawer sources={sources} available={searchAvailable} open={sourceOpen} onClose={() => setSourceOpen(false)} />
  </>
}
