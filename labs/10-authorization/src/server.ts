import { createApi } from './api.ts'
import { Engine } from './engine.ts'
import { createStore } from './fixture.ts'

const port = Number(process.env.PORT ?? 3000)
const engine = new Engine(createStore())

// Bound to localhost on purpose: the second server is vulnerable by design.
createApi(engine, { authorize: true }).listen(port, '127.0.0.1', () => {
  console.log(`Fixed API:      http://127.0.0.1:${port}/boards`)
})
createApi(engine, { authorize: false }).listen(port + 1, '127.0.0.1', () => {
  console.log(`Vulnerable API: http://127.0.0.1:${port + 1}/boards`)
  console.log('Send a cookie: sid=demo-ana, sid=demo-bo or sid=demo-cleo')
})
