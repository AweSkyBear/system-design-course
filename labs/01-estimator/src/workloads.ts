import type { Workload } from './model.ts'
import type { Ranges } from './sensitivity.ts'

export interface Scenario {
  id: string
  title: string
  workload: Workload
  /** Where each uncertain input came from. An estimate without this list cannot be reviewed. */
  assumptions: string[]
  /** Plausible low and high value of the inputs we are least sure about. */
  ranges: Ranges
}

const KB = 1_000
const MB = 1_000 * KB

export const scenarios: Scenario[] = [
  {
    id: 'corkboard',
    title: 'Corkboard (real-time shared boards)',
    workload: {
      dau: 1_000_000,
      concurrentShare: 0.1,
      writesPerUserDay: 20,
      readsPerUserDay: 10,
      writeBytes: 200,
      readBytes: 50 * KB,
      recipientsPerWrite: 4,
      connectionsPerUser: 1,
      peakFactor: 5,
      retentionDays: 365,
      copies: 3,
    },
    assumptions: [
      '10% of daily users are connected at the busiest moment (100,000 streams)',
      '5 people online per active board, so each op goes to 4 others',
      'an op is 200 bytes stored; a snapshot of 50 notes is 50 KB',
    ],
    ranges: {
      dau: [500_000, 2_000_000],
      concurrentShare: [0.05, 0.2],
      writesPerUserDay: [10, 60],
      readsPerUserDay: [5, 20],
      writeBytes: [100, 1_000],
      readBytes: [20 * KB, 200 * KB],
      recipientsPerWrite: [2, 10],
      peakFactor: [3, 10],
    },
  },
  {
    id: 'photos',
    title: 'Photo sharing (hypothetical)',
    workload: {
      dau: 10_000_000,
      concurrentShare: 0.05,
      writesPerUserDay: 0.2,
      readsPerUserDay: 100,
      writeBytes: 2 * MB,
      readBytes: 200 * KB,
      recipientsPerWrite: 0,
      connectionsPerUser: 0,
      peakFactor: 3,
      retentionDays: 5 * 365,
      copies: 1.5,
    },
    assumptions: [
      'one user in five uploads a photo per day; everyone views 100',
      '2 MB stored per photo with all its resized variants; 200 KB sent per view',
      'erasure-coded object storage: about 1.5 stored bytes per logical byte',
    ],
    ranges: {
      dau: [5_000_000, 20_000_000],
      writesPerUserDay: [0.05, 1],
      readsPerUserDay: [50, 200],
      writeBytes: [1 * MB, 5 * MB],
      readBytes: [80 * KB, 400 * KB],
      peakFactor: [2, 5],
    },
  },
  {
    id: 'chat',
    title: 'Team chat (hypothetical)',
    workload: {
      dau: 5_000_000,
      concurrentShare: 0.2,
      writesPerUserDay: 40,
      readsPerUserDay: 20,
      writeBytes: 500,
      readBytes: 10 * KB,
      recipientsPerWrite: 3,
      connectionsPerUser: 1,
      peakFactor: 4,
      retentionDays: 365,
      copies: 3,
    },
    assumptions: [
      '20% of daily users are connected at the busiest moment',
      'a message reaches 3 online recipients on average; big channels are a separate problem',
      '500 bytes stored per message with metadata; opening a conversation sends 10 KB',
    ],
    ranges: {
      dau: [2_000_000, 10_000_000],
      concurrentShare: [0.1, 0.5],
      writesPerUserDay: [20, 100],
      readsPerUserDay: [10, 40],
      writeBytes: [300, 1_000],
      recipientsPerWrite: [2, 20],
      peakFactor: [3, 8],
    },
  },
]

export function findScenario(id: string): Scenario {
  const found = scenarios.find((s) => s.id === id)
  if (!found) throw new Error(`Unknown workload "${id}". Try: ${scenarios.map((s) => s.id).join(', ')}`)
  return found
}
