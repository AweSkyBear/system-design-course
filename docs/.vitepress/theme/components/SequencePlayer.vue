<script setup lang="ts">
/**
 * <SequencePlayer> — the course's built-in "video".
 * An animated, narrated, step-by-step sequence diagram.
 *
 * Usage in markdown:
 *   <SequencePlayer title="..." :actors="[...]" :steps="[...]" />
 * See docs/SPEC.md for the data format.
 */
import { computed, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'

interface Actor {
  id: string
  label: string
  icon?: string
}
type Kind = 'req' | 'res' | 'event' | 'error' | 'note' | 'self'
interface Step {
  from?: string
  to?: string
  label?: string
  say: string
  kind?: Kind
  over?: string | string[] // for notes: actor id(s) the note spans
}

const props = withDefaults(
  defineProps<{ title?: string; actors: Actor[]; steps: Step[] }>(),
  { title: 'Animated walkthrough' },
)

const uid = 'sp' + useId()
const W = 760
const MARGIN = 80
const TOP = 84
const ROW = 46

const current = ref(-1) // -1 = not started
const playing = ref(false)
const narrate = ref(false)
const speed = ref(1)
const showTranscript = ref(false)
const canSpeak = ref(false)
let timer: ReturnType<typeof setTimeout> | undefined
let runToken = 0

const xOf = (id?: string) => {
  const n = props.actors.length
  const i = Math.max(0, props.actors.findIndex((a) => a.id === id))
  if (n <= 1) return W / 2
  return MARGIN + (i * (W - 2 * MARGIN)) / (n - 1)
}
const height = computed(() => TOP + props.steps.length * ROW + 24)

const kindOf = (s: Step): Kind => {
  if (s.kind) return s.kind
  if (!s.to && !s.from) return 'note'
  if (s.from === s.to) return 'self'
  return 'req'
}

const geo = computed(() =>
  props.steps.map((s, i) => {
    const y = TOP + i * ROW + ROW / 2
    const kind = kindOf(s)
    if (kind === 'note') {
      const ids = s.over ? (Array.isArray(s.over) ? s.over : [s.over]) : props.actors.map((a) => a.id)
      const xs = ids.map(xOf)
      const x1 = Math.min(...xs) - 60
      const x2 = Math.max(...xs) + 60
      return { kind, y, x1, x2 }
    }
    if (kind === 'self' || s.from === s.to) {
      const x = xOf(s.from)
      return { kind: 'self' as Kind, y, x1: x, x2: x }
    }
    return { kind, y, x1: xOf(s.from), x2: xOf(s.to) }
  }),
)

function stepDuration(i: number) {
  const text = props.steps[i]?.say ?? ''
  return Math.max(2600, text.length * 58) / speed.value
}

function pickVoice(): SpeechSynthesisVoice | undefined {
  const voices = window.speechSynthesis.getVoices().filter((v) => v.lang?.toLowerCase().startsWith('en'))
  return (
    voices.find((v) => /natural|neural|google us|samantha|aria|jenny/i.test(v.name)) ??
    voices.find((v) => v.default) ??
    voices[0]
  )
}

function speak(text: string, onEnd: () => void) {
  const synth = window.speechSynthesis
  synth.cancel()
  const u = new SpeechSynthesisUtterance(text)
  const v = pickVoice()
  if (v) u.voice = v
  u.rate = Math.min(2, Math.max(0.6, speed.value))
  u.onend = onEnd
  u.onerror = onEnd
  synth.speak(u)
}

function stopAudio() {
  if (canSpeak.value) window.speechSynthesis.cancel()
}

function clear() {
  if (timer) clearTimeout(timer)
  timer = undefined
  runToken++
  stopAudio()
}

function show(i: number) {
  clear()
  current.value = Math.max(0, Math.min(props.steps.length - 1, i))
  if (playing.value) schedule()
}

function schedule() {
  const token = ++runToken
  const advance = () => {
    if (token !== runToken || !playing.value) return
    if (current.value >= props.steps.length - 1) {
      playing.value = false
      return
    }
    current.value++
    schedule()
  }
  if (narrate.value && canSpeak.value) {
    speak(props.steps[current.value].say, () => {
      timer = setTimeout(advance, 450)
    })
  } else {
    timer = setTimeout(advance, stepDuration(current.value))
  }
}

function play() {
  if (current.value >= props.steps.length - 1 || current.value < 0) current.value = 0
  playing.value = true
  clear()
  schedule()
}
function pause() {
  playing.value = false
  clear()
}
function toggle() {
  playing.value ? pause() : play()
}
function next() {
  show(current.value + 1)
}
function prev() {
  show(current.value - 1)
}
function restart() {
  playing.value = true
  show(0)
}

// keep the current step visible inside the scrollable stage
const stage = ref<HTMLElement>()
watch(current, (i) => {
  const el = stage.value
  const svg = el?.querySelector('svg')
  if (!el || !svg || i < 0) return
  const y = (geo.value[i].y / height.value) * svg.clientHeight
  const target = Math.max(0, y - el.clientHeight / 2)
  el.scrollTo({ top: target, behavior: 'smooth' })
})

watch(narrate, () => {
  if (playing.value) {
    clear()
    schedule()
  } else stopAudio()
})

function onKey(e: KeyboardEvent) {
  if (e.key === ' ' || e.key === 'k') {
    e.preventDefault()
    toggle()
  } else if (e.key === 'ArrowRight') {
    e.preventDefault()
    next()
  } else if (e.key === 'ArrowLeft') {
    e.preventDefault()
    prev()
  }
}

onMounted(() => {
  canSpeak.value = typeof window !== 'undefined' && 'speechSynthesis' in window
  if (canSpeak.value) window.speechSynthesis.getVoices() // warm up voice list
})
onBeforeUnmount(clear)

const caption = computed(() =>
  current.value < 0 ? 'Press ▶ to start the walkthrough.' : props.steps[current.value].say,
)
const progress = computed(() => ((current.value + 1) / props.steps.length) * 100)

function seek(e: MouseEvent) {
  const el = e.currentTarget as HTMLElement
  const ratio = (e.clientX - el.getBoundingClientRect().left) / el.clientWidth
  show(Math.floor(ratio * props.steps.length))
}
</script>

<template>
  <figure class="sp" tabindex="0" @keydown="onKey" :aria-label="`Animated walkthrough: ${title}`">
    <figcaption class="sp-head">
      <span class="sp-badge">▶ WALKTHROUGH</span>
      <span class="sp-title">{{ title }}</span>
      <span class="sp-count" v-if="current >= 0">{{ current + 1 }} / {{ steps.length }}</span>
    </figcaption>

    <div class="sp-stage" ref="stage">
      <svg :viewBox="`0 0 ${W} ${height}`" role="img" :aria-label="title">
        <defs>
          <marker
            v-for="k in ['req', 'res', 'event', 'error', 'self']"
            :key="k"
            :id="`${uid}-${k}`"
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

        <!-- actors + lifelines -->
        <g v-for="a in actors" :key="a.id">
          <line :x1="xOf(a.id)" :x2="xOf(a.id)" y1="54" :y2="height - 8" class="lifeline" />
          <rect :x="xOf(a.id) - 66" y="10" width="132" height="40" rx="10" class="actor" />
          <text :x="xOf(a.id)" y="35" text-anchor="middle" class="actor-label">
            {{ a.icon ? a.icon + ' ' : '' }}{{ a.label }}
          </text>
        </g>

        <!-- steps -->
        <g
          v-for="(s, i) in steps"
          :key="i + '-' + (i === current ? 'cur' : 'x')"
          class="step"
          :class="{ past: i < current, cur: i === current, future: i > current }"
          @click="show(i)"
        >
          <circle cx="16" :cy="geo[i].y" r="10" class="num-bg" />
          <text x="16" :y="geo[i].y + 4" text-anchor="middle" class="num">{{ i + 1 }}</text>

          <template v-if="geo[i].kind === 'note'">
            <rect :x="geo[i].x1" :y="geo[i].y - 15" :width="geo[i].x2 - geo[i].x1" height="30" rx="6" class="note" />
            <text :x="(geo[i].x1 + geo[i].x2) / 2" :y="geo[i].y + 4" text-anchor="middle" class="note-text">
              {{ s.label ?? '' }}
            </text>
          </template>

          <template v-else-if="geo[i].kind === 'self'">
            <path
              :d="`M${geo[i].x1},${geo[i].y - 12} h42 v22 h-40`"
              fill="none"
              :class="`stroke-${s.kind && s.kind !== 'self' ? s.kind : 'self'}`"
              :marker-end="`url(#${uid}-self)`"
            />
            <text :x="geo[i].x1 + 50" :y="geo[i].y + 3" class="label" text-anchor="start">{{ s.label }}</text>
          </template>

          <template v-else>
            <line
              :x1="geo[i].x1"
              :x2="geo[i].x2 + (geo[i].x2 > geo[i].x1 ? -2 : 2)"
              :y1="geo[i].y + 6"
              :y2="geo[i].y + 6"
              :class="[`stroke-${geo[i].kind}`, { dashed: geo[i].kind === 'res' }]"
              :marker-end="`url(#${uid}-${geo[i].kind})`"
            />
            <text :x="(geo[i].x1 + geo[i].x2) / 2" :y="geo[i].y - 2" text-anchor="middle" class="label">
              {{ s.label }}
            </text>
            <circle
              v-if="i === current"
              :cx="geo[i].x1"
              :cy="geo[i].y + 6"
              r="5"
              class="packet"
              :class="`fill-${geo[i].kind}`"
              :style="{ '--dx': `${geo[i].x2 - geo[i].x1}px` }"
            />
          </template>
        </g>
      </svg>
    </div>

    <div class="sp-caption" aria-live="polite">{{ caption }}</div>

    <div class="sp-bar" @click="seek" title="Jump to step">
      <div class="sp-bar-fill" :style="{ width: `${Math.max(0, progress)}%` }" />
    </div>

    <div class="sp-controls">
      <button @click="prev" :disabled="current <= 0" aria-label="Previous step">⏮</button>
      <button class="primary" @click="toggle" :aria-label="playing ? 'Pause' : 'Play'">
        {{ playing ? '⏸ Pause' : current >= steps.length - 1 ? '↺ Replay' : '▶ Play' }}
      </button>
      <button @click="next" :disabled="current >= steps.length - 1" aria-label="Next step">⏭</button>
      <button @click="restart" aria-label="Restart">↺</button>
      <label class="sp-opt" v-if="canSpeak" title="Read captions aloud using your browser's voice">
        <input type="checkbox" v-model="narrate" /> 🔊 Narrate
      </label>
      <label class="sp-opt">
        Speed
        <select v-model.number="speed">
          <option :value="0.75">0.75×</option>
          <option :value="1">1×</option>
          <option :value="1.25">1.25×</option>
          <option :value="1.5">1.5×</option>
        </select>
      </label>
      <button class="link" @click="showTranscript = !showTranscript">
        {{ showTranscript ? 'Hide' : 'Show' }} transcript
      </button>
    </div>

    <ol v-if="showTranscript" class="sp-transcript">
      <li v-for="(s, i) in steps" :key="i" :class="{ active: i === current }" @click="show(i)">{{ s.say }}</li>
    </ol>
  </figure>
</template>

<style scoped>
.sp {
  margin: 24px 0;
  border: 1px solid var(--vp-c-divider);
  border-radius: 14px;
  background: var(--vp-c-bg-soft);
  overflow: hidden;
  outline: none;
}
.sp:focus-visible {
  box-shadow: 0 0 0 2px var(--vp-c-brand-1);
}
.sp-head {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 14px;
  border-bottom: 1px solid var(--vp-c-divider);
  font-size: 14px;
}
.sp-badge {
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.06em;
  color: var(--vp-c-white);
  background: var(--course-fill);
  padding: 2px 8px;
  border-radius: 999px;
}
.sp-title {
  font-weight: 600;
  flex: 1 1 220px;
  min-width: 0;
}
.sp-head {
  flex-wrap: wrap;
}
@media (max-width: 520px) {
  .sp-head .sp-title {
    order: 3;
    flex-basis: 100%;
  }
}
.sp-count {
  color: var(--vp-c-text-2);
  font-variant-numeric: tabular-nums;
}
.sp-stage {
  max-height: 460px;
  overflow: auto;
  padding: 6px 8px 0;
  background: var(--vp-c-bg);
}
.sp-stage svg {
  width: 100%;
  min-width: 560px;
  height: auto;
  display: block;
  font-family: var(--vp-font-family-base);
}
.actor {
  fill: var(--vp-c-bg-soft);
  stroke: var(--vp-c-brand-1);
  stroke-width: 1.5;
}
.actor-label {
  font-size: 14px;
  font-weight: 600;
  fill: var(--vp-c-text-1);
}
.lifeline {
  stroke: var(--vp-c-divider);
  stroke-width: 1.5;
  stroke-dasharray: 4 5;
}
.label {
  font-size: 12.5px;
  fill: var(--vp-c-text-1);
  font-family: var(--vp-font-family-mono);
}
.num-bg {
  fill: var(--vp-c-default-soft);
}
.num {
  font-size: 10.5px;
  font-weight: 700;
  fill: var(--vp-c-text-2);
}
.note {
  fill: var(--vp-c-warning-soft);
  stroke: var(--vp-c-warning-1);
}
.note-text {
  font-size: 12.5px;
  fill: var(--vp-c-text-1);
}
line,
path {
  stroke-width: 2;
}
.dashed {
  stroke-dasharray: 6 4;
}
.stroke-req { stroke: var(--vp-c-brand-1); }
.stroke-res { stroke: var(--vp-c-success-1); }
.stroke-event { stroke: var(--vp-c-purple-1, #8e5cd9); }
.stroke-error { stroke: var(--vp-c-danger-1); }
.stroke-self { stroke: var(--vp-c-text-2); }
.fill-req { fill: var(--vp-c-brand-1); }
.fill-res { fill: var(--vp-c-success-1); }
.fill-event { fill: var(--vp-c-purple-1, #8e5cd9); }
.fill-error { fill: var(--vp-c-danger-1); }
.fill-self { fill: var(--vp-c-text-2); }

.step {
  cursor: pointer;
  transition: opacity 0.3s;
}
.step.future {
  opacity: 0;
  pointer-events: none;
}
.step.past {
  opacity: 0.4;
}
.step.cur {
  animation: sp-in 0.45s ease-out;
}
.step.cur .num-bg {
  fill: var(--course-fill);
}
.step.cur .num {
  fill: var(--vp-c-white);
}
.packet {
  animation: sp-travel 0.8s ease-in-out forwards;
}
@keyframes sp-in {
  from { opacity: 0; transform: translateY(-4px); }
  to { opacity: 1; transform: none; }
}
@keyframes sp-travel {
  0% { transform: translateX(0); opacity: 1; }
  90% { opacity: 1; }
  100% { transform: translateX(var(--dx)); opacity: 0; }
}
@media (prefers-reduced-motion: reduce) {
  .step.cur, .packet { animation: none; }
  .packet { display: none; }
}

.sp-caption {
  min-height: 64px;
  padding: 12px 16px;
  font-size: 15px;
  line-height: 1.55;
  border-top: 1px solid var(--vp-c-divider);
  background: var(--vp-c-bg-soft);
}
.sp-bar {
  height: 6px;
  background: var(--vp-c-default-soft);
  cursor: pointer;
}
.sp-bar-fill {
  height: 100%;
  background: var(--course-fill);
  transition: width 0.3s;
}
.sp-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 10px 14px;
  font-size: 13px;
}
.sp-controls button {
  border: 1px solid var(--vp-c-divider);
  border-radius: 8px;
  padding: 4px 10px;
  background: var(--vp-c-bg);
  color: var(--vp-c-text-1);
  font-size: 13px;
}
.sp-controls button:hover:not(:disabled) {
  border-color: var(--vp-c-brand-1);
}
.sp-controls button:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
.sp-controls button.primary {
  background: var(--course-fill);
  border-color: var(--vp-c-brand-1);
  color: var(--vp-c-white);
  font-weight: 600;
  min-width: 96px;
}
.sp-controls button.link {
  border: none;
  background: none;
  color: var(--vp-c-brand-1);
  margin-left: auto;
}
.sp-opt {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--vp-c-text-2);
}
.sp-opt select {
  border: 1px solid var(--vp-c-divider);
  border-radius: 6px;
  padding: 2px 4px;
  background: var(--vp-c-bg);
  color: var(--vp-c-text-1);
}
.sp-transcript {
  margin: 0 !important;
  padding: 12px 16px 14px 40px !important;
  border-top: 1px solid var(--vp-c-divider);
  font-size: 14px;
}
.sp-transcript li {
  cursor: pointer;
  color: var(--vp-c-text-2);
}
.sp-transcript li.active {
  color: var(--vp-c-text-1);
  font-weight: 600;
}
</style>
