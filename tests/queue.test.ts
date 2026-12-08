import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout } from 'node:timers/promises'
import { runPool } from '../src/main/queue.ts'

test('processes 38 repositories within the configured limit and serializes shared worktrees', async () => {
  const jobs = Array.from({ length: 38 }, (_, index) => ({ index, repository: Math.floor(index / 2) }))
  for (const limit of [1, 5, 10, 16]) {
    const active = new Set<number>()
    const completed = new Set<number>()
    let peak = 0
    const pending = await runPool(jobs, limit, (job) => String(job.repository), async (job) => {
      assert(!active.has(job.repository), 'shared Git metadata must be locked')
      active.add(job.repository)
      peak = Math.max(peak, active.size)
      await setTimeout(3)
      active.delete(job.repository)
      completed.add(job.index)
    })
    assert.equal(peak, limit)
    assert.equal(completed.size, 38)
    assert.deepEqual(pending, [])
  }
})

test('lets active work finish and returns pending jobs on cancel', async () => {
  const completed: number[] = []
  let cancelled = false
  const pending = await runPool([1, 2, 3, 4, 5], 2, String, async (item) => {
    await setTimeout(item === 1 ? 3 : 15)
    completed.push(item)
    cancelled = true
  }, () => cancelled)
  assert.deepEqual(completed, [1, 2])
  assert.deepEqual(pending, [3, 4, 5])
})
