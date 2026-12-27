# A taxonomy of state

> After this lesson you can assign every piece of client state an owner, a lifetime, a source of truth and a sync rule, and
> trace a class of bugs back to state that lives in the wrong bucket.

## Why it matters

A filter panel stores its values in a global store. Then the tickets arrive: "I sent my colleague the link and she sees
something else." "Back takes me to the previous page, not the previous filter." "I opened two tabs and they fight."
Three bugs, one cause: the filter is **URL state** that somebody stored as shared client state.

A store can hold anything, so it says nothing about what *should* be in it. Ask first: **if two copies disagree, which one is
right?** The answer differs for a list of orders, an open menu and a half-written comment, and it dictates where each lives.

## Seven buckets

Classify by who **owns** the value, how long it **lives**, where the **truth** is, and what rule keeps copies in **sync**.

| Bucket | Example | Source of truth | Lifetime | Sync rule |
| --- | --- | --- | --- | --- |
| **Server cache** | Orders, notes, the current user | The server | Until stale or evicted | Revalidate, invalidate, or push |
| **URL** | Filters, tab, selected item, time range | The address bar | A history entry; shareable | Read it from the router, never copy it |
| **Local UI** | Open menu, hover, active tab in a card | The component | Until unmount | None |
| **Form / draft** | Edited but unsaved text | The user | Until saved or discarded | Fork from the server value, merge on save |
| **Session** | Who am I, roles, feature flags | The server (cookie session) | Until logout or expiry | Refetch on focus and on 401 |
| **Shared client** | Player position, a multi-step wizard, selection across panes | The tab | Until reload | A store with selectors |
| **Device-persisted** | Theme, column widths, an outbox | The device, or the server if it roams | Until cleared, **or evicted** | Versioned schema; storage events |

Work from the top. In most apps, once server cache, URL and local UI have taken their share, the "global store" holds
a handful of values.

A **draft** is a *fork*, not a cache: from the first keystroke the user owns it, and an incoming
server update must not overwrite it. **Session** state on the client is only a hint for rendering: `user.role === 'admin'`
decides whether to show a button, the server decides whether the request is allowed
([authorization](/modules/10-security/03-authorization-tenancy)).

## Derived state: store less

Every value computed from others and stored anyway is a cache without invalidation. If you could delete the field and
recompute it, do not store it.

```ts
// Three fields that can contradict each other
interface Bad { items: Item[]; selectedItem: Item | null; selectedCount: number }

// One fact each, everything else computed
interface Good { items: Record<string, Item>; selectedIds: ReadonlySet<string> }
const selected = (s: Good) => [...s.selectedIds].flatMap((id) => s.items[id] ?? [])
```

`selectedItem` is the classic: a copy of a server entity. The list refetches, the copy does not, and the detail pane shows
the old price. Store the **id** and look up the entity. If it is gone, the UI is forced to handle a case it would otherwise
have hidden.

Memoize a derivation when a profile says it is expensive. Keyed by its inputs, it cannot be stale.

## Wrong-bucket bugs

When a state bug comes back, look at the bucket first.

| Symptom | What happened | Move it to |
| --- | --- | --- |
| Shared link shows something else; Back skips a step | URL state in a store | The URL |
| Old data after a mutation on another screen | Server cache in a store, copied once | A server cache with keys |
| Text disappears while typing, after a background refetch | Draft bound directly to the cache | A forked draft |
| Previous user's data after logout | Cache outlives the session | A cache keyed by, or cleared with, the session |
| Two tabs overwrite each other's settings | Device state treated as tab state | Device storage with change events |

The logout row is a security bug. In-memory caches, IndexedDB and service worker caches all survive a "log out" that only
clears the cookie. Put the user id in the key or database name, and delete on logout.

::: tip 🌉 Frontend bridge
The server-side version of this lesson is called **system of record vs derived data**: one store holds the truth, and search indexes, caches and
read models are rebuilt from it ([search & derived data](/modules/06-building-blocks/05-search)). A React selector over
normalized entities and an Elasticsearch index over PostgreSQL are the same idea at different scales.
:::

## Make impossible states impossible

Four booleans describe sixteen states, and a checkout has about five. The other eleven are bugs waiting for the right timing:
`isLoading && isError`, `isSubmitting` while the dialog is closed.

```ts
type Checkout =
  | { step: 'editing'; form: Form; error?: string }
  | { step: 'submitting'; form: Form; key: string }      // the idempotency key exists only here
  | { step: 'unknown'; form: Form; key: string }         // timeout: we do not know if it went through
  | { step: 'done'; orderId: string }

function onTimeout(s: Checkout): Checkout {
  return s.step === 'submitting' ? { step: 'unknown', form: s.form, key: s.key } : s
}
```

The union forces the question a boolean hides: what happens after a timeout? Not "error", because the order may exist.
`unknown` needs its own UI ("checking your order") and must retry with the *same* key.

Use an explicit machine when events can arrive in an order you did not plan: uploads, payments, media players, comboboxes (the
[module 11 lab](/modules/11-frontend-cases/lab) is one), connection status. A union and a reducer are enough for most.
Reach for a statechart library when you need nested or parallel states. Do not model an
accordion as a machine.

## Several tabs, one user

Tabs share cookies, storage and the service worker, but not memory. One user runs several replicas on one device.

| Need | Tool | Note |
| --- | --- | --- |
| Tell other tabs something happened | `BroadcastChannel` | Fire and forget; a frozen tab may process it late |
| React to a changed setting | `storage` event | Fires only in the *other* tabs |
| Only one tab may do this | Web Locks (`navigator.locks`) | Released when the tab dies |
| One connection for all tabs | Leader through Web Locks, or a `SharedWorker` | `SharedWorker` works in all major engines only since May 2026, when Chrome on Android added it |
| Shared durable data | IndexedDB | Transactions span tabs, change notifications do not |

What to sync is a product decision. Logout: always, at once. Theme: yes. Entities: broadcast "order 42 changed" and let each tab
invalidate, rather than sending the data. Filters and drafts: normally no, because people open two tabs to look at two
different things.

<ArchDiagram
  title="Where each piece of state lives"
  :nodes="[
    { id: 'url', label: 'URL', icon: '🔗', col: 1, row: 1, kind: 'client', note: 'Filters, selection, time range. Shareable, and Back works for free.' },
    { id: 'ui', label: 'Components', icon: '🧩', col: 2.5, row: 1, kind: 'client', note: 'Local UI state and drafts. They own very little.' },
    { id: 'store', label: 'Client store', icon: '🗃️', col: 4, row: 1, kind: 'client', at: 3, note: 'Only what is shared, owned by the tab and not in the URL. Usually small.' },
    { id: 'cache', label: 'Server cache', icon: '🧠', col: 2.5, row: 2.2, kind: 'data', at: 2, note: 'A replica with keys, staleness and invalidation. Never the source of truth.' },
    { id: 'idb', label: 'IndexedDB', icon: '💾', col: 4, row: 2.2, kind: 'data', at: 3, note: 'Drafts, outbox and preferences that must survive a reload.' },
    { id: 'api', label: 'API', icon: '🖥️', col: 2.5, row: 3.4, kind: 'service', note: 'The system of record, except for device settings and unsaved drafts.' },
  ]"
  :edges="[
    { from: 'url', to: 'ui', label: 'params', both: true },
    { from: 'ui', to: 'api', label: 'fetch', until: 1 },
    { from: 'ui', to: 'cache', label: 'read by key', at: 2 },
    { from: 'cache', to: 'api', label: 'revalidate', at: 2 },
    { from: 'ui', to: 'store', label: 'select', at: 3 },
    { from: 'store', to: 'idb', label: 'persist', kind: 'async', at: 3 },
  ]"
  :stages="[
    { title: 'URL and components', say: 'Many screens need nothing else.' },
    { title: 'Add a server cache', say: 'When several components read the same data, or it must stay fresh, give it keys and a staleness rule.' },
    { title: 'Add a store and storage', say: 'Only for what the tab itself owns and what must survive a reload. Each brings its own sync rule.' },
  ]"
/>

::: info 📌 Corkboard
| State | Bucket |
| --- | --- |
| Notes on the board | Server cache, as a normalized replica at a known `seq` |
| Open board, zoomed note | URL: `/boards/:id?note=…` |
| Text being typed into a note | Draft, until it becomes an op |
| Ops not yet acknowledged | Device-persisted: an IndexedDB outbox, up to 7 days offline |
| Selection, active tool | Shared client |
| Other people's cursors | Shared client, ephemeral, never stored anywhere |
| Role on this board | Session, refreshed on reconnect; the server enforces it |

Ops and notes are separate on purpose: an unacknowledged op belongs to this device, a note belongs to the server.
[Lesson 3](/modules/03-client-data/03-optimistic-ui) builds the UI from the two.
:::

## Choosing

Ask in this order and stop at the first yes.

| Question | Bucket | Avoid it when |
| --- | --- | --- |
| Can it be computed from other state? | Derived | Never store it; memoize if slow |
| Does the server hold the truth? | Server cache | The user has started editing: fork a draft |
| Should a link or Back restore it? | URL | It is secret, large, or changes many times a second |
| Is it being edited and not saved? | Draft | The field saves immediately, like a toggle |
| Must it survive a reload on this device? | Device-persisted | Losing it would be a disaster: send it to the server |
| Do distant components need it? | Shared client | Two siblings need it: lift it up |
| Otherwise | Local UI | |

## ▶ Walkthrough

<SequencePlayer
  title="A background refetch meets an open form"
  :actors="[
    { id: 'form', label: 'Form', icon: '📝' },
    { id: 'cache', label: 'Server cache', icon: '🧠' },
    { id: 'api', label: 'API', icon: '🖥️' },
  ]"
  :steps="[
    { from: 'form', to: 'cache', label: 'read customer 42', say: 'The form opens and reads the customer from the cache.' },
    { from: 'cache', to: 'form', label: 'fields, version 7', kind: 'res', say: 'It copies the fields and remembers version seven. This is now a draft: the user owns it, and types a new phone number.' },
    { from: 'cache', to: 'api', label: 'GET /customers/42', say: 'The window regains focus and the cache revalidates, as it should.' },
    { from: 'api', to: 'cache', label: 'version 8: new address', kind: 'res', say: 'A colleague has changed the address in the meantime.' },
    { label: 'draft untouched, form shows a hint', over: ['form', 'cache'], say: 'A form bound directly to the cache would now lose the typed phone number. This one keeps it.' },
    { from: 'form', to: 'api', label: 'PATCH phone, If-Match: 7', say: 'The form sends only the changed field, and the version it started from.' },
    { from: 'api', to: 'form', label: '412 Precondition Failed', kind: 'error', say: 'The record is newer. Nothing has been overwritten.' },
    { from: 'form', to: 'api', label: 'PATCH phone, If-Match: 8', say: 'Address and phone do not overlap, so the client can rebase the draft on version eight without asking, and send the edit again.' },
    { from: 'api', to: 'cache', label: 'version 9', kind: 'res', say: 'Both changes survive, and the draft is thrown away.' },
  ]"
/>

## Common pitfalls

::: warning Syncing buckets with effects
An effect that copies the URL into the store, and one that copies it back, is a loop with a one-render delay.
Pick one owner and derive from it.
:::

::: warning Treating browser storage as a database you control
Private mode, quota pressure, "clear site data" and Safari's removal of script-written storage after seven days of browser use without
interaction with the site all delete it. Whatever only exists there is lost eventually. Details in
[lesson 4](/modules/03-client-data/04-offline-sync).
:::

::: warning Personal data in the URL
URLs end up in history, server logs, analytics and `Referer` headers. A search filter is fine. An e-mail address or a
token is not: reference it by an opaque id.
:::

## Quiz

<Quiz :questions="[
  { q: 'A dashboard has a date range picker. Users complain that shared links open with the default range. Where should the range live?', options: ['In a global store, persisted to <code>localStorage</code>', 'In the URL, with components reading it from the router', 'In the server cache, keyed by user', 'In the picker, with an effect that updates the URL'], answer: 1, explain: 'A link must restore it, so the URL is the owner. A mirroring effect creates a second owner.' },
  { q: 'A detail pane keeps showing an old price after the list has refetched. What is the likely design error?', options: ['The refetch interval is too long', 'The list is not virtualized', 'The pane stores a copy of the selected entity instead of its id', 'The API does not send an ETag'], answer: 2, explain: 'The copy was taken on click and nothing updates it.' },
  { q: 'A payment request times out. Which state should the UI move to?', options: ['An unknown state that checks or retries with the same idempotency key', 'The error state, with a button that submits the form again', 'The editing state, keeping what the user typed', 'The done state, since most payments succeed'], answer: 0, explain: 'A timeout says nothing about the outcome. A fresh submit may charge twice; the same key cannot.' },
  { q: 'Which of these should be synchronized between two tabs of the same user?', options: ['The unsaved draft of a comment', 'The filter of a table', 'The scroll position of a list', 'The fact that the user has logged out'], answer: 3, explain: 'Logging out must end every tab at once.' },
]" />

## Key takeaways

- Classify state by **owner, lifetime, source of truth and sync rule** before choosing a library.
- Store ids, not copies. Store facts, and derive the rest.
- A **draft is a fork**: background updates never overwrite it, and saving is a merge.
- Use a discriminated union or a machine when timing can produce states you did not plan, and give "we do not know" its own state.
- Tabs are separate replicas. Always synchronize logout, and decide about the rest.
