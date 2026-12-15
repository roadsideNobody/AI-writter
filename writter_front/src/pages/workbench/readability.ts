import type { ReadabilityMetrics } from '@/types/workbench'

const AI_CLICHES = [
  '眼中闪过一丝',
  '嘴角勾起一抹弧度',
  '空气仿佛凝固',
  '深吸一口气',
  '心中暗道',
  '不由得',
  '真正的考验才刚刚开始',
  '命运的齿轮开始转动',
  '眸色一沉',
  '指尖微微泛白',
  '呼吸一滞',
  '一丝不易察觉',
  '仿佛时间在这一刻静止',
  '瞳孔微缩',
  '嘴角微微上扬',
  '眉头微蹙',
  '神色一凝',
  '心头一跳',
  '心中一凛',
  '由此可见',
  '总而言之',
  '某种程度上',
  '归根结底',
  '眼底闪过一抹',
  '眸中闪过一丝',
  '心中掀起惊涛骇浪',
  '时间仿佛凝固',
  '空气中弥漫着一股',
  '不容置疑的语气',
  '一股莫名的情绪',
  '心中升起一股',
  '说时迟那时快',
  '这一切才刚刚开始',
  '殊不知此刻',
  '毫无疑问的是',
]

const DIALOGUE_REGEX = /“[^”\n]+”|「[^」\n]+」|"[^"\n]+"/g

const TAG = '(?:说道|淡淡道|冷冷道|沉声道|轻声道|开口道|问道)'
const BEFORE = new RegExp(`${TAG}[：:，,]?\\s*$`)
const AFTER = new RegExp(`^\\s*[\\u4e00-\\u9fff]{0,6}${TAG}(?=[。！？.!?]|$)`)

function rhythmWarnings(content: string, words: number, dialogues: RegExpExecArray[]) {
  const warnings: string[] = []
  const adverbs = content.match(/缓缓|淡淡|微微|轻轻|静静|默默|暗暗/g)?.length ?? 0
  if (words >= 500 && adverbs * 1000 > 5 * words) {
    warnings.push('万能副词过密，删去多余修饰，用具体动作表现轻重快慢。')
  }
  const tagged = dialogues.filter((m) => {
    const end = m.index + m[0].length
    return BEFORE.test(content.slice(Math.max(0, m.index - 12), m.index)) || AFTER.test(content.slice(end, end + 14))
  })
  if (dialogues.length >= 6 && tagged.length * 100 > 45 * dialogues.length) {
    warnings.push('对话标签过密，建议用前置动作引出对白。')
  }
  let streak = 0, longest = 0, largest = 0
  for (const line of content.split(/\r\n?|\n/)) {
    const paragraph = line.replace(/\s+/g, '')
    if (!paragraph) continue
    const size = paragraph.search(DIALOGUE_REGEX) >= 0 ? 0 : Array.from(paragraph).length
    largest = Math.max(largest, size)
    streak = size > 0 && size < 18 ? streak + 1 : 0
    longest = Math.max(longest, streak)
  }
  if (largest > 220) warnings.push('存在超过 220 字的纯叙述砖头段，建议按动作或视角变化拆段。')
  if (longest >= 6) warnings.push('连续短段形成电报换行体，建议合并相连的叙述，保留有意停顿。')
  return warnings
}

const COLD_TERMS = /协议|复印件|收据|笔录|审讯|核验|证据|条款|过户|监控|防盗链|司法|起诉/g

export function analyzeLocalReadability(content: string, novelType = ''): ReadabilityMetrics {
  const wordCount = Array.from(content.replace(/\s+/g, '')).length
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
  const hits = AI_CLICHES.map((phrase) => ({
    phrase,
    count: content.split(phrase).length - 1,
  })).filter((item) => item.count > 0)
  const total = hits.reduce((sum, item) => sum + item.count, 0)
  const clicheHits = total >= 3 && total * 1000 > 2 * wordCount ? hits : []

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

  if (novelType === 'romance') {
    if (wordCount >= 500 && (content.match(COLD_TERMS)?.length ?? 0) * 1000 > 6 * wordCount) {
      warnings.push('事务/调查词汇偏密，建议把篇幅重心收回到人物情绪与关系互动上。')
    }
    if (wordCount >= 1000 && dialogueRatio < 20) {
      warnings.push('言情章节对话占比偏低，建议增加直接对手戏与潜台词拉扯。')
    }
  }

  return {
    word_count: wordCount,
    dialogue_count: matches.length,
    dialogue_ratio: dialogueRatio,
    first_dialogue_offset: firstOffset,
    longest_dialogue_gap: longestGap,
    cliche_hits: clicheHits,
    cliche_total: clicheHits.length ? total : 0,
    warnings: [...warnings, ...rhythmWarnings(content, wordCount, matches)],
  }
}
