/** ETF 靜態事實卡（#431 P4）：只放可核對的靜態事實；規模／折溢價無可靠免費資料源前不顯示即時數字。 */
export interface EtfFact { code: string; distributing: boolean; payoutsPerYear: number; frequencyLabel: string }
export const ETF_FACTS: Record<string, EtfFact> = {
  '0050': { code: '0050', distributing: true, payoutsPerYear: 2, frequencyLabel: '半年配（年 2 次）' },
  '0056': { code: '0056', distributing: true, payoutsPerYear: 4, frequencyLabel: '季配（年 4 次）' },
  '006208': { code: '006208', distributing: true, payoutsPerYear: 2, frequencyLabel: '半年配（年 2 次）' },
  '00713': { code: '00713', distributing: true, payoutsPerYear: 4, frequencyLabel: '季配（年 4 次）' },
  '00878': { code: '00878', distributing: true, payoutsPerYear: 4, frequencyLabel: '季配（年 4 次）' },
  '00919': { code: '00919', distributing: true, payoutsPerYear: 4, frequencyLabel: '季配（年 4 次）' },
  '009816': { code: '009816', distributing: false, payoutsPerYear: 0, frequencyLabel: '不配息（累積型）' },
}
export function getEtfFact(symbol: string): EtfFact | null {
  return ETF_FACTS[(symbol ?? '').trim().toUpperCase()] ?? null
}
