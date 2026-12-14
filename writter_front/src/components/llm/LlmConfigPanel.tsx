import { ApiOutlined, CheckCircleOutlined, CloseCircleOutlined, SaveOutlined } from '@ant-design/icons'
import { Alert, App, Button, Divider, Input, InputNumber, Select, Skeleton, Space, Switch, Tag } from 'antd'
import { useCallback, useEffect, useState } from 'react'
import { tenantApi } from '@/api/auth'
import { workbenchErrorMessage } from '@/api/workbench'
import type { LlmPricingConfig, LlmProbeResult, LlmProviderOption, TenantLlmConfig } from '@/types/auth'

const PROVIDER_OPTIONS: Array<{ value: LlmProviderOption; label: string }> = [
  { value: 'deepseek', label: 'DeepSeek 官方' },
  { value: 'openai', label: 'OpenAI 官方' },
  { value: 'anthropic', label: 'Anthropic Claude' },
  { value: 'openai_compatible', label: 'OpenAI 兼容接口 / 中转站' },
]

const PRESETS: Record<LlmProviderOption, { model: string; baseUrl: string; pricing: LlmPricingConfig }> = {
  deepseek: { model: 'deepseek-chat', baseUrl: '', pricing: { currency: 'CNY', input_per_1m: 2, output_per_1m: 3, cached_input_per_1m: 0.5 } },
  openai: { model: 'gpt-4o', baseUrl: '', pricing: { currency: 'USD', input_per_1m: 2.5, output_per_1m: 10, cached_input_per_1m: 1.25 } },
  anthropic: { model: 'claude-sonnet-4-20250514', baseUrl: '', pricing: { currency: 'USD', input_per_1m: 3, output_per_1m: 15, cached_input_per_1m: 0.3 } },
  openai_compatible: { model: 'deepseek-chat', baseUrl: 'https://', pricing: { currency: 'CNY', input_per_1m: 2, output_per_1m: 3, cached_input_per_1m: 0.5 } },
}

function PricingEditor({ pricing, onChange }: { pricing: LlmPricingConfig; onChange: (next: LlmPricingConfig) => void }) {
  return (
    <div className="byok-grid">
      <label className="byok-field">
        <span>结算币种</span>
        <Select size="small" value={pricing.currency} onChange={(currency) => onChange({ ...pricing, currency })}
          options={[{ value: 'CNY', label: '人民币 (¥)' }, { value: 'USD', label: '美元 ($)' }]} />
      </label>
      <label className="byok-field">
        <span>输入单价 / 百万Tokens</span>
        <InputNumber size="small" min={0} max={10000} step={0.1} value={pricing.input_per_1m}
          onChange={(v) => onChange({ ...pricing, input_per_1m: Number(v || 0) })} style={{ width: '100%' }} />
      </label>
      <label className="byok-field">
        <span>输出单价 / 百万Tokens</span>
        <InputNumber size="small" min={0} max={10000} step={0.1} value={pricing.output_per_1m}
          onChange={(v) => onChange({ ...pricing, output_per_1m: Number(v || 0) })} style={{ width: '100%' }} />
      </label>
      <label className="byok-field">
        <span>缓存命中 / 百万Tokens</span>
        <InputNumber size="small" min={0} max={10000} step={0.1} value={pricing.cached_input_per_1m}
          onChange={(v) => onChange({ ...pricing, cached_input_per_1m: Number(v || 0) })} style={{ width: '100%' }} />
      </label>
    </div>
  )
}

function ProbeAlert({ probe }: { probe?: LlmProbeResult }) {
  if (!probe) return null
  return probe.ok ? (
    <Alert type="success" showIcon icon={<CheckCircleOutlined />}
      title={`连通成功 · ${probe.model} · 延迟 ${probe.latency_ms}ms · 回复：${probe.reply_preview || 'OK'}`} />
  ) : (
    <Alert type="error" showIcon icon={<CloseCircleOutlined />} title={`连通失败：${probe.error || '请检查地址、Key 与模型名'}`} />
  )
}

function WriterModelSection({
  config,
  writerApiKey,
  testingRole,
  onConfigChange,
  onWriterKeyChange,
  onProbeWriter,
}: {
  config: TenantLlmConfig
  writerApiKey: string
  testingRole?: 'default' | 'writer'
  onConfigChange: (patch: Partial<TenantLlmConfig>) => void
  onWriterKeyChange: (val: string) => void
  onProbeWriter: () => void
}) {
  return (
    <div className="byok-section">
      <Divider orientation="horizontal" plain>读写双模型分离（可选 · 留空则复用主模型）</Divider>
      <div className="byok-grid">
        <label className="byok-field">
          <span>正文写手模型名</span>
          <Input size="small" aria-label="正文写手模型名" value={config.writer_model_name}
            placeholder="例如：claude-sonnet-4-20250514 或留空"
            onChange={(e) => onConfigChange({ writer_model_name: e.target.value })} />
        </label>
        <label className="byok-field">
          <span>写手温度 (0.1~1.5)</span>
          <InputNumber size="small" min={0.1} max={1.5} step={0.05} value={config.writer_temperature}
            onChange={(v) => onConfigChange({ writer_temperature: Number(v || 0.85) })} style={{ width: '100%' }} />
        </label>
        <label className="byok-field">
          <span>独立写手服务商</span>
          <Select size="small" value={config.writer_provider}
            onChange={(v) => onConfigChange({ writer_provider: v })}
            options={[{ value: '', label: '同主模型服务商' }, ...PROVIDER_OPTIONS]} />
        </label>
        <label className="byok-field">
          <span>独立写手 Base URL</span>
          <Input size="small" value={config.writer_base_url} placeholder="留空则同主模型地址"
            onChange={(e) => onConfigChange({ writer_base_url: e.target.value })} />
        </label>
        <label className="byok-field full">
          <span>独立写手 API Key {config.writer_api_key_hint && <Tag>{config.writer_api_key_hint}</Tag>}</span>
          <Input.Password size="small" value={writerApiKey} placeholder="留空则复用已保存的写手 Key 或主 Key"
            onChange={(e) => onWriterKeyChange(e.target.value)} />
        </label>
      </div>
      {config.writer_model_name.trim() && (
        <Button size="small" style={{ marginTop: 8 }} icon={<ApiOutlined />} loading={testingRole === 'writer'}
          onClick={onProbeWriter}>测试写手模型连通性</Button>
      )}
    </div>
  )
}

export function LlmConfigPanel({ onSaved }: { onSaved?: () => void }) {
  const { message } = App.useApp()
  const [config, setConfig] = useState<TenantLlmConfig>()
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [testingRole, setTestingRole] = useState<'default' | 'writer'>()
  const [apiKey, setApiKey] = useState('')
  const [writerApiKey, setWriterApiKey] = useState('')
  const [probe, setProbe] = useState<LlmProbeResult>()

  const load = useCallback(async () => {
    setLoading(true)
    try { setConfig(await tenantApi.getLlmConfig()) }
    catch (err) { message.error(workbenchErrorMessage(err)) }
    finally { setLoading(false) }
  }, [message])

  useEffect(() => { queueMicrotask(() => void load()) }, [load])

  if (loading || !config) return <Skeleton active paragraph={{ rows: 8 }} />

  const patch = (updates: Partial<TenantLlmConfig>) => setConfig((prev) => prev ? { ...prev, ...updates } : prev)
  const applyProvider = (provider: LlmProviderOption) => {
    const preset = PRESETS[provider]
    patch({ provider, model_name: preset.model, base_url: preset.baseUrl, pricing: preset.pricing })
  }

  const runProbe = async (role: 'default' | 'writer') => {
    setTestingRole(role)
    setProbe(undefined)
    try {
      const result = await tenantApi.testLlmConfig({
        role,
        provider: (role === 'writer' && config.writer_provider) ? config.writer_provider : config.provider,
        base_url: role === 'writer' ? (config.writer_base_url || config.base_url) : config.base_url,
        api_key: (role === 'writer' ? writerApiKey : apiKey).trim() || undefined,
        model_name: role === 'writer' ? (config.writer_model_name || config.model_name) : config.model_name,
      })
      setProbe(result)
    } catch (err) {
      setProbe({ ok: false, provider: config.provider, model: config.model_name, error: workbenchErrorMessage(err) })
    } finally {
      setTestingRole(undefined)
    }
  }

  const save = async () => {
    setSaving(true)
    try {
      const updated = await tenantApi.saveLlmConfig({
        enabled: config.enabled, provider: config.provider, base_url: config.base_url,
        api_key: apiKey.trim() || undefined, model_name: config.model_name,
        writer_provider: config.writer_provider, writer_base_url: config.writer_base_url,
        writer_api_key: writerApiKey.trim() || undefined, writer_model_name: config.writer_model_name,
        writer_temperature: config.writer_temperature, pricing: config.pricing,
      })
      setConfig(updated); setApiKey(''); setWriterApiKey('')
      message.success(updated.enabled ? '自定义 API 配置已加密保存并生效' : '已切回平台默认模型配置')
      onSaved?.()
    } catch (err) { message.error(workbenchErrorMessage(err)) }
    finally { setSaving(false) }
  }

  return (
    <div className="byok-panel">
      <div className="byok-enable-row">
        <div>
          <strong>启用自定义 API（BYOK）</strong>
          <small>开启后本工作区所有创作将直接走你配置的 API，Key 经加密存储且永不回传明文</small>
        </div>
        <Switch aria-label="启用自定义API" checked={config.enabled} onChange={(enabled) => patch({ enabled })} />
      </div>

      <div className="byok-grid">
        <label className="byok-field">
          <span>服务商预设</span>
          <Select size="small" aria-label="API服务商" value={config.provider} onChange={applyProvider} options={PROVIDER_OPTIONS} />
        </label>
        <label className="byok-field">
          <span>主模型名（策划/记忆/审阅）</span>
          <Input size="small" aria-label="主模型名" value={config.model_name}
            onChange={(e) => patch({ model_name: e.target.value })} placeholder="如 deepseek-chat" />
        </label>
        <label className="byok-field full">
          <span>Base URL（https://，官方默认可留空）</span>
          <Input size="small" aria-label="Base URL" value={config.base_url}
            onChange={(e) => patch({ base_url: e.target.value })} placeholder="例如 https://api.deepseek.com/v1" />
        </label>
        <label className="byok-field full">
          <span>API Key {config.has_api_key && <Tag color="green">已加密保存 {config.api_key_hint}</Tag>}</span>
          <Input.Password size="small" aria-label="API Key" value={apiKey}
            onChange={(e) => setApiKey(e.target.value)} placeholder={config.has_api_key ? '留空保持已保存的 Key 不变' : '粘贴 sk-... 密钥'} />
        </label>
      </div>

      <WriterModelSection config={config} writerApiKey={writerApiKey} testingRole={testingRole}
        onConfigChange={patch} onWriterKeyChange={setWriterApiKey} onProbeWriter={() => void runProbe('writer')} />

      <Divider orientation="horizontal" plain>单价设置（用于实时折算 Token 费用）</Divider>
      <PricingEditor pricing={config.pricing} onChange={(pricing) => patch({ pricing })} />

      <ProbeAlert probe={probe} />

      <Space style={{ justifyContent: 'flex-end', width: '100%' }}>
        <Button icon={<ApiOutlined />} loading={testingRole === 'default'} onClick={() => void runProbe('default')}>
          测试主模型连通性
        </Button>
        <Button type="primary" icon={<SaveOutlined />} loading={saving} onClick={() => void save()}>
          保存配置
        </Button>
      </Space>
    </div>
  )
}
