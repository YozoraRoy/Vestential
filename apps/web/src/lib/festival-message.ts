/** 節慶橫幅文案挑選（純函式，client/server 共用；勿在此 import server 模組）。 */
export function pickFestivalMessage(messages: readonly string[], dateStr: string): string {
  if (messages.length === 0) return ''
  let h = 0
  for (let i = 0; i < dateStr.length; i++) {
    h = (h * 31 + dateStr.charCodeAt(i)) >>> 0
  }
  return messages[h % messages.length] ?? ''
}
