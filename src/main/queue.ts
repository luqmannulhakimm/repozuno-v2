// Linked worktrees share refs, so only one job with the same key can be active.
export async function runPool<T>(
  input: readonly T[],
  limit: number,
  key: (item: T) => string,
  run: (item: T) => Promise<void>,
  cancelled: () => boolean = () => false,
): Promise<T[]> {
  const pending = [...input]
  const active = new Map<string, Promise<void>>()
  const errors: unknown[] = []

  while (pending.length || active.size) {
    while (!cancelled() && active.size < Math.max(1, limit)) {
      const index = pending.findIndex((item) => !active.has(key(item)))
      if (index < 0) break
      const [item] = pending.splice(index, 1)
      const id = key(item)
      const job = Promise.resolve().then(() => run(item)).catch((error) => {
        errors.push(error)
      }).finally(() => active.delete(id))
      active.set(id, job)
    }
    if (!active.size) break
    await Promise.race(active.values())
  }

  if (errors.length) throw errors[0]
  return pending
}
