// The durable half of the outbox: unsent ops in IndexedDB, so they survive a crash, a reload or a flight.
// Scoped by user AND board: after someone else signs in on this machine, your ops must not go out as theirs.
const WEEK = 7 * 24 * 60 * 60 * 1000

const promisify = (request) =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })

export async function openOutbox(scope) {
  let db
  try {
    const open = indexedDB.open('corkboard', 1)
    open.onupgradeneeded = () => {
      open.result.createObjectStore('outbox', { keyPath: 'id' }).createIndex('scope', 'scope')
    }
    db = await promisify(open)
  } catch {
    // Private mode or a full disk: keep working from memory, and tell the user.
    return { durable: false, ops: [], expired: 0, put() {}, remove() {} }
  }
  const store = (mode) => db.transaction('outbox', mode).objectStore('outbox')
  const records = await promisify(store('readonly').index('scope').getAll(scope))
  records.sort((a, b) => a.order - b.order)
  const fresh = records.filter((r) => Date.now() - r.createdAt < WEEK)

  let next = (records.at(-1)?.order ?? 0) + 1
  const orders = new Map(fresh.map((r) => [r.id, r.order]))
  // IndexedDB runs overlapping read-write transactions in creation order, so put-then-remove is safe.
  const remove = (ids) => {
    const target = store('readwrite')
    for (const id of ids) {
      orders.delete(id)
      target.delete(id)
    }
  }
  remove(records.filter((r) => !fresh.includes(r)).map((r) => r.id))

  return {
    durable: true,
    ops: fresh.map((r) => r.op),
    expired: records.length - fresh.length,
    put(op) {
      if (!orders.has(op.id)) orders.set(op.id, next++) // a merged op keeps its place in the line
      store('readwrite').put({ id: op.id, scope, order: orders.get(op.id), createdAt: Date.now(), op })
    },
    remove,
  }
}
