import { join } from 'node:path'
import { createApp } from './app.ts'
import { seed } from './seed.ts'
import { createSqliteStorage } from './storage/sqlite.ts'

const file = process.env.DB_FILE ?? join(import.meta.dirname, '..', 'corkboard.db')
const storage = createSqliteStorage(file)
seed(storage)
const app = createApp(storage, { secureCookies: process.env.NODE_ENV === 'production' })
const port = await app.listen(Number(process.env.PORT ?? 3000))
console.log(`Corkboard on http://127.0.0.1:${port}  (data: ${file})`)
console.log(`Second person: open http://localhost:${port} too. Different host name, so a separate session cookie.`)

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void app.close().then(() => process.exit(0)))
}
