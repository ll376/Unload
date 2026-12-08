import { defaultConfig, type ApiConfig } from './types'

const sessionKey = 'unload.api-session'

export function readConfig(): ApiConfig {
  try { return { ...defaultConfig, ...JSON.parse(sessionStorage.getItem(sessionKey) ?? '{}') } }
  catch { return defaultConfig }
}

export function validateConfig(config: ApiConfig): ApiConfig {
  const result = { key: config.key.trim(), baseUrl: config.baseUrl.trim(), model: config.model.trim() }
  let url: URL
  try { url = new URL(result.baseUrl) }
  catch { throw new Error('请填写有效的 Base URL。') }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new Error('Base URL 必须使用 HTTPS，且不能包含帐号、查询参数或片段。')
  }
  if (!result.model) throw new Error('请填写 Model ID。')
  return result
}

export function saveConfig(config: ApiConfig | null) {
  if (config) sessionStorage.setItem(sessionKey, JSON.stringify(config))
  else sessionStorage.removeItem(sessionKey)
}

export interface ToolCall {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}

export interface Message {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string | null
  tool_calls?: ToolCall[]
  tool_call_id?: string
}

const finishReasons = ['stop', 'length', 'content_filter', 'tool_calls', 'insufficient_system_resource', 'aborted'] as const

function isToolCall(value: unknown): value is ToolCall {
  const call = value as Partial<ToolCall> | null
  return !!call && call.type === 'function' && typeof call.id === 'string' && !!call.id
    && typeof call.function?.name === 'string' && typeof call.function?.arguments === 'string'
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number) { super(message) }
}

export async function complete(config: ApiConfig, messages: Message[], options?: {
  tools?: unknown[]; toolChoice?: 'auto' | 'required' | 'none'; json?: true; maxTokens?: number; signal?: AbortSignal; timeoutMs?: number
}) {
  const deadline = AbortSignal.timeout(options?.timeoutMs ?? 68_000)
  const timeout = options?.signal ? AbortSignal.any([deadline, options.signal]) : deadline
  let response: Response
  try {
    response = await fetch('/api/deepseek', {
      method: 'POST',
      signal: timeout,
      headers: { 'Content-Type': 'application/json', 'X-Unload-Client': 'web' },
      body: JSON.stringify({
        key: config.key, baseUrl: config.baseUrl,
        payload: {
          model: config.model, messages, tools: options?.tools, thinking: { type: 'disabled' },
          tool_choice: options?.toolChoice,
          response_format: options?.json ? { type: 'json_object' } : undefined,
          max_tokens: options?.maxTokens ?? (options ? 4096 : 25)
        }
      })
    })
  } catch {
    throw new Error(timeout.aborted ? '等待回复超时，请重试。' : '无法访问本地 API 代理，请检查 Unload 是否正在运行。')
  }
  const data = await response.json().catch(() => null)
  if (!response.ok) throw new ApiError(data?.error ?? '本地 API 代理不可用，请重新启动 Unload。', response.status)
  if (timeout.aborted) throw new Error('读取回复超时，请重试。')
  const choice = data?.choices?.[0]
  const raw = choice?.message
  const content = typeof raw?.content === 'string' ? raw.content : null
  const rawCalls: unknown[] = Array.isArray(raw?.tool_calls) ? raw.tool_calls : []
  const calls = rawCalls.filter(isToolCall)
  const finishReason = finishReasons.find(reason => reason === choice?.finish_reason) ?? 'unknown'
  const badShape = !raw || typeof raw !== 'object'
    || (raw.content != null && typeof raw.content !== 'string')
    || (raw.tool_calls != null && !Array.isArray(raw.tool_calls))
    || calls.length !== rawCalls.length || new Set(calls.map(call => call.id)).size !== calls.length
  const message: Message = { role: 'assistant', content, tool_calls: calls.length ? calls : undefined }
  const model = typeof data?.model === 'string' && /^[a-zA-Z0-9./_-]{1,80}$/.test(data.model)
    && !data.model.includes(config.key) && !/^sk-/i.test(data.model) ? data.model : '未知'
  const counts = ['prompt_tokens', 'completion_tokens', 'total_tokens']
    .map(key => Number.isSafeInteger(data?.usage?.[key]) && data.usage[key] >= 0 ? data.usage[key] : '?')
  const contentType = raw?.content === null ? 'null' : typeof raw?.content
  const toolType = Array.isArray(raw?.tool_calls) ? 'array' : raw?.tool_calls === null ? 'null' : typeof raw?.tool_calls
  return {
    message, finishReason, badShape,
    diagnostic: 'finish_reason=' + finishReason + '，content=' + (content?.trim().length ?? 0)
      + ' 字符，tool_calls=' + rawCalls.length + '，model=' + model + '，tokens(入/出/总)=' + counts.join('/')
      + '，message=' + (raw && typeof raw === 'object' ? 'object' : typeof raw)
      + '，字段(' + contentType + '/' + toolType + ')'
      + (typeof raw?.reasoning_content === 'string' && raw.reasoning_content.trim() ? '，返回了思考字段' : '')
  }
}

export async function testConnection(config: ApiConfig) {
  const normalized = validateConfig(config)
  if (!normalized.key) throw new Error('请先填写 DeepSeek API Key。')
  const reply = await complete(normalized, [{ role: 'user', content: '仅回复 OK' }])
  if (reply.badShape || !reply.message.content?.trim() || reply.finishReason === 'content_filter') {
    throw new Error('API 已连接，但测试未收到可用文本（' + reply.diagnostic + '）。')
  }
}
