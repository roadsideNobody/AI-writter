import { ArrowLeftOutlined, ArrowRightOutlined } from '@ant-design/icons'
import { Alert, App, Button, Form, Input, Segmented, Select, Skeleton } from 'antd'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import { novelApi } from '@/api/novel'
import { AppShell } from '@/components/AppShell'
import type { GenreProfile, PlanningPresetOption } from '@/types/novel'
import './workbench/workbench.css'

interface SimpleCreationValues {
  title: string
  novel_type: string
  subgenre?: string
  narrative_pace?: string
  summary: string
}

function defaultsFor(profile?: GenreProfile) {
  return { subgenre: profile?.subgenres[0]?.value, narrative_pace: 'balanced' }
}

export default function SimpleCreateNovel() {
  const navigate = useNavigate()
  const { message } = App.useApp()
  const [form] = Form.useForm<SimpleCreationValues>()
  const novelType = Form.useWatch('novel_type', form)
  const [genres, setGenres] = useState<GenreProfile[]>([])
  const [presets, setPresets] = useState<PlanningPresetOption[]>([])
  const [selectedPreset, setSelectedPreset] = useState<string>('short')
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    void Promise.all([novelApi.genreTaxonomy(), novelApi.planningOptions()]).then(([profiles, options]) => {
      if (controller.signal.aborted) return
      const plan = options.presets.find((item) => item.preset === 'short') || options.presets[0]
      setGenres(profiles)
      setPresets(options.presets)
      if (plan) setSelectedPreset(plan.preset)
      if (profiles[0]) form.setFieldsValue({ novel_type: profiles[0].value, ...defaultsFor(profiles[0]) })
    }).catch(() => { if (!controller.signal.aborted) setLoadError(true) })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [form])

  const profile = genres.find((item) => item.value === novelType)
  const activePlan = presets.find((item) => item.preset === selectedPreset) || presets[0]

  const submit = async (values: SimpleCreationValues) => {
    if (!activePlan) return
    setSubmitting(true)
    try {
      const result = await novelApi.create({
        novel_type: values.novel_type,
        title: values.title.trim(),
        summary: values.summary.trim(),
        planning: {
          preset: activePlan.preset,
          target_chapters: activePlan.target_chapters,
          target_total_words: activePlan.target_total_words,
        },
        total_outline: {
          total_chapters: activePlan.target_chapters,
          creative_brief: {
            core_premise: values.summary.trim(),
            genre_context: {
              main_type: values.novel_type, subgenre: values.subgenre, narrative_pace: values.narrative_pace,
            },
          },
        },
      })
      navigate(`/novels/${result.novel_id}`, { replace: true })
    } catch {
      message.error('作品创建失败，请稍后重试')
    } finally {
      setSubmitting(false)
    }
  }

  return <AppShell>
    <main className="simple-create-page">
      <Button type="text" icon={<ArrowLeftOutlined />} onClick={() => navigate('/')}>返回书架</Button>
      <div className="simple-create-layout">
        <section className="simple-create-form" aria-labelledby="simple-create-title">
          <div className="simple-create-heading">
            <span>NEW STORY</span>
            <h1 id="simple-create-title">从一个故事起点开始</h1>
            <p>先定书名、题材与篇幅，进入工作台后即可用三步节拍直接开写并自动追踪故事账本。</p>
          </div>
          {loadError && <Alert type="error" showIcon title="创建选项读取失败，请确认服务可用后重试" />}
          {loading ? <Skeleton active paragraph={{ rows: 5 }} /> : <Form form={form} layout="vertical" requiredMark={false}
            onValuesChange={(changed) => {
              if (changed.novel_type) form.setFieldsValue(defaultsFor(genres.find((g) => g.value === changed.novel_type)))
            }}
            onFinish={(values) => void submit(values)}>
            <Form.Item name="title" label="作品名" rules={[{ required: true, message: '请填写作品名' }]}>
              <Input size="large" maxLength={80} autoFocus placeholder="暂定名也可以" />
            </Form.Item>
            <Form.Item name="novel_type" label="小说类型" rules={[{ required: true, message: '请选择小说类型' }]}>
              <Select size="large" options={genres.map((item) => ({ value: item.value, label: item.label }))} />
            </Form.Item>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
              <Form.Item name="subgenre" label="细分流派（可选）">
                <Select options={profile?.subgenres} placeholder="自动" />
              </Form.Item>
              <Form.Item name="narrative_pace" label="叙事节奏（可选）">
                <Select options={profile?.pace_options} />
              </Form.Item>
            </div>
            {presets.length > 1 && (
              <Form.Item label="预期篇幅">
                <Segmented
                  aria-label="预期篇幅"
                  block
                  value={activePlan?.preset}
                  onChange={(value) => setSelectedPreset(String(value))}
                  options={presets.map((item) => ({
                    value: item.preset,
                    label: `${item.label} (${item.target_chapters}章)`,
                  }))}
                />
              </Form.Item>
            )}
            <Form.Item name="summary" label="故事起点" rules={[{ required: true, message: '写下一句话故事起点' }]}>
              <Input.TextArea rows={6} maxLength={800} showCount placeholder="谁，在什么处境里，遇到了什么无法回避的变化？" />
            </Form.Item>
            <div className="simple-create-actions" style={{ justifyContent: 'flex-end' }}>
              <Button type="primary" size="large" htmlType="submit" loading={submitting}
                aria-label="创建并开始讨论" disabled={!activePlan} icon={<ArrowRightOutlined />} iconPlacement="end">创建并进入工作台</Button>
            </div>
          </Form>}
        </section>
        <aside className="simple-create-note" aria-label="创建方案">
          <strong>创作流程</strong>
          <ol><li>定好题材与目标篇幅</li><li>三步节拍写正文、一键入库</li><li>自动沉淀账本、弧光与收官</li></ol>
          {activePlan && <small>当前选择 {activePlan.label}（预计 {activePlan.target_chapters} 章），连载途中随时可一键扩章或切入收官。</small>}
        </aside>
      </div>
    </main>
  </AppShell>
}
