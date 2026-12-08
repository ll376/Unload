export const workspaceId = (() => {
  const id = new URLSearchParams(location.search).get('workspace') ?? ''
  return import.meta.env.DEV && /^unload-qa-[a-z0-9-]{1,40}$/.test(id) ? id : ''
})()

export const businessKey = (key: string) => 'unload.' + key + (workspaceId ? '.' + workspaceId : '')
export const workspaceSignal = 'unload.workspace-change' + (workspaceId ? '.' + workspaceId : '')

export function clearBusinessSession() {
  // The API configuration is the single session value intentionally shared between workspaces.
  for (const storage of [sessionStorage,localStorage]) {
    for (let index=storage.length-1;index>=0;index--) {
      const key=storage.key(index)
      if (!key?.startsWith('unload.') || key === 'unload.api-session' || key.startsWith('unload.workspace-change')) continue
      if (workspaceId ? key.endsWith('.'+workspaceId) : !key.includes('.unload-qa-')) storage.removeItem(key)
    }
  }
}

export function notifyWorkspace(epoch = '') {
  try { localStorage.setItem(workspaceSignal, JSON.stringify({ epoch, nonce:crypto.randomUUID() })) }
  catch { /* IndexedDB epoch remains authoritative if web storage is unavailable. */ }
}

