/* Window actions are delegated to Windows in the installed build.
   In a regular browser only the editor surface may be minimized/expanded. */
const WindowFrame = (() => {
  const host = location.origin === 'https://photoglass.invalid' ? window.chrome?.webview : null
  const root = document.documentElement
  const byId = (id) => document.getElementById(id)
  const maximized = (value) => {
    root.classList.toggle('expanded', value)
    const b = byId('maximize')
    b.title = value ? 'Восстановить' : 'Развернуть'
    b.setAttribute('aria-label', b.title)
  }
  const listeners = new Map()
  let sequence = 0
  if (host) {
    root.classList.add('windows')
    for (const edge of ['w', 'e', 'n', 'nw', 'ne', 's', 'sw', 'se']) {
      const grip = document.createElement('div')
      grip.className = 'frame-grip'
      grip.dataset.edge = edge
      grip.setAttribute('aria-hidden', 'true')
      grip.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || root.classList.contains('expanded')) return
        e.preventDefault()
        send('resize', { edge }).catch(() => {})
      })
      document.body.append(grip)
    }
    host.addEventListener('message', (e) => {
      if (e.data.type === 'window') {
        maximized(e.data.maximized)
        root.classList.toggle('system-glass', !!e.data.glass)
        return
      }
      const pending = listeners.get(e.data.id)
      if (!pending) return
      listeners.delete(e.data.id)
      if (e.data.error) pending.reject(new Error(e.data.error))
      else pending.resolve(e.data)
    })
  }
  function send(action, args = {}) {
    return new Promise((resolve, reject) => {
      if (!host) {
        reject(Error('Это действие доступно в приложении Windows.'))
        return
      }
      const id = ++sequence
      listeners.set(id, { resolve, reject })
      try {
        host.postMessage({ action, id, ...args })
      } catch (e) {
        listeners.delete(id)
        reject(e)
      }
    })
  }
  function collapse() {
    byId('studio').hidden = true
    byId('restore').hidden = false
    byId('restore').focus()
  }
  byId('minimize').onclick = () => (host ? send('minimize') : collapse())
  byId('maximize').onclick = () => (host ? send('maximize') : maximized(!root.classList.contains('expanded')))
  byId('quit').onclick = () => (host ? send('close') : collapse())
  byId('restore').onclick = () => {
    byId('studio').hidden = false
    byId('restore').hidden = true
    byId('minimize').focus()
  }
  const toolbar = document.querySelector('.toolbar')
  toolbar.addEventListener('dblclick', (e) => {
    if (!e.target.closest('button') && !host) byId('maximize').click()
  })
  return { native: !!host, send }
})()
