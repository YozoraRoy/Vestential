import { describe, expect, it } from 'vitest'

import { CHANGELOG_ENTRIES } from './changelog'

// 節慶類（主題、燈飾、橫幅）不算功能，一律不進更新日誌
// （2026-12-24 Roy 指示）。此守衛避免日後節慶施工又加回條目。
const FESTIVAL_PATTERN =
  /christmas|festival|聖誕|節慶|燈飾|中秋|農曆新年|新年主題|クリスマス/i

describe('changelog entries', () => {
  it('contains no festival entries', () => {
    for (const entry of CHANGELOG_ENTRIES) {
      const text = [
        entry.id,
        entry.title,
        entry.summary,
        ...Object.values(entry.localized ?? {}).flatMap((l) => [l.title, l.summary]),
      ].join(' ')
      expect(text, entry.id).not.toMatch(FESTIVAL_PATTERN)
    }
  })
})
