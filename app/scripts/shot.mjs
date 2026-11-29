// Screenshot of the running app's window through the Chrome DevTools Protocol
// (development only). Start the app with:
//   npx electron-vite dev -- --remote-debugging-port=9222
// Usage: node scripts/shot.mjs OUT.png [WIDTHxHEIGHT] [dark]
import { writeFileSync } from 'node:fs'

const [out, size = '1100x760', theme] = process.argv.slice(2)
const [width, height] = size.split('x').map(Number)
const targets = await (await fetch('http://127.0.0.1:9222/json')).json()
const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl)
await new Promise((r) => ws.addEventListener('open', r, { once: true }))
let seq = 0
function call(method, params = {}) {
  const id = ++seq
  ws.send(JSON.stringify({ id, method, params }))
  return new Promise((resolve) => {
    const on = (e) => {
      const msg = JSON.parse(e.data)
      if (msg.id === id) {
        ws.removeEventListener('message', on)
        resolve(msg.result)
      }
    }
    ws.addEventListener('message', on)
  })
}
await call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme === 'dark' ? 'dark' : 'light' }] })
await new Promise((r) => setTimeout(r, 400))
const { data } = await call('Page.captureScreenshot', { format: 'png' })
writeFileSync(out, Buffer.from(data, 'base64'))
await call('Emulation.clearDeviceMetricsOverride')
await call('Emulation.setEmulatedMedia', { features: [] })
ws.close()
console.log(out)
