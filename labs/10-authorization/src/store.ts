/**
 * Relation tuples: `board:1#editor@user:ana` reads "ana is an editor of board 1".
 * The subject is a user (`user:ana`), everyone (`user:*`), another object (`workspace:acme`, for
 * `parent`), or a userset (`group:design#member` = all members of that group).
 */
export interface Tuple {
  object: string
  relation: string
  subject: string
}

export function parseTuple(text: string): Tuple {
  const m = /^([a-z]+:[\w-]+)#([a-z]+)@([a-z]+:(?:[\w-]+(?:#[a-z]+)?|\*))$/.exec(text)
  if (!m) throw new Error(`Invalid tuple: ${text}`)
  return { object: m[1]!, relation: m[2]!, subject: m[3]! }
}

export const formatTuple = (t: Tuple): string => `${t.object}#${t.relation}@${t.subject}`

export class TupleStore {
  /** `object#relation` → subjects */
  private readonly index = new Map<string, Set<string>>()
  private readonly objects = new Set<string>()
  /** Goes up by one with every change. This number is our consistency token. */
  revision = 0
  /** Range reads served, so that the lab can show what a check costs. */
  reads = 0

  /** Returns the revision that contains the change. */
  write(text: string): number {
    const t = parseTuple(text)
    const key = `${t.object}#${t.relation}`
    const subjects = this.index.get(key) ?? new Set<string>()
    subjects.add(t.subject)
    this.index.set(key, subjects)
    this.objects.add(t.object)
    return ++this.revision
  }

  delete(text: string): number {
    const t = parseTuple(text)
    this.index.get(`${t.object}#${t.relation}`)?.delete(t.subject)
    return ++this.revision
  }

  subjects(object: string, relation: string): string[] {
    this.reads++
    return [...(this.index.get(`${object}#${relation}`) ?? [])]
  }

  objectsOfType(type: string): string[] {
    return [...this.objects].filter((o) => o.startsWith(`${type}:`)).sort()
  }
}
