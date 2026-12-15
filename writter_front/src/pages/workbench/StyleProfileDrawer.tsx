import { DeleteOutlined, PlusOutlined } from '@ant-design/icons'
import { Alert, App, Button, Drawer, Form, Input, Select, Skeleton, Space } from 'antd'
import { useEffect, useState } from 'react'
import { novelApi } from '@/api/novel'
import { workbenchApi } from '@/api/workbench'
import type { GenreProfile } from '@/types/novel'
import type { StyleProfile } from '@/types/workbench'

const shortcuts = ['多用短句对白少说教', '感情戏保留嘴硬心软反差', '避免审讯式盘问', '每章控制在3000字内']

function StyleRules({ rules, change }: { rules: string[]; change: (rules: string[]) => void }) {
  return <Form.Item label={`写作偏好 / 忌口（${rules.length}/10）`}>
    <Space wrap size={4}>
      {shortcuts.map((text) => <Button key={text} size="small" disabled={rules.length >= 10 || rules.includes(text)}
        onClick={() => change([...rules, text])}>{text}</Button>)}
    </Space>
    {rules.map((rule, index) => <div key={index} style={{ display: 'flex', gap: 6, marginTop: 8 }}>
      <Input aria-label={`忌口 ${index + 1}`} maxLength={100} value={rule} placeholder="写一句具体偏好"
        onChange={(event) => change(rules.map((item, i) => i === index ? event.target.value : item))} />
      <Button icon={<DeleteOutlined />} aria-label={`删除忌口 ${index + 1}`} type="text"
        onClick={() => change(rules.filter((_, i) => i !== index))} />
    </div>)}
    <Button style={{ marginTop: 8 }} block type="dashed" icon={<PlusOutlined />} disabled={rules.length >= 10}
      onClick={() => change([...rules, ''])}>添加忌口</Button>
  </Form.Item>
}

function StyleEditor({ profile, genre, change }: {
  profile: StyleProfile; genre?: GenreProfile; change: (profile: StyleProfile) => void
}) {
  return <Form layout="vertical" component="div">
    {genre && <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
      <Form.Item label="细分流派">
        <Select aria-label="细分流派" options={genre.subgenres} placeholder="沿用题材默认值"
          value={profile.subgenre || undefined} onChange={(subgenre) => change({ ...profile, subgenre })} />
      </Form.Item>
      <Form.Item label="叙事节奏">
        <Select aria-label="叙事节奏" options={genre.pace_options} value={profile.narrative_pace}
          onChange={(narrative_pace) => change({ ...profile, narrative_pace })} />
      </Form.Item>
    </div>}
    <StyleRules rules={profile.style_rules} change={(style_rules) => change({ ...profile, style_rules })} />
    <Form.Item label="语感样章" extra="建议取 500–1200 字，只参考节奏、叙事距离、对白和用词。">
      <Input.TextArea aria-label="语感样章" rows={9} showCount maxLength={1200} value={profile.style_sample}
        placeholder="粘贴一段能代表本作语感的正文" onChange={(e) => change({ ...profile, style_sample: e.target.value })} />
    </Form.Item>
    <Button size="small" disabled={!profile.style_sample} onClick={() => change({ ...profile, style_sample: '' })}>清空样章</Button>
  </Form>
}

export function StyleProfileDrawer({ novelId, novelType, onClose }: {
  novelId: string; novelType: string; onClose: () => void
}) {
  const { message } = App.useApp()
  const [profile, setProfile] = useState<StyleProfile>()
  const [genre, setGenre] = useState<GenreProfile>()
  const [failed, setFailed] = useState(false)
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    void Promise.all([workbenchApi.getStyleProfile(novelId, signal), novelApi.genreTaxonomy()])
      .then(([value, profiles]) => {
        if (signal.aborted) return
        setGenre(profiles.find((item) => item.value === novelType))
        setProfile(value)
      }).catch(() => { if (!signal.aborted) setFailed(true) })
    return () => controller.abort()
  }, [novelId, novelType])

  const save = async () => {
    if (!profile || saving) return
    setSaving(true)
    try {
      await workbenchApi.updateStyleProfile(novelId, profile)
      message.success('本作文风与样章已保存')
      onClose()
    } catch {
      message.error('保存失败，请稍后重试')
    } finally {
      setSaving(false)
    }
  }
  return <Drawer open title="文风与样章" onClose={onClose} size="large"
    extra={<Button type="primary" onClick={save} loading={saving} disabled={!profile}>保存文风</Button>}>
    {failed ? <Alert type="error" title="文风加载失败，请重新打开" /> : profile
      ? <StyleEditor profile={profile} genre={genre} change={setProfile} /> : <Skeleton active />}
  </Drawer>
}
