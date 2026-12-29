/**
 * Issue #443：portfolio 所有表格／排行列表共用排序（純函式，可單測）。
 *
 * 語意（全站一致）：
 * - 數值依大小、文字依 zh-Hant（numeric collation，代號 0056 < 2330）、
 *   日期字串（YYYY-MM-DD[ T]…）與 Date 依時間先後。
 * - 空值（null／undefined／NaN／±Infinity／空字串／無效日期）**永遠最後**，
 *   不隨 asc/desc 翻轉——缺值不是 0，也不是最小值。
 * - 穩定排序：同值維持傳入（原）順序；不 mutate 輸入。
 * - 複合欄（如「股數 / 均價」）getter 可回傳陣列，依序逐鍵比較。
 */

export type SortDir = 'asc' | 'desc'
export type SortValue = number | string | Date | null | undefined

const DATE_LIKE = /^\d{4}[-/]\d{1,2}[-/]\d{1,2}([T ].*)?$/

function dateTimeOf(value: SortValue): number | null {
  if (value instanceof Date) {
    const t = value.getTime()
    return Number.isFinite(t) ? t : null
  }
  if (typeof value === 'string' && DATE_LIKE.test(value.trim())) {
    const t = Date.parse(value.trim().replace(/\//g, '-'))
    return Number.isFinite(t) ? t : null
  }
  return null
}

/** 空值判定：null／undefined／非有限數字／空白字串／無效日期（含日期樣式但解析失敗）。 */
export function isMissingSortValue(value: SortValue): boolean {
  if (value == null) return true
  if (typeof value === 'number') return !Number.isFinite(value)
  if (value instanceof Date) return !Number.isFinite(value.getTime())
  const s = value.trim()
  if (s === '') return true
  if (DATE_LIKE.test(s)) return dateTimeOf(s) == null
  return false
}

/**
 * 兩值比較（回傳負＝a 在前）。空值永遠最後，與 dir 無關；
 * 兩者皆空回傳 0（交由穩定排序維持原順序）。
 */
export function compareSortValues(a: SortValue, b: SortValue, dir: SortDir = 'asc'): number {
  const aMiss = isMissingSortValue(a)
  const bMiss = isMissingSortValue(b)
  if (aMiss && bMiss) return 0
  if (aMiss) return 1
  if (bMiss) return -1

  const sign = dir === 'asc' ? 1 : -1
  const aDate = dateTimeOf(a)
  const bDate = dateTimeOf(b)
  if (aDate != null && bDate != null) return (aDate - bDate) * sign

  // 數字 vs 數字（含可解析為數字的字串，如代號以外的純數字欄）。
  const aNum = typeof a === 'number' ? a : typeof a === 'string' && a.trim() !== '' && Number.isFinite(Number(a)) ? Number(a) : null
  const bNum = typeof b === 'number' ? b : typeof b === 'string' && b.trim() !== '' && Number.isFinite(Number(b)) ? Number(b) : null
  if (aNum != null && bNum != null) return (aNum - bNum) * sign

  // 混合型別（數字／日期 vs 文字）：數字與日期在前，文字在後（方向不翻轉型別序，
  // 與空值同理——避免 desc 時整欄型別序反轉造成閱讀混亂）。
  const rank = (v: SortValue, date: number | null, num: number | null) =>
    date != null ? 0 : num != null ? 1 : 2
  const ra = rank(a, aDate, aNum)
  const rb = rank(b, bDate, bNum)
  if (ra !== rb) return ra - rb

  return String(a).localeCompare(String(b), 'zh-Hant', { numeric: true }) * sign
}

/**
 * 依 getter 排序（穩定、不 mutate）。getter 回傳陣列時為複合欄，
 * 依序逐鍵比較（每鍵空值皆永遠最後）。
 */
export function sortRows<T>(
  rows: readonly T[],
  getValue: (row: T) => SortValue | readonly SortValue[],
  dir: SortDir,
): T[] {
  return rows
    .map((row, index) => ({ row, index, value: getValue(row) }))
    .sort((x, y) => {
      const xs = Array.isArray(x.value) ? x.value : [x.value]
      const ys = Array.isArray(y.value) ? y.value : [y.value]
      for (let i = 0; i < Math.max(xs.length, ys.length); i += 1) {
        const c = compareSortValues(xs[i], ys[i], dir)
        if (c !== 0) return c
      }
      return x.index - y.index
    })
    .map((x) => x.row)
}

export interface SortState<K extends string> {
  key: K
  dir: SortDir
}

/**
 * 欄頭點擊的下一個排序狀態：換欄用該欄預設方向；同欄翻轉；
 * `clearOnThird` 時第三下回到 null（原順序，沿用美股／健檢表既有三段式）。
 */
export function nextSortState<K extends string>(
  current: SortState<K> | null,
  key: K,
  defaultDir: SortDir,
  clearOnThird = false,
): SortState<K> | null {
  if (!current || current.key !== key) return { key, dir: defaultDir }
  if (current.dir === defaultDir) return { key, dir: defaultDir === 'asc' ? 'desc' : 'asc' }
  return clearOnThird ? null : { key, dir: defaultDir }
}
