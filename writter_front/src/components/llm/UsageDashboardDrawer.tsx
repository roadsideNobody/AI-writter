import { BarChartOutlined, ReloadOutlined, SettingOutlined } from '@ant-design/icons'
import { Alert, Button, Drawer, Empty, Segmented, Skeleton, Space, Table, Tag } from 'antd'
import { useCallback, useEffect, useState } from 'react'
import { tenantApi } from '@/api/auth'
import { workbenchErrorMessage } from '@/api/workbench'
import type { LlmUsageReport } from '@/types/auth'

const ACTION_LABELS: Record<string, string> = {
  write: '写作正文',
  continue: '续写正文',
  rewrite: '改写润色',
  beats: '三步节拍卡',
  adopt: '入库记忆结算',
  review: '章节审阅',
  patch_span: '稿纸局部精修',
  discuss: '剧情讨论',
  outline: '大纲规划',
  setting: '设定完善',
}

function formatMoney(amount: number, currency: 'CNY' | 'USD'): string {
  const symbol = currency === 'USD' ? '$' : '¥'
  return `${symbol}${amount.toFixed(amount < 0.01 && amount > 0 ? 4 : 3)}`
}

function formatTokens(count: number): string {
  if (count >= 10000) return `${(count / 10000).toFixed(2)}万`
  return count.toLocaleString('zh-CN')
}

function UsageKpiGrid({ report, chapterCount, isNovelScope }: {
  report: LlmUsageReport
  chapterCount: number
  isNovelScope: boolean
}) {
  const { summary, pricing } = report
  const perChapter = isNovelScope && chapterCount > 0 ? summary.estimated_cost / chapterCount : 0
  return (
    <div className="usage-kpi-grid">
      <div className="usage-kpi-card">
        <span>预估总费用</span>
        <strong>{formatMoney(summary.estimated_cost, pricing.currency)}</strong>
        <small>按 {pricing.currency} {pricing.input_per_1m}/{pricing.output_per_1m} 每百万算</small>
      </div>
      <div className="usage-kpi-card">
        <span>总消耗 Tokens</span>
        <strong>{formatTokens(summary.total_tokens)}</strong>
        <small>入 {formatTokens(summary.prompt_tokens)} · 出 {formatTokens(summary.completion_tokens)} · 缓存 {formatTokens(summary.cached_tokens)}</small>
      </div>
      <div className="usage-kpi-card">
        <span>调用次数与均耗</span>
        <strong>{summary.calls} 次</strong>
        <small>平均 {(summary.avg_elapsed_ms / 1000).toFixed(1)} 秒/次</small>
      </div>
      <div className="usage-kpi-card">
        <span>{isNovelScope ? '本书单章均价' : '当前口径'}</span>
        <strong>{isNovelScope && chapterCount > 0 ? formatMoney(perChapter, pricing.currency) : `${summary.calls} 条记录`}</strong>
        <small>{isNovelScope ? `已正式入库 ${chapterCount} 章` : '全工作区累计'}</small>
      </div>
    </div>
  )
}

export function UsageDashboardDrawer({
  novelId,
  chapterCount,
  open,
  onClose,
  onOpenConfig,
}: {
  novelId?: string
  chapterCount: number
  open: boolean
  onClose: () => void
  onOpenConfig?: () => void
}) {
  const [scope, setScope] = useState<'novel' | 'tenant'>(novelId ? 'novel' : 'tenant')
  const [days, setDays] = useState<number>(30)
  const [report, setReport] = useState<LlmUsageReport>()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const value = await tenantApi.llmUsage({
        novel_id: scope === 'novel' ? novelId : undefined,
        days,
      })
      setReport(value)
    } catch (err) {
      setError(workbenchErrorMessage(err))
    } finally {
      setLoading(false)
    }
  }, [days, novelId, scope])

  useEffect(() => {
    if (open) queueMicrotask(() => void load())
  }, [load, open])

  return (
    <Drawer
      title={<Space><BarChartOutlined /><span>Token 消耗与 API 费用账单</span></Space>}
      open={open}
      onClose={onClose}
      size="large"
      extra={(
        <Space size={6}>
          {onOpenConfig && <Button size="small" icon={<SettingOutlined />} onClick={() => { onClose(); onOpenConfig() }}>API 与单价设置</Button>}
          <Button size="small" icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>刷新</Button>
        </Space>
      )}
    >
      <div className="usage-toolbar">
        {novelId && (
          <Segmented size="small" value={scope} onChange={(v) => setScope(v as 'novel' | 'tenant')}
            options={[{ value: 'novel', label: '当前作品' }, { value: 'tenant', label: '整个工作区' }]} />
        )}
        <Segmented size="small" value={days} onChange={(v) => setDays(Number(v))}
          options={[{ value: 7, label: '近 7 天' }, { value: 30, label: '近 30 天' }, { value: 0, label: '全部' }]} />
      </div>

      {error && <Alert type="error" showIcon title={error} style={{ marginBottom: 12 }} />}
      {loading && !report ? <Skeleton active paragraph={{ rows: 8 }} /> : report ? (
        <div className="usage-body">
          <UsageKpiGrid report={report} chapterCount={chapterCount} isNovelScope={scope === 'novel'} />

          <h3 className="usage-section-title">按环节拆分</h3>
          {report.by_action.length ? (
            <Table
              size="small"
              rowKey="action"
              pagination={false}
              dataSource={report.by_action}
              columns={[
                { title: '环节', dataIndex: 'action', render: (v: string) => ACTION_LABELS[v] || v },
                { title: '次数', dataIndex: 'calls', width: 64 },
                { title: '输入', dataIndex: 'prompt_tokens', render: formatTokens },
                { title: '输出', dataIndex: 'completion_tokens', render: formatTokens },
                { title: '预估费用', dataIndex: 'estimated_cost', render: (v: number) => formatMoney(v, report.pricing.currency) },
              ]}
            />
          ) : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无该范围内调用记录，发起一次生成后将自动统计" />}

          {report.recent.length > 0 && (
            <>
              <h3 className="usage-section-title">最近调用明细（最多 25 条）</h3>
              <Table
                size="small"
                rowKey="id"
                pagination={false}
                dataSource={report.recent}
                columns={[
                  { title: '环节', dataIndex: 'action', render: (v: string) => ACTION_LABELS[v] || v },
                  { title: '模型', dataIndex: 'model', ellipsis: true },
                  { title: '来源', dataIndex: 'source', width: 76, render: (v: string) => <Tag color={v === 'byok' ? 'green' : 'default'}>{v === 'byok' ? '自有API' : '平台'}</Tag> },
                  { title: 'Tokens', dataIndex: 'total_tokens', render: (v: number, row) => `${formatTokens(v)}${row.estimated ? '*' : ''}` },
                  { title: '耗时', dataIndex: 'elapsed_ms', width: 72, render: (v: number) => `${(v / 1000).toFixed(1)}s` },
                  { title: '费用', dataIndex: 'estimated_cost', render: (v: number) => formatMoney(v, report.pricing.currency) },
                ]}
              />
            </>
          )}
        </div>
      ) : null}
    </Drawer>
  )
}
