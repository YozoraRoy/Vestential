import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'


test('Issue #461：schema 初始化每程序只跑一次，重連跳過 DDL', () => {
  const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'db.ts'), 'utf8')
  assert.match(src, /let _azureSchemaInitialized = false/)
  assert.match(src, /if \(_azureSchemaInitialized\) return _pool/)
  assert.match(src, /_azureSchemaInitialized = true/)
})
