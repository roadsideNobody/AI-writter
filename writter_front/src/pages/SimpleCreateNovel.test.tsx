import { App } from 'antd'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import SimpleCreateNovel from './SimpleCreateNovel'

const { api } = vi.hoisted(() => ({ api: {
  genreTaxonomy: vi.fn(), planningOptions: vi.fn(), create: vi.fn(),
} }))
vi.mock('@/api/novel', () => ({ novelApi: api }))
vi.mock('@/components/AppShell', () => ({ AppShell: ({ children }: { children: ReactNode }) => children }))

afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('simple novel creation', () => {
  it('creates a short-plan novel and enters its conversation workbench', async () => {
    api.genreTaxonomy.mockResolvedValue([{ value: 'suspense', label: '悬疑', description: '谜团驱动', subgenres: [], reader_experiences: [], pace_options: [], prompt_axes: {} }])
    api.planningOptions.mockResolvedValue({
      constraints: { min_chapters: 1, max_chapters: 200, min_chapter_words: 3000, max_chapter_words: 7000, default_tolerance_ratio: 0.1, default_lock_window: 5 },
      presets: [
        { preset: 'short', label: '短篇', target_chapters: 12, target_total_words: 50400, target_volumes: 1 },
        { preset: 'medium', label: '中篇', target_chapters: 40, target_total_words: 168000, target_volumes: 2 },
      ],
    })
    api.create.mockResolvedValue({ novel_id: 'novel-7', thread_id: 'thread-7', status: 'draft' })
    const router = createMemoryRouter([
      { path: '/novels/new', element: <SimpleCreateNovel /> },
      { path: '/novels/:novelId', element: <div>conversation target</div> },
    ], { initialEntries: ['/novels/new'] })
    render(<App><RouterProvider router={router} /></App>)

    await screen.findByRole('combobox', { name: '小说类型' })
    expect(screen.queryByRole('link', { name: /高级创建/ })).not.toBeInTheDocument()
    fireEvent.click(screen.getByText('中篇 (40章)'))
    await userEvent.type(screen.getByRole('textbox', { name: '作品名' }), '雾站来信')
    await userEvent.type(screen.getByRole('textbox', { name: '故事起点' }), '一封晚到十年的信让两位旧友在雨夜重逢。')
    fireEvent.click(screen.getByRole('button', { name: '创建并开始讨论' }))

    await waitFor(() => expect(api.create).toHaveBeenCalledWith(expect.objectContaining({
      novel_type: 'suspense', title: '雾站来信', summary: '一封晚到十年的信让两位旧友在雨夜重逢。',
      planning: { preset: 'medium', target_chapters: 40, target_total_words: 168000 },
    })))
    expect(await screen.findByText('conversation target')).toBeInTheDocument()
  })
})


it('resets the dependent genre fields and submits the selected pace and subgenre', async () => {
  const pace_options = [{ value: 'balanced', label: '起伏均衡' }, { value: 'slow_burn', label: '慢热蓄压' }]
  api.genreTaxonomy.mockResolvedValue([
    { value: 'suspense', label: '悬疑', subgenres: [{ value: 'fair_play', label: '本格推理' }], pace_options },
    { value: 'romance', label: '言情', subgenres: [
      { value: 'sweet_romance', label: '甜宠日常' }, { value: 'modern_twist_romance', label: '现言脑洞' },
    ], pace_options },
  ])
  api.planningOptions.mockResolvedValue({ presets: [{ preset: 'short', label: '短篇', target_chapters: 12, target_total_words: 36000 }] })
  api.create.mockResolvedValue({ novel_id: 'novel-8' })
  const router = createMemoryRouter([
    { path: '/', element: <SimpleCreateNovel /> }, { path: '/novels/:novelId', element: <div>created</div> },
  ])
  render(<App><RouterProvider router={router} /></App>)
  expect(await screen.findByText('本格推理')).toBeInTheDocument()
  async function choose(name: string, option: string) {
    fireEvent.mouseDown(screen.getByRole('combobox', { name }))
    fireEvent.click(await screen.findByText(option, { selector: '.ant-select-item-option-content' }))
  }
  await choose('小说类型', '言情')
  expect(await screen.findByText('甜宠日常')).toBeInTheDocument()
  expect(screen.getByText('起伏均衡')).toBeInTheDocument()
  await choose('细分流派（可选）', '现言脑洞')
  await choose('叙事节奏（可选）', '慢热蓄压')
  fireEvent.change(screen.getByLabelText('作品名'), { target: { value: '回声' } })
  fireEvent.change(screen.getByLabelText('故事起点'), { target: { value: '她再一次听见了过去。' } })
  fireEvent.click(screen.getByRole('button', { name: '创建并开始讨论' }))
  await waitFor(() => expect(api.create).toHaveBeenCalled())
  expect(api.create.mock.calls[0][0].total_outline.creative_brief.genre_context).toEqual({
    main_type: 'romance', subgenre: 'modern_twist_romance', narrative_pace: 'slow_burn',
  })
})
