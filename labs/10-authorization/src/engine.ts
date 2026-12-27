import { corkboard, rulesFor } from './schema.ts'
import type { Schema } from './schema.ts'
import type { TupleStore } from './store.ts'

export interface Decision {
  allowed: boolean
  /** The chain that granted access, from the question to the user. Empty when denied. */
  why: string[]
  /** True when the search stopped at the depth limit: "no" then means "not found in time". */
  truncated: boolean
}

export interface UsersetTree {
  userset: string
  /** direct subjects that are users */
  users: string[]
  children: { via: string; tree: UsersetTree }[]
  /** set when this branch was cut: already expanded above, or too deep */
  cut?: 'cycle' | 'depth'
}

interface Step {
  object: string
  relation: string
  /** how we got here */
  via: string
}

const MAX_DEPTH = 8

export class Engine {
  readonly store: TupleStore
  private readonly schema: Schema

  constructor(store: TupleStore, schema: Schema = corkboard) {
    this.store = store
    this.schema = schema
  }

  /** The usersets that also grant `object#relation`, one step away, and the users granted directly. */
  private step(object: string, relation: string): { users: string[]; next: Step[] } {
    const users: string[] = []
    const next: Step[] = []
    for (const subject of this.store.subjects(object, relation)) {
      const [target, rel] = subject.split('#') as [string, string | undefined]
      if (rel) next.push({ object: target, relation: rel, via: `tuple ${object}#${relation}@${subject}` })
      else users.push(subject)
    }
    for (const rule of rulesFor(this.schema, object, relation)) {
      if (rule.kind === 'computed') {
        next.push({ object, relation: rule.relation, via: `every ${rule.relation} is a ${relation}` })
        continue
      }
      for (const parent of this.store.subjects(object, rule.through)) {
        next.push({
          object: parent,
          relation: rule.relation,
          via: `tuple ${object}#${rule.through}@${parent}, whose ${rule.relation} is a ${relation}`,
        })
      }
    }
    return { users, next }
  }

  /**
   * Is `user` in `object#relation`? A breadth-first search, so the first match is also the
   * shortest explanation, and visiting each userset once is enough to survive cycles.
   */
  check(user: string, relation: string, object: string): Decision {
    interface Node extends Step {
      parent?: Node
      depth: number
    }
    const queue: Node[] = [{ object, relation, via: `${user} ${relation} ${object}?`, depth: 0 }]
    const seen = new Set([`${object}#${relation}`])
    let truncated = false

    for (const node of queue) {
      const { users, next } = this.step(node.object, node.relation)
      const match = users.includes(user) ? user : users.includes('user:*') ? 'user:*' : undefined
      if (match) {
        const why = [`tuple ${node.object}#${node.relation}@${match}`]
        for (let n: Node | undefined = node; n; n = n.parent) why.unshift(n.via)
        return { allowed: true, why, truncated: false }
      }
      for (const s of next) {
        const key = `${s.object}#${s.relation}`
        if (seen.has(key)) continue
        if (node.depth + 1 > MAX_DEPTH) {
          truncated = true // fail closed, and say so
          continue
        }
        seen.add(key)
        queue.push({ ...s, parent: node, depth: node.depth + 1 })
      }
    }
    return { allowed: false, why: [], truncated }
  }

  /** The full tree of who has `relation` on `object`, and through what. For admin screens and audits. */
  expand(object: string, relation: string, path: string[] = []): UsersetTree {
    const userset = `${object}#${relation}`
    if (path.includes(userset)) return { userset, users: [], children: [], cut: 'cycle' }
    if (path.length > MAX_DEPTH) return { userset, users: [], children: [], cut: 'depth' }
    const { users, next } = this.step(object, relation)
    return {
      userset,
      users,
      children: next.map((s) => ({ via: s.via, tree: this.expand(s.object, s.relation, [...path, userset]) })),
    }
  }

  /** Simple and correct, but it runs one check per object that exists. Exercise 3 improves it. */
  listObjects(user: string, relation: string, type: string): string[] {
    return this.store.objectsOfType(type).filter((object) => this.check(user, relation, object).allowed)
  }
}

export function usersIn(tree: UsersetTree): string[] {
  return [...new Set([...tree.users, ...tree.children.flatMap((c) => usersIn(c.tree))])].sort()
}
