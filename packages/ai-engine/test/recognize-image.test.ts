import test from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { RecognizeImageError, classifyRecognizeError, preprocessImageForOcr } from '../src/recognize-image.js'

test('RecognizeImageError｜攜帶失敗路徑與錯誤分類 metadata', () => {
  const err = new RecognizeImageError('欄位不完整', {
    method: 'ocr',
    usedFallback: true,
    errorClass: 'zod_or_json_invalid',
  })
  assert.equal(err.name, 'RecognizeImageError')
  assert.equal(err.method, 'ocr')
  assert.equal(err.usedFallback, true)
  assert.equal(err.errorClass, 'zod_or_json_invalid')
})

test('classifyRecognizeError｜正確區分 TPM / OCR 空結果 / JSON 格式 / 一般 LLM 錯誤', () => {
  assert.equal(classifyRecognizeError(new Error('413 Request too large for TPM')), 'tpm_rate_limit')
  assert.equal(classifyRecognizeError(new Error('OCR 無法讀取圖片文字，請換一張')), 'ocr_empty')
  assert.equal(classifyRecognizeError(new Error('AI 辨識結果欄位不完整')), 'zod_or_json_invalid')
  assert.equal(classifyRecognizeError(new Error('Request timed out after 30s')), 'timeout')
  assert.equal(classifyRecognizeError(new Error('upstream 502 bad gateway')), 'llm_error')
})

test('preprocessImageForOcr｜深色背景自動反相、淺色背景維持正向且輸出 PNG', async () => {
  const darkPng = await sharp({
    create: { width: 120, height: 60, channels: 3, background: { r: 18, g: 22, b: 31 } },
  }).png().toBuffer()
  const lightPng = await sharp({
    create: { width: 120, height: 60, channels: 3, background: { r: 245, g: 247, b: 250 } },
  }).png().toBuffer()

  const darkRes = await preprocessImageForOcr(darkPng)
  assert.equal(darkRes.inverted, true)
  assert.equal((await sharp(darkRes.buffer).metadata()).format, 'png')

  const lightRes = await preprocessImageForOcr(lightPng)
  assert.equal(lightRes.inverted, false)
  assert.equal((await sharp(lightRes.buffer).metadata()).format, 'png')
})
