import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { rmSync, existsSync } from 'node:fs'

const tmpDb = join(tmpdir(), `recognition-events-test-${process.pid}.db`)
process.env.DATABASE_PATH = tmpDb
delete process.env.DATABASE_URL

const {
  migrate,
  logRecognitionEvent,
  getRecognitionEventStats,
  logRecognitionFieldEdit,
  getRecognitionFieldEditStats,
  closeDb,
} = await import('../src/db.js')

after(() => {
  closeDb()
  for (const f of [tmpDb, `${tmpDb}-wal`, `${tmpDb}-shm`]) {
    if (existsSync(f)) rmSync(f, { force: true })
  }
  delete process.env.DATABASE_PATH
})

test('logRecognitionEvent & getRecognitionEventStats｜Issue #333 成功率與路徑分布聚合', async () => {
  await migrate()

  const id1 = await logRecognitionEvent({
    userId: 101,
    method: 'vision',
    usedFallback: false,
    positionsCount: 5,
    durationMs: 1200,
    outcome: 'success',
  })
  assert.equal(typeof id1, 'number')
  assert.ok((id1 ?? 0) > 0)

  await logRecognitionEvent({
    userId: 101,
    method: 'vision',
    usedFallback: false,
    positionsCount: 0,
    durationMs: 900,
    outcome: 'empty',
  })
  const id3 = await logRecognitionEvent({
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

  // Issue #333 選配項：欄位被改率追蹤
  await logRecognitionFieldEdit({
    recognitionEventId: id1,
    userId: 101,
    method: 'vision',
    editedMarket: false,
    editedSymbol: false,
    editedSymbolName: false,
    editedShares: false,
    editedCost: false,
    editedCurrentPrice: false,
    editedAny: false,
  })
  await logRecognitionFieldEdit({
    recognitionEventId: id1,
    userId: 101,
    method: 'vision',
    editedMarket: false,
    editedSymbol: false,
    editedSymbolName: false,
    editedShares: true,
    editedCost: false,
    editedCurrentPrice: false,
    editedAny: true,
  })
  await logRecognitionFieldEdit({
    recognitionEventId: id3,
    userId: 102,
    method: 'ocr',
    editedMarket: false,
    editedSymbol: true,
    editedSymbolName: true,
    editedShares: false,
    editedCost: true,
    editedCurrentPrice: false,
    editedAny: true,
  })
  await logRecognitionFieldEdit({
    recognitionEventId: id3,
    userId: 102,
    method: 'ocr',
    editedMarket: false,
    editedSymbol: false,
    editedSymbolName: false,
    editedShares: false,
    editedCost: false,
    editedCurrentPrice: false,
    editedAny: false,
  })

  const editStats = await getRecognitionFieldEditStats({ sinceDays: 7 })
  assert.equal(editStats.total, 4)
  assert.equal(editStats.anyEdited, 2)
  assert.equal(editStats.anyEditedRate, 0.5)
  assert.equal(editStats.fieldRates.symbol, 0.25)
  assert.equal(editStats.fieldRates.symbolName, 0.25)
  assert.equal(editStats.fieldRates.shares, 0.25)
  assert.equal(editStats.fieldRates.cost, 0.25)
  assert.equal(editStats.fieldRates.market, 0)
  assert.equal(editStats.fieldRates.currentPrice, 0)

  const editOcr = editStats.byMethod.find((m) => m.method === 'ocr')
  assert.ok(editOcr)
  assert.equal(editOcr.total, 2)
  assert.equal(editOcr.anyEditedRate, 0.5)
  assert.equal(editOcr.symbolNameRate, 0.5)
})
