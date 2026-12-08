import { useState } from 'react'
import { Eye, EyeOff, KeyRound, Plug, SlidersHorizontal } from 'lucide-react'
import { saveConfig, testConnection, validateConfig } from './api'
import { defaultConfig, energies, energyLabels, type ApiConfig, type State } from './types'

export function Settings({ config, onConfig, preferences, onPreferences }: {
  config: ApiConfig; onConfig: (config: ApiConfig) => void; preferences: State['preferences'];
  onPreferences: (value: State['preferences']) => Promise<boolean>
}) {
  const [draft, setDraft] = useState(config)
  const [visible, setVisible] = useState(false)
  const [testing, setTesting] = useState(false)
  const [result, setResult] = useState({ text: '', bad: false })
  const [personal, setPersonal] = useState(preferences)
  const [personalMessage, setPersonalMessage] = useState('')
  function update(field: keyof ApiConfig, value: string) {
    setDraft(previous => ({ ...previous, [field]: value }))
    setResult({ text: '', bad: false })
  }
  async function test() {
    setTesting(true)
    setResult({ text: '', bad: false })
    try {
      await testConnection(draft)
      setResult({ text: '连接成功。保存后即可使用此配置。', bad: false })
    } catch (error) { setResult({ text: (error as Error).message, bad: true }) }
    finally { setTesting(false) }
  }
  function persist() {
    try {
      const clean = validateConfig(draft)
      saveConfig(clean)
      onConfig(clean)
      setDraft(clean)
      setResult({ text: clean.key ? '已保存到当前浏览器会话。' : '已保存。当前为演示模式。', bad: false })
    } catch (error) { setResult({ text: (error as Error).message, bad: true }) }
  }
  function clear() {
    if (!window.confirm('清除当前会话的 API 配置并恢复默认值？')) return
    try {
      saveConfig(null)
      onConfig(defaultConfig)
      setDraft(defaultConfig)
      setVisible(false)
      setResult({ text: '配置已清除，已切换到演示模式。', bad: false })
    } catch { setResult({ text: '当前浏览器禁止操作会话存储。', bad: true }) }
  }
  return <>
    <div className="page-heading"><h1>设置</h1><p>连接 DeepSeek，调整你的使用偏好。</p></div>
    <div className="settings-grid">
      <section className="panel">
        <div className="section-heading"><h2><KeyRound size={21} /> DeepSeek API</h2><span className="mode"><i />{config.key ? 'AI 模式' : '演示模式'}</span></div>
        <p className="muted">Key 仅保存在当前浏览器标签页会话。使用小云时，近期对话、相关任务、记忆和模拟规划上下文会发送到所配置的服务。</p>
        <form className="form" onSubmit={event => { event.preventDefault(); persist() }}>
          <label htmlFor="api-key">DeepSeek API Key</label>
          <div className="password-field"><input id="api-key" type={visible ? 'text' : 'password'} placeholder="sk-…" autoComplete="off" spellCheck={false} value={draft.key} onChange={event => update('key', event.target.value)} /><button type="button" className="icon-button" aria-label={visible ? '隐藏 Key' : '显示 Key'} onClick={() => setVisible(!visible)}>{visible ? <EyeOff size={19} /> : <Eye size={19} />}</button></div>
          <label>Base URL<input type="url" value={draft.baseUrl} onChange={event => update('baseUrl', event.target.value)} /></label>
          <label>Model ID<input value={draft.model} onChange={event => update('model', event.target.value)} /></label>
          {result.text && <p className={result.bad ? 'error' : 'success'} role={result.bad ? 'alert' : 'status'}>{result.text}</p>}
          <div className="settings-actions">
            <button className="primary" disabled={testing}>保存配置</button>
            <button type="button" className="secondary" disabled={testing} onClick={test}><Plug size={16} />{testing ? '测试中…' : '测试连接'}</button>
            <button type="button" className="quiet danger" disabled={testing} onClick={clear}>清除配置</button>
          </div>
        </form>
      </section>
      <section className="panel personal-panel">
        <div className="section-heading"><h2><SlidersHorizontal size={21} /> 个人偏好</h2></div>
        <form className="form" onSubmit={async event => {
          event.preventDefault()
          setPersonalMessage(await onPreferences({ ...personal, name: personal.name.trim() }) ? '偏好已保存。' : '偏好保存失败。')
        }}>
          <label className="capture-option"><input type="checkbox" checked={Boolean(personal.captureIdeas)}
            onChange={event => { setPersonal({...personal,captureIdeas:event.target.checked}); setPersonalMessage('') }} />自动收录明确表达的想法</label>
          <label className="capture-option"><input type="checkbox" checked={Boolean(personal.captureEmotions)}
            onChange={event => { setPersonal({...personal,captureEmotions:event.target.checked}); setPersonalMessage('') }} />允许小云记录对话中表达的心情</label>
          <label>怎么称呼你<input maxLength={24} value={personal.name} placeholder="可留空" onChange={event => { setPersonal({ ...personal, name: event.target.value }); setPersonalMessage('') }} /></label>
          <label>当前精力<select value={personal.energy} onChange={event => { setPersonal({ ...personal, energy: event.target.value as State['preferences']['energy'] }); setPersonalMessage('') }}>
            {energies.map(energy => <option key={energy} value={energy}>{energyLabels[energy]}</option>)}
          </select></label>
          <div><button className="secondary">保存偏好</button></div>
          {personalMessage && <p className="muted" role="status">{personalMessage}</p>}
        </form>
      </section>
    </div>
  </>
}

