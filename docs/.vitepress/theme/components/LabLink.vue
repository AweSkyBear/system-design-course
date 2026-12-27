<script setup lang="ts">
// <LabLink lab="01-http" /> — card pointing at the lab's code on GitHub + local path + Codespaces.
import { computed } from 'vue'
import { useData } from 'vitepress'

const props = defineProps<{ lab: string }>()
const { theme } = useData()
const repo = computed(() => (theme.value.courseRepo as string) || 'https://github.com/YOUR-USER/system-design-course')
const tree = computed(() => `${repo.value}/tree/main/labs/${props.lab}`)
const codespace = computed(() => {
  const m = repo.value.match(/github\.com\/([^/]+\/[^/]+)/)
  return m ? `https://codespaces.new/${m[1]}?quickstart=1` : undefined
})
</script>

<template>
  <div class="lab">
    <div class="h">🧪 Lab code: <code>labs/{{ lab }}</code></div>
    <div class="links">
      <a :href="tree" target="_blank" rel="noopener">Browse on GitHub ↗</a>
      <a v-if="codespace" :href="codespace" target="_blank" rel="noopener">Open in Codespaces (free) ↗</a>
    </div>
    <pre><code>npm install          # once, in the course root
cd labs/{{ lab }}
npm test
npm run dev</code></pre>
  </div>
</template>

<style scoped>
.lab {
  margin: 20px 0;
  padding: 14px 18px;
  border-radius: 14px;
  border: 1px solid var(--vp-c-brand-1);
  background: var(--vp-c-brand-soft);
}
.h {
  font-weight: 600;
}
.links {
  display: flex;
  gap: 18px;
  flex-wrap: wrap;
  margin: 6px 0 10px;
  font-size: 14px;
}
pre {
  margin: 0 !important;
  padding: 10px 14px !important;
  overflow-x: auto;
  border-radius: 8px;
  background: var(--vp-code-block-bg) !important;
  font-size: 13px;
}
</style>
