import { setTimeout as sleep } from 'node:timers/promises'
import { run } from './cli.ts'

try {
  await run(process.argv.slice(2), {
    print: (line) => console.log(line),
    sleep: async (ms) => {
      await sleep(ms)
    },
    today: () => Math.floor(Date.now() / 86_400_000), // the same drill all day
  })
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
}
