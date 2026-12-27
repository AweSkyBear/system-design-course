/** Minimal binary min-heap, used as the queue of future events. */
export class MinHeap<T> {
  readonly #items: { at: number; value: T }[] = []

  get size(): number {
    return this.#items.length
  }

  peekTime(): number {
    return this.#items[0]?.at ?? Infinity
  }

  push(at: number, value: T): void {
    const a = this.#items
    let i = a.push({ at, value }) - 1
    while (i > 0) {
      const parent = (i - 1) >> 1
      if (a[parent]!.at <= a[i]!.at) break
      ;[a[parent], a[i]] = [a[i]!, a[parent]!]
      i = parent
    }
  }

  pop(): { at: number; value: T } | undefined {
    const a = this.#items
    const top = a[0]
    const last = a.pop()
    if (a.length && last) {
      a[0] = last
      let i = 0
      for (;;) {
        const left = 2 * i + 1
        if (left >= a.length) break
        const child = left + 1 < a.length && a[left + 1]!.at < a[left]!.at ? left + 1 : left
        if (a[i]!.at <= a[child]!.at) break
        ;[a[i], a[child]] = [a[child]!, a[i]!]
        i = child
      }
    }
    return top
  }
}
