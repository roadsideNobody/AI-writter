import type { ReadabilityMetrics } from '@/types/workbench'

const AI_CLICHES = [
  '眼中闪过一丝',
  '嘴角勾起',
  '空气仿佛凝固',
  '深吸一口气',
  '心中暗道',
  '不由得',
  '真正的考验才刚刚开始',
  '命运的齿轮',
  '眸色一沉',
  '指尖微微泛白',
  '呼吸一滞',
  '一丝不易察觉',
  '仿佛时间在这一刻静止',
]

const DIALOGUE_REGEX = /“[^”\n]+”|「[^」\n]+」|"[^"\n]+"/g

export function analyzeLocalReadability(content: string): ReadabilityMetrics {
  const wordCount = content.replace(/\s+/g, '').length
  const matches = Array.from(content.matchAll(DIALOGUE_REGEX))
  let dialogueChars = 0
  let firstOffset = -1
  let longestGap = wordCount

  if (matches.length > 0) {
    firstOffset = matches[0].index ?? 0
    const gaps = [firstOffset]
    for (let i = 0; i < matches.length; i += 1) {
      const text = matches[i][0]
      const start = matches[i].index ?? 0
      dialogueChars += text.length
      if (i > 0) {
        const prevEnd = (matches[i - 1].index ?? 0) + matches[i - 1][0].length
        gaps.push(start - prevEnd)
      }
    }
    const last = matches[matches.length - 1]
    gaps.push(content.length - ((last.index ?? 0) + last[0].length))
    longestGap = Math.max(...gaps)
  }

  const dialogueRatio = wordCount > 0 ? Math.min(100, Math.round((dialogueChars * 1000) / wordCount) / 10) : 0
  const clicheHits = AI_CLICHES.map((phrase) => ({
    phrase,
    count: content.split(phrase).length - 1,
  })).filter((item) => item.count > 0)
  const clicheTotal = clicheHits.reduce((sum, item) => sum + item.count, 0)

  const warnings: string[] = []
  if (wordCount >= 500 && matches.length === 0) {
    warnings.push('全篇暂无人物对话，建议引入直接对手戏避免单人默剧。')
  } else if (firstOffset > 1200) {
    warnings.push(`首次对话出现在第 ${firstOffset} 字后，开场偏慢。`)
  }
  if (longestGap >= 1200) {
    warnings.push(`存在约 ${longestGap} 字连续无对话段落，建议穿插交锋或压缩。`)
  }
  if (clicheHits.length > 0) {
    const top = clicheHits.slice(0, 4).map((item) => `${item.phrase}(${item.count}次)`).join('、')
    warnings.push(`命中高频 AI 套话：${top}。`)
  }

  return {
    word_count: wordCount,
    dialogue_count: matches.length,
    dialogue_ratio: dialogueRatio,
    first_dialogue_offset: firstOffset,
    longest_dialogue_gap: longestGap,
    cliche_hits: clicheHits,
    cliche_total: clicheTotal,
    warnings,
  }
}
