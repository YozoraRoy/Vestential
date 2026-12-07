import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { rmSync, existsSync } from 'node:fs'

const tmpDb = join(tmpdir(), `recognition-events-test-${process.pid}.db`)
process.env.DATABASE_PATH = tmpDb
delete process.env.DATABASE_URL

const { migrate, logRecognitionEvent, getRecognitionEventStats, closeDb } = await import('../src/db.js')

after(() => {
  closeDb()
  for (const f of [tmpDb, `${tmpDb}-wal`, `${tmpDb}-shm`]) {
    if (existsSync(f)) rmSync(f, { force: true })
  }
  delete process.env.DATABASE_PATH
})

test('logRecognitionEvent & getRecognitionEventStats｜Issue #333 成功率與路徑分布聚合', async () => {
  await migrate()

  await logRecognitionEvent({
    userId: 101,
    method: 'vision',
    usedFallback: false,
    positionsCount: 5,
    durationMs: 1200,
    outcome: 'success',
  })
  await logRecognitionEvent({
    userId: 101,
    method: 'vision',
    usedFallback: false,
    positionsCount: 0,
    durationMs: 900,
    outcome: 'empty',
  })
  await logRecognitionEvent({
    userId: 102,
    method: 'ocr',
    usedFallback: true,
    positionsCount: 3,
    durationMs: 3100,
    outcome: 'success',
  })
  await logRecognitionEvent({
    userId: 103,
    method: 'ocr',
    usedFallback: true,
    positionsCount: 0,
    durationMs: 2800,
    outcome: 'error',
    errorClass: 'zod_or_json_invalid',
  })

  const stats = await getRecognitionEventStats({ sinceDays: 7 })
  assert.equal(stats.total, 4)
  assert.equal(stats.success, 2)
  assert.equal(stats.empty, 1)
  assert.equal(stats.error, 1)
  assert.equal(stats.successRate, 0.5)
  assert.equal(stats.emptyRate, 0.25)
  assert.equal(stats.errorRate, 0.25)
  assert.equal(stats.fallbackRate, 0.5)
  assert.equal(stats.avgDurationMs, 2000)

  const vision = stats.byMethod.find((m) => m.method === 'vision')
  assert.ok(vision)
  assert.equal(vision.total, 2)
  assert.equal(vision.success, 1)
  assert.equal(vision.empty, 1)
  assert.equal(vision.successRate, 0.5)
  assert.equal(vision.shareRate, 0.5)

  const ocr = stats.byMethod.find((m) => m.method === 'ocr')
  assert.ok(ocr)
  assert.equal(ocr.total, 2)
  assert.equal(ocr.success, 1)
  assert.equal(ocr.error, 1)
  assert.equal(ocr.successRate, 0.5)
  assert.equal(ocr.shareRate, 0.5)
})
