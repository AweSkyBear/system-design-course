<script setup lang="ts">
/**
 * <ArchDiagram> — an interactive architecture diagram that can evolve in stages.
 *
 *   <ArchDiagram title="..." :nodes="[...]" :edges="[...]" :stages="[...]" />
 *
 * Click a box to read why it is there. With `stages`, step through how the design grows.
 * See docs/SPEC.md for the data format.
 */
import { computed, ref, useId } from 'vue'

type NodeKind = 'client' | 'edge' | 'service' | 'data' | 'async' | 'external'
interface ArchNode {
  id: string
  label: string
  icon?: string
  col: number // 1–4, fractions allowed
  row: number // 1–6, fractions allowed
  kind?: NodeKind
  note: string
  at?: number // stage in which the box appears (1-based)
  until?: number // last stage in which it is visible
}
interface ArchEdge {
  from: string
  to: string
  label?: string
  kind?: 'sync' | 'async'
  both?: boolean
  at?: number
  until?: number
}
interface Stage {
  title: string
  say: string
}

const props = withDefaults(
  defineProps<{ title?: string; nodes: ArchNode[]; edges: ArchEdge[]; stages?: Stage[] }>(),
  { title: 'Architecture', stages: () => [] },
)

const uid = 'ad' + useId()
const CW = 190
const RH = 100
const BW = 132
const BH = 54

const KIND_LABEL: Record<NodeKind, string> = {
  client: 'Client',
  edge: 'Edge',
  service: 'Service',
  data: 'Data store',
  async: 'Async',
  external: 'External',
}

const stage = ref(1)
const picked = ref<string>()

const cols = computed(() => Math.max(...props.nodes.map((n) => n.col)))
const rows = computed(() => Math.max(...props.nodes.map((n) => n.row)))
const W = computed(() => Math.max(2, cols.value) * CW)
const H = computed(() => rows.value * RH)

const shown = (x: { at?: number; until?: number }) =>
  !props.stages.length || ((x.at ?? 1) <= stage.value && (x.until ?? Infinity) >= stage.value)
const isNew = (x: { at?: number }) => props.stages.length > 0 && stage.value > 1 && x.at === stage.value

const cx = (n: ArchNode) => (n.col - 0.5) * CW
const cy = (n: ArchNode) => (n.row - 0.5) * RH
const byId = computed(() => new Map(props.nodes.map((n) => [n.id, n])))
const visibleNodes = computed(() => props.nodes.filter(shown))

/** Point where the line from a box centre towards (tx, ty) leaves the box. */
function border(n: ArchNode, tx: number, ty: number, gap: number) {
  const dx = tx - cx(n)
  const dy = ty - cy(n)
  const s = Math.min(
    dx ? (BW / 2 + gap) / Math.abs(dx) : Infinity,
    dy ? (BH / 2 + gap) / Math.abs(dy) : Infinity,
  )
  return { x: cx(n) + dx * s, y: cy(n) + dy * s }
}

const lines = computed(() =>
  props.edges.flatMap((e) => {
    const a = byId.value.get(e.from)
    const b = byId.value.get(e.to)
    if (!a || !b || !shown(e) || !shown(a) || !shown(b)) return []
    const p = border(a, cx(b), cy(b), 3)
    const q = border(b, cx(a), cy(a), 4)
    const active = !!picked.value && (picked.value === e.from || picked.value === e.to)
    // Between neighbouring boxes a centred label would cover the whole arrow: put it above the line.
    const tight = Math.abs(p.y - q.y) < 12 && Math.abs(p.x - q.x) < (e.label ?? '').length * 6.9 + 40
    const my = (p.y + q.y) / 2 - (tight ? 13 : 0)
    return [{ e, p, q, mx: (p.x + q.x) / 2, my, active, fresh: isNew(e) }]
  }),
)

const selected = computed(() => visibleNodes.value.find((n) => n.id === picked.value))
const usedKinds = computed(() => [...new Set(visibleNodes.value.map((n) => n.kind ?? 'service'))])
const hasAsync = computed(() => lines.value.some((l) => l.e.kind === 'async'))

function go(n: number) {
  stage.value = Math.max(1, Math.min(props.stages.length, n))
  picked.value = undefined
}
function pick(id: string) {
  picked.value = picked.value === id ? undefined : id
}
</script>

<template>
  <figure class="ad">
    <figcaption class="ad-head">
      <span class="ad-badge">ARCHITECTURE</span>
      <span class="ad-title">{{ title }}</span>
      <span v-if="stages.length" class="ad-count">Stage {{ stage }} / {{ stages.length }}</span>
    </figcaption>

    <div v-if="stages.length" class="ad-stages" role="group" aria-label="Stages">
      <button
        v-for="(s, i) in stages"
        :key="i"
        :class="{ on: stage === i + 1 }"
        :aria-pressed="stage === i + 1"
        @click="go(i + 1)"
      >
        {{ i + 1 }}. {{ s.title }}
      </button>
    </div>

    <div class="ad-stage">
      <svg :viewBox="`0 0 ${W} ${H}`" :style="{ maxWidth: W + 'px', minWidth: Math.min(W, 560) + 'px' }">
        <defs>
          <marker
            v-for="k in ['sync', 'async']"
            :id="`${uid}-${k}`"
            :key="k"
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="7"
            markerHeight="7"
            orient="auto-start-reverse"
          >
            <path d="M0,0 L10,5 L0,10 z" :class="`fill-${k}`" />
          </marker>
        </defs>

        <g v-for="(l, i) in lines" :key="i" class="edge" :class="{ dim: picked && !l.active, fresh: l.fresh }">
          <line
            :x1="l.p.x"
            :y1="l.p.y"
            :x2="l.q.x"
            :y2="l.q.y"
            :class="`e-${l.e.kind ?? 'sync'}`"
            :marker-end="`url(#${uid}-${l.e.kind ?? 'sync'})`"
            :marker-start="l.e.both ? `url(#${uid}-${l.e.kind ?? 'sync'})` : undefined"
          />
        </g>
        <g
          v-for="n in visibleNodes"
          :key="n.id"
          class="node"
          :class="[`k-${n.kind ?? 'service'}`, { on: picked === n.id, fresh: isNew(n) }]"
          role="button"
          tabindex="0"
          :aria-label="`${n.label}: ${n.note}`"
          @click="pick(n.id)"
          @keydown.enter.prevent="pick(n.id)"
          @keydown.space.prevent="pick(n.id)"
        >
          <rect :x="cx(n) - BW / 2" :y="cy(n) - BH / 2" :width="BW" :height="BH" rx="10" />
          <text v-if="n.icon" :x="cx(n)" :y="cy(n) - 5" text-anchor="middle" class="icon">{{ n.icon }}</text>
          <text :x="cx(n)" :y="cy(n) + (n.icon ? 15 : 5)" text-anchor="middle" class="name">{{ n.label }}</text>
        </g>
        <!-- labels last so no line or box covers them -->
        <template v-for="(l, i) in lines" :key="'t' + i">
          <g v-if="l.e.label" class="elabel">
            <rect
              :x="l.mx - (l.e.label.length * 6.9 + 6) / 2"
              :y="l.my - 9"
              :width="l.e.label.length * 6.9 + 6"
              height="18"
            />
            <text :x="l.mx" :y="l.my + 4" text-anchor="middle" :class="{ dim: picked && !l.active }">
              {{ l.e.label }}
            </text>
          </g>
        </template>
      </svg>
    </div>

    <div class="ad-legend">
      <span v-for="k in usedKinds" :key="k" :class="`k-${k}`"><i />{{ KIND_LABEL[k] }}</span>
      <span v-if="hasAsync" class="async"><b />async / push</span>
    </div>

    <div class="ad-caption" aria-live="polite">
      <template v-if="selected"><strong>{{ selected.label }}.</strong> {{ selected.note }}</template>
      <template v-else-if="stages.length">{{ stages[stage - 1].say }}</template>
      <template v-else>Select a box to see why it is there.</template>
    </div>

    <div v-if="stages.length" class="ad-controls">
      <button :disabled="stage <= 1" @click="go(stage - 1)">← Back</button>
      <button class="primary" :disabled="stage >= stages.length" @click="go(stage + 1)">Next stage →</button>
      <span class="hint">Select a box to see why it is there.</span>
    </div>
  </figure>
</template>

<style scoped>
.ad {
  margin: 24px 0;
  border: 1px solid var(--vp-c-divider);
  border-radius: 14px;
  background: var(--vp-c-bg-soft);
  overflow: hidden;
}
.ad-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  padding: 10px 14px;
  border-bottom: 1px solid var(--vp-c-divider);
  font-size: 14px;
}
.ad-badge {
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.06em;
  color: #fff;
  background: #4f46e5;
  padding: 2px 8px;
  border-radius: 999px;
}
.ad-title {
  font-weight: 600;
  flex: 1 1 220px;
  min-width: 0;
}
.ad-count {
  color: var(--vp-c-text-2);
  font-variant-numeric: tabular-nums;
}
.ad-stages {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 10px 14px;
  border-bottom: 1px solid var(--vp-c-divider);
}
.ad button {
  border: 1px solid var(--vp-c-divider);
  border-radius: 8px;
  padding: 4px 10px;
  background: var(--vp-c-bg);
  color: var(--vp-c-text-1);
  font-size: 13px;
}
.ad button:hover:not(:disabled) {
  border-color: var(--vp-c-brand-1);
}
.ad button:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.ad-stages button.on {
  border-color: var(--vp-c-brand-1);
  background: var(--vp-c-brand-soft);
  font-weight: 600;
}
.ad button.primary {
  background: var(--course-fill);
  border-color: var(--course-fill);
  color: #fff;
  font-weight: 600;
}
.ad-stage {
  overflow-x: auto;
  padding: 10px 8px;
  background: var(--vp-c-bg);
}
.ad-stage svg {
  display: block;
  width: 100%;
  height: auto;
  margin: 0 auto;
  font-family: var(--vp-font-family-base);
}

.k-client { --k: var(--arch-client); }
.k-edge { --k: var(--arch-edge); }
.k-service { --k: var(--arch-service); }
.k-data { --k: var(--arch-data); }
.k-async { --k: var(--arch-async); }
.k-external { --k: var(--arch-external); }

.node {
  cursor: pointer;
  outline: none;
}
.node rect {
  fill: color-mix(in srgb, var(--k) 10%, var(--vp-c-bg));
  stroke: var(--k);
  stroke-width: 1.5;
}
.node.on rect,
.node:focus-visible rect {
  stroke-width: 3;
  fill: color-mix(in srgb, var(--k) 22%, var(--vp-c-bg));
}
.name {
  font-size: 13px;
  font-weight: 600;
  fill: var(--vp-c-text-1);
}
.icon {
  font-size: 15px;
}
.edge line {
  stroke-width: 1.8;
}
.e-sync { stroke: var(--vp-c-text-2); }
.e-async { stroke: var(--arch-async); stroke-dasharray: 6 4; }
.fill-sync { fill: var(--vp-c-text-2); }
.fill-async { fill: var(--arch-async); }
.elabel {
  font-size: 11.5px;
  font-family: var(--vp-font-family-mono);
  fill: var(--vp-c-text-1);
  pointer-events: none;
}
.elabel rect {
  fill: var(--vp-c-bg);
}
.dim {
  opacity: 0.25;
}
.fresh {
  animation: ad-in 0.5s ease-out;
}
.node.fresh rect {
  stroke-width: 3;
}
@keyframes ad-in {
  from { opacity: 0.4; }
  to { opacity: 1; }
}
@media (prefers-reduced-motion: reduce) {
  .fresh { animation: none; }
}

.ad-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 16px;
  padding: 6px 16px;
  font-size: 12px;
  color: var(--vp-c-text-2);
  background: var(--vp-c-bg);
}
.ad-legend span {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.ad-legend i {
  width: 10px;
  height: 10px;
  border-radius: 3px;
  background: var(--k);
}
.ad-legend b {
  width: 18px;
  border-top: 2px dashed var(--arch-async);
}
.ad-caption {
  min-height: 72px;
  padding: 12px 16px;
  font-size: 15px;
  line-height: 1.55;
  border-top: 1px solid var(--vp-c-divider);
}
.ad-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 0 14px 12px;
}
.hint {
  font-size: 13px;
  color: var(--vp-c-text-2);
}
</style>
