import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const { buildAzurePoolConfig } = await import('../src/db.js')

test('Issue #461：Azure pool 參數明確化（max/min/idle/timeout）', () => {
  const config = buildAzurePoolConfig(
    'Server=tcp:example.database.windows.net,1433;Database=example;User Id=user;Password=placeholder;Encrypt=true',
  )
  assert.equal(config.pool?.max, 10)
  assert.equal(config.pool?.min, 2)
  assert.equal(config.pool?.idleTimeoutMillis, 30_000)
  assert.equal(config.connectionTimeout, 15_000)
  assert.equal(config.requestTimeout, 30_000)
})

test('Issue #461：schema 初始化每程序只跑一次，重連跳過 DDL', () => {
  const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'db.ts'), 'utf8')
  assert.match(src, /let _azureSchemaInitialized = false/)
  assert.match(src, /if \(_azureSchemaInitialized\) return _pool/)
  assert.match(src, /_azureSchemaInitialized = true/)
  // pool 建立必須走 buildAzurePoolConfig，不再用預設參數的 sql.connect(url)
  assert.match(src, /new sql\.ConnectionPool\(buildAzurePoolConfig\(DATABASE_URL\)\)/)
  assert.doesNotMatch(src, /sql\.connect\(DATABASE_URL\)/)
})
