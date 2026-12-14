export type TenantRole = 'owner' | 'admin' | 'member'

export interface AuthUser {
  id: string
  email: string
  is_platform_admin: boolean
  status: string
}

export interface TenantSummary {
  id: string
  name: string
  slug: string
  role: TenantRole
  status: string
  ai_enabled: boolean
  monthly_generation_limit: number
  monthly_generation_unlimited: boolean
  novel_planning_v1_enabled?: boolean
  novel_planning_v1_effective?: boolean
}

export interface AuthSession {
  access_token: string
  refresh_token: string
  token_type: 'bearer'
  expires_in: number
  user: AuthUser
  tenants: TenantSummary[]
}

export interface TenantMember {
  user_id: string
  email: string
  role: TenantRole
  status: string
  joined_at: string
}

export interface QuotaUsage {
  used: number
  limit: number
  remaining: number
  unlimited: boolean
  ai_enabled: boolean
  period_start: string
}

export interface AdminTenant {
  id: string
  name: string
  slug: string
  status: 'active' | 'suspended'
  ai_enabled: boolean
  monthly_generation_limit: number
  monthly_generation_unlimited: boolean
  novel_planning_v1_enabled?: boolean
  novel_planning_v1_effective?: boolean
  novel_planning_v1_globally_enabled?: boolean
  member_count: number
  usage: number
}

export type LlmProviderOption = 'deepseek' | 'openai' | 'anthropic' | 'openai_compatible'

export interface LlmPricingConfig {
  currency: 'CNY' | 'USD'
  input_per_1m: number
  output_per_1m: number
  cached_input_per_1m: number
}

export interface TenantLlmConfig {
  enabled: boolean
  provider: LlmProviderOption
  base_url: string
  has_api_key: boolean
  api_key_hint: string
  model_name: string
  writer_provider: '' | LlmProviderOption
  writer_base_url: string
  has_writer_api_key: boolean
  writer_api_key_hint: string
  writer_model_name: string
  writer_temperature: number
  pricing: LlmPricingConfig
}

export interface TenantLlmConfigUpdate {
  enabled: boolean
  provider: LlmProviderOption
  base_url?: string
  api_key?: string
  clear_api_key?: boolean
  model_name?: string
  writer_provider?: '' | LlmProviderOption
  writer_base_url?: string
  writer_api_key?: string
  clear_writer_api_key?: boolean
  writer_model_name?: string
  writer_temperature?: number
  pricing?: LlmPricingConfig
}

export interface LlmProbeResult {
  ok: boolean
  provider: string
  model: string
  latency_ms?: number
  reply_preview?: string
  error?: string
}

export interface LlmUsageReport {
  pricing: LlmPricingConfig
  summary: {
    calls: number
    prompt_tokens: number
    completion_tokens: number
    cached_tokens: number
    total_tokens: number
    elapsed_ms: number
    avg_elapsed_ms: number
    estimated_cost: number
  }
  by_action: Array<{
    action: string
    calls: number
    prompt_tokens: number
    completion_tokens: number
    cached_tokens: number
    total_tokens: number
    estimated_cost: number
  }>
  recent: Array<{
    id: string
    novel_id: string | null
    action: string
    provider: string
    model: string
    source: string
    prompt_tokens: number
    completion_tokens: number
    cached_tokens: number
    total_tokens: number
    estimated: boolean
    elapsed_ms: number
    status: string
    estimated_cost: number
    created_at: string
  }>
}

export interface AdminUser {
  id: string
  email: string
  status: 'active' | 'suspended'
  is_platform_admin: boolean
  tenant_count: number
  created_at: string
}
