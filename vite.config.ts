import { defineConfig, type Plugin } from 'vite'
import type { IncomingMessage, ServerResponse } from 'node:http'

function aiProxy(): Plugin {
  async function handle(req: IncomingMessage, res: ServerResponse, next: () => void) {
    if (req.url?.split('?')[0] !== '/api/deepseek') return next()
    const reply = (status: number, data: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      res.end(JSON.stringify(data))
    }
    if (req.method !== 'POST' || req.headers['x-unload-client'] !== 'web'
      || req.headers.origin && req.headers.origin !== 'http://' + req.headers.host) {
      return reply(403, { error: '本地代理仅接受本站请求。' })
    }

    let body
    try {
      let raw = ''
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > 500_000) return reply(413, { error: '本次输入过长。' })
      }
      body = JSON.parse(raw)
    } catch {
      return reply(400, { error: '请求格式有误。' })
    }

    const { key, baseUrl, payload } = body ?? {}
    if (typeof key !== 'string' || !key.trim() || !Array.isArray(payload?.messages) || typeof payload?.model !== 'string') {
      return reply(400, { error: '请检查 API Key 和模型设置。' })
    }

    let endpoint: URL
    try {
      endpoint = new URL(baseUrl)
      if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) throw new Error()
      endpoint.pathname = endpoint.pathname.replace(/\/+$/, '')
      if (!endpoint.pathname.endsWith('/chat/completions')) endpoint.pathname += '/chat/completions'
    } catch {
      return reply(400, { error: 'Base URL 必须是有效的 HTTPS 地址，例如 https://api.deepseek.com。' })
    }

    try {
      const response = await fetch(endpoint, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(60_000),
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key.trim() },
        body: JSON.stringify(payload)
      })
      if (!response.ok) {
        const errors: Record<number, string> = {
          400: 'API 不接受当前请求，请检查 Model ID 和工具调用兼容性。',
          401: 'API Key 无效或已失效，请在设置里重新填写。',
          402: 'DeepSeek 账户余额不足。',
          403: '服务拒绝访问，请检查 API Key 权限。',
          404: '找不到 API 或模型，请检查 Base URL 和 Model ID。',
          422: '所选模型无法处理此请求，请检查 Model ID。',
          429: 'DeepSeek 限流（HTTP 429），请稍后重试。',
          503: 'DeepSeek 服务繁忙（HTTP 503），请稍后重试。'
        }
        return reply(response.status, { error: errors[response.status] ?? 'API 暂时无法响应（' + response.status + '）。' })
      }
      const responseBody = await response.text()
      try { return reply(200, JSON.parse(responseBody)) }
      catch { return reply(502, { error: 'DeepSeek 返回了无法读取的 API 响应，请重试。' }) }
    } catch (error) {
      if (error instanceof Error && error.name === 'TimeoutError') return reply(504, { error: '连接 API 超时，请稍后重试。' })
      return reply(502, { error: '无法连接 API，请检查网络和 Base URL。' })
    }
  }
  return {
    name: 'unload-local-api',
    configureServer(server) { server.middlewares.use(handle) },
    configurePreviewServer(server) { server.middlewares.use(handle) }
  }
}

export default defineConfig({
  base: './',
  plugins: [aiProxy()],
  server: { host: '127.0.0.1', port: 5173, strictPort: true },
  preview: { host: '127.0.0.1', port: 5173, strictPort: true }
})
