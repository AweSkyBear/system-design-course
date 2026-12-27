import { frontendDrills } from './drills-frontend.ts'
import { fullStackDrills } from './drills-full-stack.ts'
import type { Drill } from './types.ts'

export const drills: Drill[] = [...frontendDrills, ...fullStackDrills]

export function findDrill(id: string | undefined): Drill {
  const found = drills.find((d) => d.id === id)
  if (!found) throw new Error(`Unknown drill "${id ?? ''}". Run without arguments to list them.`)
  return found
}
