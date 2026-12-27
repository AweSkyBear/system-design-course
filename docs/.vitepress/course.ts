// Single source of truth for the curriculum.
// The sidebar, progress tracking and "next lesson" navigation are all generated from this file.
// Every lesson listed here MUST exist as `docs/<base><slug>.md`.

export interface Lesson {
  slug: string // file name without .md ('' or 'index' = overview page)
  title: string
  minutes: number // estimated reading + walkthrough time
}

export interface Module {
  id: string // '01'
  title: string
  base: string // url base, e.g. '/modules/01-method/'
  summary: string
  lab?: string // folder under labs/
  lessons: Lesson[]
}

export const modules: Module[] = [
  {
    id: '00',
    title: 'Start Here',
    base: '/start/',
    summary: 'How the course works, setting up, and what changes when you design whole systems.',
    lessons: [
      { slug: 'index', title: 'Welcome & how to learn', minutes: 8 },
      { slug: 'setup', title: 'Set up your environment', minutes: 10 },
      { slug: 'mindset', title: 'From components to systems', minutes: 18 },
    ],
  },
  {
    id: '01',
    title: 'The Design Method',
    base: '/modules/01-method/',
    summary: 'A repeatable way to go from a vague request to a defensible design.',
    lab: '01-estimator',
    lessons: [
      { slug: 'index', title: 'Module overview', minutes: 3 },
      { slug: '01-framework', title: 'The seven-step method', minutes: 18 },
      { slug: '02-requirements', title: 'Requirements that drive the design', minutes: 18 },
      { slug: '03-estimation', title: 'Back-of-the-envelope estimation', minutes: 22 },
      { slug: '04-tradeoffs', title: 'Quality attributes & trade-offs', minutes: 18 },
      { slug: '05-diagrams-adrs', title: 'Diagrams, ADRs & design docs', minutes: 18 },
      { slug: 'lab', title: 'Lab: a capacity model in code', minutes: 60 },
    ],
  },
  {
    id: '02',
    title: 'Frontend Architecture at Scale',
    base: '/modules/02-frontend-architecture/',
    summary: 'Rendering strategies, module boundaries, micro-frontends and design systems.',
    lab: '02-micro-frontends',
    lessons: [
      { slug: 'index', title: 'Module overview', minutes: 3 },
      { slug: '01-rendering-strategies', title: 'Rendering: CSR, SSR, SSG, streaming & islands', minutes: 24 },
      { slug: '02-boundaries', title: 'Module boundaries & dependency rules', minutes: 18 },
      { slug: '03-micro-frontends', title: 'Micro-frontends: when and how', minutes: 24 },
      { slug: '04-design-systems', title: 'Design systems as a platform', minutes: 18 },
      { slug: 'lab', title: 'Lab: a micro-frontend shell', minutes: 90 },
    ],
  },
  {
    id: '03',
    title: 'Client Data & State',
    base: '/modules/03-client-data/',
    summary: 'The browser as a replica: caches, optimistic writes, offline and sync.',
    lab: '03-client-cache',
    lessons: [
      { slug: 'index', title: 'Module overview', minutes: 3 },
      { slug: '01-state-taxonomy', title: 'A taxonomy of state', minutes: 16 },
      { slug: '02-normalized-cache', title: 'Designing the client cache', minutes: 22 },
      { slug: '03-optimistic-ui', title: 'Optimistic UI & reconciliation', minutes: 20 },
      { slug: '04-offline-sync', title: 'Offline-first & sync engines', minutes: 25 },
      { slug: 'lab', title: 'Lab: a normalized cache with an outbox', minutes: 90 },
    ],
  },
  {
    id: '04',
    title: 'Performance as Architecture',
    base: '/modules/04-performance/',
    summary: 'Budgets, delivery, runtime cost and measuring real users.',
    lab: '04-virtual-list',
    lessons: [
      { slug: 'index', title: 'Module overview', minutes: 3 },
      { slug: '01-budgets-vitals', title: 'Budgets & Core Web Vitals', minutes: 18 },
      { slug: '02-delivery', title: 'The delivery path: from origin to first paint', minutes: 20 },
      { slug: '03-runtime', title: 'Runtime: main thread, workers & virtualization', minutes: 22 },
      { slug: '04-rum', title: 'Real-user monitoring at scale', minutes: 18 },
      { slug: 'lab', title: 'Lab: virtualize 100,000 rows', minutes: 75 },
    ],
  },
  {
    id: '05',
    title: 'APIs & Real-time',
    base: '/modules/05-apis-realtime/',
    summary: 'Contracts, BFFs and gateways, and pushing updates to 100,000 open tabs.',
    lab: '05-realtime-gateway',
    lessons: [
      { slug: 'index', title: 'Module overview', minutes: 3 },
      { slug: '01-api-contracts', title: 'API styles & contracts that evolve', minutes: 22 },
      { slug: '02-bff-gateway', title: 'BFFs, gateways & aggregation', minutes: 18 },
      { slug: '03-realtime-channels', title: 'Choosing a real-time channel', minutes: 18 },
      { slug: '04-realtime-fanout', title: 'Real-time at scale: connections & fan-out', minutes: 24 },
      { slug: 'lab', title: 'Lab: a resumable real-time gateway', minutes: 90 },
    ],
  },
  {
    id: '06',
    title: 'Building Blocks',
    base: '/modules/06-building-blocks/',
    summary: 'Load balancers, caches, queues, object storage, CDNs and search.',
    lab: '06-cache-simulator',
    lessons: [
      { slug: 'index', title: 'Module overview', minutes: 3 },
      { slug: '01-scaling-load-balancing', title: 'Scaling out & load balancing', minutes: 20 },
      { slug: '02-caching', title: 'Caching across the whole stack', minutes: 24 },
      { slug: '03-queues-streams', title: 'Queues, logs & streams', minutes: 22 },
      { slug: '04-blobs-cdn', title: 'Object storage, uploads & CDNs', minutes: 20 },
      { slug: '05-search', title: 'Search & derived data', minutes: 20 },
      { slug: 'lab', title: 'Lab: a cache simulator', minutes: 75 },
    ],
  },
  {
    id: '07',
    title: 'Data at Scale',
    base: '/modules/07-data/',
    summary: 'Choosing databases, modeling for access patterns, replication and sharding.',
    lab: '07-consistent-hashing',
    lessons: [
      { slug: 'index', title: 'Module overview', minutes: 3 },
      { slug: '01-choosing-a-database', title: 'Choosing a database', minutes: 22 },
      { slug: '02-access-patterns', title: 'Modeling for access patterns', minutes: 22 },
      { slug: '03-replication', title: 'Replication & what lag does to your UI', minutes: 20 },
      { slug: '04-partitioning', title: 'Partitioning & sharding', minutes: 24 },
      { slug: 'lab', title: 'Lab: a consistent hash ring', minutes: 75 },
    ],
  },
  {
    id: '08',
    title: 'Distributed Systems Essentials',
    base: '/modules/08-distributed/',
    summary: 'Consistency, time, coordination and getting effects to happen exactly once.',
    lab: '08-quorum',
    lessons: [
      { slug: 'index', title: 'Module overview', minutes: 3 },
      { slug: '01-consistency', title: 'Consistency models, CAP & PACELC', minutes: 24 },
      { slug: '02-time-order-ids', title: 'Time, ordering & IDs', minutes: 22 },
      { slug: '03-coordination', title: 'Consensus, leaders & locks', minutes: 22 },
      { slug: '04-idempotency-sagas', title: 'Idempotency, outbox & sagas', minutes: 24 },
      { slug: 'lab', title: 'Lab: a quorum simulator', minutes: 90 },
    ],
  },
  {
    id: '09',
    title: 'Reliability & Operations',
    base: '/modules/09-reliability/',
    summary: 'SLOs, overload, multi-region and what it all costs.',
    lab: '09-overload',
    lessons: [
      { slug: 'index', title: 'Module overview', minutes: 3 },
      { slug: '01-slos', title: 'SLOs & error budgets', minutes: 20 },
      { slug: '02-failure-overload', title: 'Failure, retries & overload', minutes: 24 },
      { slug: '03-multi-region', title: 'Multi-region & disaster recovery', minutes: 22 },
      { slug: '04-observability-cost', title: 'Observability & cost as design inputs', minutes: 20 },
      { slug: 'lab', title: 'Lab: cause and cure a retry storm', minutes: 90 },
    ],
  },
  {
    id: '10',
    title: 'Security & Privacy by Design',
    base: '/modules/10-security/',
    summary: 'Threat modeling, auth architecture, multi-tenancy and privacy.',
    lab: '10-authorization',
    lessons: [
      { slug: 'index', title: 'Module overview', minutes: 3 },
      { slug: '01-threat-modeling', title: 'Threat modeling a web system', minutes: 20 },
      { slug: '02-auth-architecture', title: 'Auth architecture for web apps', minutes: 24 },
      { slug: '03-authorization-tenancy', title: 'Authorization & multi-tenancy', minutes: 22 },
      { slug: '04-privacy-abuse', title: 'Privacy, deletion & abuse', minutes: 18 },
      { slug: 'lab', title: 'Lab: relationship-based authorization', minutes: 75 },
    ],
  },
  {
    id: '11',
    title: 'Case Studies: Frontend',
    base: '/modules/11-frontend-cases/',
    summary: 'Autocomplete, news feed, chat, collaborative editor and a live dashboard.',
    lab: '11-autocomplete',
    lessons: [
      { slug: 'index', title: 'Module overview', minutes: 3 },
      { slug: '01-autocomplete', title: 'Design an autocomplete', minutes: 25 },
      { slug: '02-feed-ui', title: 'Design a news feed UI', minutes: 28 },
      { slug: '03-chat-client', title: 'Design a chat client', minutes: 28 },
      { slug: '04-collaborative-editor', title: 'Design a collaborative editor', minutes: 30 },
      { slug: '05-live-dashboard', title: 'Design a live analytics dashboard', minutes: 28 },
      { slug: 'lab', title: 'Lab: production-grade autocomplete', minutes: 90 },
    ],
  },
  {
    id: '12',
    title: 'Case Studies: Full Stack',
    base: '/modules/12-fullstack-cases/',
    summary: 'URL shortener, feed, chat, notifications, ticketing and video, end to end.',
    lab: '12-feed-fanout',
    lessons: [
      { slug: 'index', title: 'Module overview', minutes: 3 },
      { slug: '01-url-shortener', title: 'Design a URL shortener', minutes: 25 },
      { slug: '02-news-feed', title: 'Design a news feed backend', minutes: 28 },
      { slug: '03-chat-backend', title: 'Design a chat backend', minutes: 28 },
      { slug: '04-notifications', title: 'Design a notification system', minutes: 25 },
      { slug: '05-ticket-booking', title: 'Design ticket booking', minutes: 28 },
      { slug: '06-video-streaming', title: 'Design video streaming', minutes: 28 },
      { slug: 'lab', title: 'Lab: push, pull & hybrid feed fan-out', minutes: 90 },
    ],
  },
  {
    id: '13',
    title: 'Designing AI Features',
    base: '/modules/13-ai-systems/',
    summary: 'Token streaming, retrieval, agents, and keeping cost and risk bounded.',
    lab: '13-llm-gateway',
    lessons: [
      { slug: 'index', title: 'Module overview', minutes: 3 },
      { slug: '01-streaming-chat', title: 'Streaming AI into the UI', minutes: 24 },
      { slug: '02-rag', title: 'Retrieval-augmented generation', minutes: 24 },
      { slug: '03-agents-tools', title: 'Tools, agents & long-running work', minutes: 22 },
      { slug: '04-cost-quality-safety', title: 'Cost, quality & safety', minutes: 22 },
      { slug: 'lab', title: 'Lab: a streaming model gateway', minutes: 90 },
    ],
  },
  {
    id: '14',
    title: 'Interviews & Design Reviews',
    base: '/modules/14-interviews-reviews/',
    summary: 'Performing in the interview, leading reviews, and evolving live systems.',
    lab: '14-design-drills',
    lessons: [
      { slug: 'index', title: 'Module overview', minutes: 3 },
      { slug: '01-the-interview', title: 'The 45-minute interview', minutes: 22 },
      { slug: '02-deep-dives', title: 'Deep dives & defending trade-offs', minutes: 20 },
      { slug: '03-design-reviews', title: 'Design docs & reviews at work', minutes: 20 },
      { slug: '04-evolving-systems', title: 'Evolving a live system', minutes: 22 },
      { slug: 'lab', title: 'Lab: timed design drills', minutes: 120 },
    ],
  },
  {
    id: '15',
    title: 'Capstone: Corkboard',
    base: '/modules/15-capstone/',
    summary: 'Design, build, load and defend a real-time collaborative board.',
    lab: '15-corkboard',
    lessons: [
      { slug: 'index', title: 'Capstone overview', minutes: 5 },
      { slug: '01-design', title: 'The design document', minutes: 30 },
      { slug: '02-build', title: 'Build guide (milestones)', minutes: 30 },
      { slug: '03-evolve', title: 'Load it, break it, scale it 10×', minutes: 25 },
    ],
  },
]

export const reference = {
  title: 'Reference',
  base: '/reference/',
  pages: [
    { slug: 'index', title: 'Reference home' },
    { slug: 'decision-guides', title: 'Decision guides' },
    { slug: 'cheatsheets', title: 'Cheat sheets & numbers' },
    { slug: 'glossary', title: 'Glossary' },
    { slug: 'resources', title: 'Further resources' },
  ],
}

export function lessonPath(m: Module, l: Lesson): string {
  return l.slug === 'index' ? m.base : `${m.base}${l.slug}`
}

export const allLessons = modules.flatMap((m) =>
  m.lessons.map((l) => ({ module: m, lesson: l, path: lessonPath(m, l) })),
)
