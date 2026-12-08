import { complete, type Message } from './api'
import type { ApiConfig } from './types'
import { turnIntents, type TurnIntent } from './agentSession'

export const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
export const line = (value: unknown, max = 300) => typeof value === 'string' ? value.trim().slice(0, max) : ''
export const array = (value: unknown, max = 20) => Array.isArray(value) ? value.slice(0, max) : []
export const lines = (value: unknown, count = 12) => array(value, count).map(value => line(value)).filter(Boolean)

const fields = {
  intents: { type: 'array', items: { type: 'string', enum: turnIntents } },
  summary: { type: 'string' }, naturalReply: { type: 'string' },
  activeGoals: { type: 'array', items: { type: 'string' } },
  assumptions: { type: 'array', items: { type: 'string' } },
  knownFacts: { type: 'array', items: { type: 'object' } },
  questions: { type: 'array', items: { type: 'object' } },
  emotionalCue: { type: 'string' }, proposal: { type: 'object' }
}
function tool(name: string, description: string, properties: Record<string, unknown> = {}, required: string[] = []) {
  return { type: 'function', function: { name, description,
    parameters: { type: 'object', properties, required, additionalProperties: false } } }
}
const tools = [
  tool('read_schedule', '查询真实的本地计划、模拟日历与日期范围'),
  tool('read_calendar', '读取所问日期或一周内的模拟日历条目'),
  tool('read_tasks', '按关键词查找任务与目标，返回真实 ID', { query: { type: 'string' } }),
  tool('read_memory', '读取相关偏好和用户实际耗时', { query: { type: 'string' } }),
  tool('submit_turn', '提交本轮的结构化意图、任务操作或必要问题', fields, ['intents'])
]

export async function runModelTurn(config: ApiConfig, messages: Message[], read: (name: string, args: Record<string, unknown>) => unknown,
  updateStatus: (status: '已发出' | '模型已响应' | '请求失败') => void, needsActions = false, signal?: AbortSignal, stage?: (status: 'thinking' | 'reading') => void) {
  let analysis: Record<string, unknown> | undefined
  let reply = ''
  let detail = ''
  let attemptedAnalysis = false
  const watchdog = AbortSignal.timeout(75_000)
  const deadline = signal ? AbortSignal.any([watchdog, signal]) : watchdog
  async function request(requestMessages: Message[], options: Parameters<typeof complete>[2]) {
    stage?.('thinking')
    updateStatus('已发出')
    try {
      const result = await complete(config, requestMessages, { ...options, signal: deadline })
      updateStatus('模型已响应')
      detail = result.diagnostic
      if (result.finishReason === 'content_filter') throw new Error('DeepSeek 过滤了这次回复。')
      if (result.finishReason === 'aborted' || result.finishReason === 'insufficient_system_resource') throw new Error('DeepSeek 中断了回复，请稍后重试。')
      return result
    } catch (error) {
      updateStatus('请求失败')
      throw error
    }
  }
  for (let round = 0; round < 4; round++) {
    const result = await request(messages, { tools, toolChoice: analysis || round === 3 ? 'none' : 'auto', maxTokens: 4600 })
    if (result.badShape || result.finishReason === 'length') break
    const calls = result.message.tool_calls
    if (calls?.length) {
      stage?.('reading')
      if (calls.length > 8 || round === 3) throw new Error('工具调用未在本轮完成，请重试。')
      messages.push(result.message)
      for (const call of calls) {
        let output: unknown
        if (call.function.name === 'submit_turn') attemptedAnalysis = true
        try {
          const args = object(JSON.parse(call.function.arguments || '{}'))
          if (call.function.name === 'submit_turn') {
            if (analysis) throw new Error('本轮已有结构化动作。')
            if (!parseIntents(args.intents).length) throw new Error('意图列表无效。')
            analysis = args
            output = { accepted: true, instruction: '界面将根据本地执行结果生成回执。你的文字只说明理解和必要问题，不要承诺等待结果。' }
          } else output = read(call.function.name, args)
        } catch { output = { error: '工具参数无效，请更正后继续。' } }
        messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(output) })
      }
      continue
    }
    reply = line(result.message.content, 1800)
    if (reply) break
    break
  }
  if (!reply) {
    const clean = messages.filter(message => message.role === 'system' || message.role === 'user' || message.role === 'assistant' && !message.tool_calls?.length)
    const retry = await request([...clean, { role: 'system', content: '此前输出无效或为空。直接回答用户，只用普通文字，不调用工具，也不声称发生了任何保存。' }], { maxTokens: 900 })
    if (retry.badShape || retry.finishReason === 'length' || retry.message.tool_calls?.length) throw new Error('DeepSeek 的重试回复不完整。' + detail)
    reply = line(retry.message.content, 1800)
  }
  if (!reply) throw new Error('DeepSeek 两次没有返回可用文字。' + detail)
  if (!analysis && (needsActions || attemptedAnalysis)) {
    const clean = messages.filter(message => message.role === 'system' || message.role === 'user' || message.role === 'assistant' && !message.tool_calls?.length)
    const result = await request([...clean, { role: 'assistant', content: reply },
      { role: 'user', content: '把已理解的动作提交为结构化指令。若确实只是聊天，明确标记 chat 或 vent。' }],
    { tools: [tools[3]], toolChoice: 'required', maxTokens: 3600 })
    const call = result.message.tool_calls?.find(value => value.function.name === 'submit_turn')
    if (!result.badShape && result.finishReason !== 'length' && call) {
      try {
        const value = object(JSON.parse(call.function.arguments))
        if (parseIntents(value.intents).length) analysis = value
      } catch { /* malformed output is reported below */ }
    }
    if (!analysis) throw new Error('DeepSeek 没有返回可校验的动作。原输入已保留。' + detail)
  }
  return { analysis, reply }
}

export function parseIntents(value: unknown): TurnIntent[] {
  return [...new Set(array(value).filter((part): part is TurnIntent => turnIntents.some(intent => intent === part)))]
}

