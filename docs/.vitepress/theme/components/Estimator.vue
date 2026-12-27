<script setup lang="ts">
/**
 * <Estimator title="..." :dau="1000000" :writes="20" :reads="10" :write-kb="0.2" :read-kb="50" :peak="5" :years="1" :copies="3" />
 * Back-of-the-envelope capacity calculator. All props are starting values the learner can change.
 */
import { computed, reactive } from 'vue'

const props = withDefaults(
  defineProps<{
    title?: string
    dau?: number
    writes?: number // writes per daily active user per day
    reads?: number // reads per daily active user per day
    writeKb?: number // stored size of one write
    readKb?: number // response size of one read
    peak?: number // peak-to-average ratio
    years?: number // retention
    copies?: number // replicas of each byte
  }>(),
  {
    title: 'Capacity estimator',
    dau: 1_000_000,
    writes: 20,
    reads: 10,
    writeKb: 0.2,
    readKb: 50,
    peak: 5,
    years: 1,
    copies: 3,
  },
)

const v = reactive({
  dau: props.dau,
  writes: props.writes,
  reads: props.reads,
  writeKb: props.writeKb,
  readKb: props.readKb,
  peak: props.peak,
  years: props.years,
  copies: props.copies,
})
const fields: { key: keyof typeof v; label: string }[] = [
  { key: 'dau', label: 'Daily active users' },
  { key: 'writes', label: 'Writes / user / day' },
  { key: 'reads', label: 'Reads / user / day' },
  { key: 'writeKb', label: 'Stored per write (KB)' },
  { key: 'readKb', label: 'Sent per read (KB)' },
  { key: 'peak', label: 'Peak ÷ average' },
  { key: 'years', label: 'Retention (years)' },
  { key: 'copies', label: 'Copies of each byte' },
]

const DAY = 86_400
const n = (x: unknown) => {
  const f = Number(x)
  return Number.isFinite(f) && f > 0 ? f : 0
}
function num(x: number) {
  if (x >= 1e9) return +(x / 1e9).toPrecision(3) + 'B'
  if (x >= 1e6) return +(x / 1e6).toPrecision(3) + 'M'
  if (x >= 1e4) return +(x / 1e3).toPrecision(3) + 'k'
  return String(+x.toPrecision(3))
}
function bytes(kb: number) {
  const units = ['KB', 'MB', 'GB', 'TB', 'PB', 'EB']
  let i = 0
  while (kb >= 1000 && i < units.length - 1) {
    kb /= 1000
    i++
  }
  return `${+kb.toPrecision(3)} ${units[i]}`
}

const out = computed(() => {
  const w = (n(v.dau) * n(v.writes)) / DAY
  const r = (n(v.dau) * n(v.reads)) / DAY
  const dayKb = n(v.dau) * n(v.writes) * n(v.writeKb)
  return [
    { k: 'Writes', a: `${num(w)}/s average`, b: `${num(w * n(v.peak))}/s peak` },
    { k: 'Reads', a: `${num(r)}/s average`, b: `${num(r * n(v.peak))}/s peak` },
    { k: 'Storage', a: `${bytes(dayKb)} per day`, b: `${bytes(dayKb * 365 * n(v.years) * n(v.copies))} with copies` },
    { k: 'Egress', a: `${bytes(r * n(v.readKb))}/s average`, b: `${bytes(r * n(v.readKb) * n(v.peak))}/s peak` },
  ]
})
</script>

<template>
  <section class="est">
    <header>
      <span class="badge">ESTIMATE</span>
      <strong>{{ title }}</strong>
    </header>
    <div class="grid">
      <label v-for="f in fields" :key="f.key">
        <span>{{ f.label }}</span>
        <input v-model.number="v[f.key]" type="number" min="0" step="any" />
      </label>
    </div>
    <dl aria-live="polite">
      <div v-for="o in out" :key="o.k">
        <dt>{{ o.k }}</dt>
        <dd>{{ o.b }}</dd>
        <dd class="sub">{{ o.a }}</dd>
      </div>
    </dl>
    <p>Change any number. You are looking for the order of magnitude, not the decimals.</p>
  </section>
</template>

<style scoped>
.est {
  margin: 24px 0;
  border: 1px solid var(--vp-c-divider);
  border-radius: 14px;
  padding: 14px 18px;
  background: var(--vp-c-bg-soft);
}
header {
  display: flex;
  gap: 10px;
  align-items: center;
}
.badge {
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.06em;
  background: #b45309;
  color: #fff;
  padding: 2px 8px;
  border-radius: 999px;
}
.grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
  gap: 10px 14px;
  margin: 14px 0;
}
label span {
  display: block;
  font-size: 12.5px;
  color: var(--vp-c-text-2);
}
input {
  width: 100%;
  padding: 5px 9px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 8px;
  background: var(--vp-c-bg);
  color: var(--vp-c-text-1);
  font-size: 14px;
  font-variant-numeric: tabular-nums;
}
input:focus {
  border-color: var(--vp-c-brand-1);
}
dl {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
  gap: 10px;
  margin: 0;
}
dl > div {
  border: 1px solid var(--vp-c-divider);
  border-radius: 10px;
  padding: 10px 12px;
  background: var(--vp-c-bg);
}
dt {
  font-size: 12.5px;
  color: var(--vp-c-text-2);
}
dd {
  margin: 0;
  font-weight: 600;
  font-size: 16px;
}
dd.sub {
  font-weight: 400;
  font-size: 13px;
  color: var(--vp-c-text-2);
}
p {
  font-size: 13px;
  color: var(--vp-c-text-2);
  margin: 12px 0 0;
}
</style>
