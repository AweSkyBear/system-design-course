import { TupleStore } from './store.ts'

/** The world every scenario starts from. */
export const TUPLES = [
  'workspace:acme#admin@user:ana',
  'workspace:acme#member@user:cleo',
  'group:design#member@user:bo',
  'group:design#member@group:contractors#member', // groups can contain groups
  'group:contractors#member@user:dan',

  'board:roadmap#parent@workspace:acme',
  'board:roadmap#owner@user:cleo',
  'board:roadmap#editor@group:design#member',

  'board:salaries#owner@user:ana', // no parent on purpose: the workspace must not see it

  'board:welcome#parent@workspace:acme',
  'board:welcome#viewer@user:*', // public link
]

export function createStore(): TupleStore {
  const store = new TupleStore()
  for (const t of TUPLES) store.write(t)
  store.reads = 0
  return store
}
