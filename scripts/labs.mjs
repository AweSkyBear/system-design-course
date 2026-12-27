// Runs one npm script in every lab: node scripts/labs.mjs test | typecheck
import { existsSync, readdirSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'

const script = process.argv[2]
if (!['test', 'typecheck'].includes(script)) {
  console.error('usage: node scripts/labs.mjs test|typecheck')
  process.exit(2)
}
const labs = readdirSync('labs').filter((d) => existsSync(join('labs', d, 'package.json')))
const failed = []
for (const lab of labs) {
  const r = spawnSync(`npm run --silent ${script}`, { cwd: join('labs', lab), shell: true, encoding: 'utf8' })
  const count = r.stdout.match(/^\S+ pass (\d+)/m)?.[1]
  console.log(`${r.status === 0 ? '✔' : '✘'} ${lab}${count ? `  (${count} tests)` : ''}`)
  if (r.status !== 0) {
    failed.push(lab)
    console.log(r.stdout + r.stderr)
  }
}
console.log(failed.length ? `\n${failed.length} lab(s) failed: ${failed.join(', ')}` : `\n✔ ${labs.length} labs OK`)
process.exit(failed.length ? 1 : 0)
