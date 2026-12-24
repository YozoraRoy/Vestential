import test, { mock } from 'node:test'
import assert from 'node:assert/strict'

// #203：baseUrl 空字串不得傳給 createGoogleGenerativeAI（避免 Failed to parse URL）。
// 本檔原為 vitest 寫法，但 ai-engine test script 是 tsx --test（node:test），
// vitest 的 vi.mock 在 node runner 下必失敗，改用 node:test mock.module。

const createCalls: unknown[] = []

mock.module('@ai-sdk/google', {
  cache: false,
  exports: {
    createGoogleGenerativeAI: (arg: unknown) => {
      createCalls.push(arg)
      return (model: string) => ({ model })
    },
  },
})

mock.module('ai', {
  cache: false,
  exports: {
    generateText: async () => ({
      text: 'ok',
      usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
    }),
    generateObject: async () => ({}),
  },
})

const { GoogleClient } = await import('../src/llm/google-client.js')

test('baseUrl 為空字串時不得傳 baseURL', async () => {
  createCalls.length = 0
  const client = new GoogleClient({
    provider: 'google',
    model: 'gemini-2.5-flash',
    apiKey: 'test-key',
    baseUrl: '',
  } as never)
  await client.generate('sys', 'user')
  assert.equal(createCalls.length, 1)
  assert.deepEqual(createCalls[0], { apiKey: 'test-key' })
})

test('baseUrl 有合法值時正確傳遞 baseURL', async () => {
  createCalls.length = 0
  const client = new GoogleClient({
    provider: 'google',
    model: 'gemini-2.5-flash',
    apiKey: 'test-key',
    baseUrl: 'https://custom-proxy.example/v1beta',
  } as never)
  await client.generate('sys', 'user')
  assert.deepEqual(createCalls[0], {
    apiKey: 'test-key',
    baseURL: 'https://custom-proxy.example/v1beta',
  })
})
