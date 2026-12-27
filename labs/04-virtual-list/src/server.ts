import { startServer } from './http.ts'

const { url } = await startServer(Number(process.env.PORT ?? 3000))
console.log(`virtual list  ${url}`)
