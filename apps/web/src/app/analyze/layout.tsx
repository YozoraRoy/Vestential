import { localizedMetadata, type LocalizedMeta } from '@/i18n/page-metadata'

const META: LocalizedMeta = {
  'zh-TW': {
    title: 'AI 個股研究報告｜基本面、技術面與籌碼多代理綜合分析 — Vestential',
    description: '輸入台股或美股代號，由多代理 AI 自動整理基本面財報、技術趨勢、籌碼動向與風險評估，快速產出結構化個股研究報告。',
  },
  en: {
    title: 'AI Stock Research｜Multi-Agent Fundamental, Technical & Risk Analysis — Vestential',
    description: 'Enter a Taiwan or US ticker to generate a structured multi-agent AI report covering fundamentals, technicals, chips, and risk.',
  },
  ja: {
    title: 'AI 個別株リサーチ｜ファンダメンタル・テクニカル・需給の多角的分析 — Vestential',
    description: '台湾株・米国株のティッカーを入力し、複数AIエージェントが財務・チャート・需給・リスクを構造化レポートとして分析します。',
  },
}

export const generateMetadata = localizedMetadata('/analyze', META)

export default function Layout({ children }: { children: React.ReactNode }) {
  return children
}
