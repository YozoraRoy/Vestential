/**
 * 非同步請求序號閘門：多個重疊的請求中，只有最後發起者可以提交結果。
 *
 * 背景（#356 [實查]）：/loan-invest 的 `runCalc` 沒有請求排序，首次載入的
 * `runCalc('0050')`（冷啟動、回應慢）可能比使用者後點的 `runCalc('00919')`
 * 更晚 resolve，舊結果覆蓋新結果，畫面顯示 0050 的試算而非 00919。
 * 使用方式：每次發起請求前取 `next()` 得到序號，非同步完成後以
 * `isLatest(seq)` 判斷是否仍為最新請求，不是就直接丟棄結果、不碰 state。
 */
export function createRequestGate() {
  let latest = 0
  return {
    /** 發起一次請求，取回其序號。 */
    next: (): number => {
      latest += 1
      return latest
    },
    /** 該序號是否仍為最新一次發起的請求。 */
    isLatest: (seq: number): boolean => seq === latest,
  }
}
