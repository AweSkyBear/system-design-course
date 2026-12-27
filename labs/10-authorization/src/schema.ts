/** How a relation can be satisfied, besides a tuple that grants it directly. */
export type Rule =
  /** the same object, another relation: every editor is also a viewer */
  | { kind: 'computed'; relation: string }
  /** follow `through` to other objects and ask there: members of the parent workspace are viewers */
  | { kind: 'inherited'; through: string; relation: string }

export type Schema = Record<string, Record<string, Rule[]>>

const computed = (relation: string): Rule => ({ kind: 'computed', relation })
const inherited = (through: string, relation: string): Rule => ({ kind: 'inherited', through, relation })

/** Corkboard: owner ⊂ editor ⊂ viewer per board, plus what the parent workspace grants. */
export const corkboard: Schema = {
  group: { member: [] },
  workspace: {
    admin: [],
    member: [computed('admin')],
  },
  board: {
    parent: [],
    owner: [],
    editor: [computed('owner'), inherited('parent', 'admin')],
    viewer: [computed('editor'), inherited('parent', 'member')],
  },
}

export function rulesFor(schema: Schema, object: string, relation: string): Rule[] {
  const type = object.slice(0, object.indexOf(':'))
  const rules = schema[type]?.[relation]
  // A typo in a relation name must be a loud error, not a silent "no" (or, worse, a silent "yes").
  if (!rules) throw new Error(`Unknown relation ${type}#${relation}`)
  return rules
}
