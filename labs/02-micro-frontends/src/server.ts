import { startSystem } from './system.ts'

const port = Number(process.env.PORT ?? 3000)
const system = await startSystem({ port })
console.log(`shell     ${system.shellUrl}`)
for (const [name, url] of Object.entries(system.remoteUrls)) console.log(`${name.padEnd(9)} ${url}`)
console.log('\nBreak a remote from the page, or with: ')
console.log(`  curl -X POST ${system.shellUrl}/dev/remotes/activity/down`)
