// Drive the running app's renderer through the Chrome DevTools Protocol
// (development and tests only). Start the app with:
//   npx electron-vite dev -- --remote-debugging-port=9222
// Usage: node scripts/cdp.mjs "<JavaScript expression>"
const expr = process.argv[2]
const targets = await (await fetch('http://127.0.0.1:9222/json')).json()
const page = targets.find((t) => t.type === 'page')
if (!page) throw new Error('No renderer page found')
const ws = new WebSocket(page.webSocketDebuggerUrl)
await new Promise((resolve) => ws.addEventListener('open', resolve, { once: true }))
ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: expr, awaitPromise: true, returnByValue: true } }))
const msg = await new Promise((resolve) => ws.addEventListener('message', (e) => resolve(JSON.parse(e.data)), { once: true }))
console.log(JSON.stringify(msg.result?.result?.value ?? msg.result, null, 1))
ws.close()
