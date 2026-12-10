export {
  getDb, hasDb, migrate, closeDb,
  dbQueryAll, dbQueryFirst, dbExecute, dbExecRaw,
  saveAnalysisRecord, getAnalysisRecords, getAnalysisRecordById,
  savePortfolioRecord, getPortfolioRecords, getPortfolioRecordsByGuest, deletePortfolioRecord, updatePortfolioRecord,
  updatePortfolioRecordByOwner, deletePortfolioRecordByOwner,
  insertPortfolioTransaction, getPortfolioTransactions, getPortfolioTransactionsByGuest,
  getPortfolioTransactionByOwner, updatePortfolioTransactionByOwner, deletePortfolioTransactionByOwner,
  updatePortfolioSyncedPrice, listPortfolioRecordsForSync,
  saveTradeJournalEntry, listTradeJournalEntries, getTradeJournalEntryById,
  updateTradeJournalEntry, deleteTradeJournalEntry,
  saveClaimCode, findGuestByClaimCode, reassignGuestRecords,
  getHistoricalGifts, ensureSeedData,
  logPlacementEvent, getPlacementEventStats,
  getUserById, getUserIdentities, findOrCreateUser, getUsageCount, consumeAnalysisQuota, refundAnalysisQuota,
  getRecognitionUsage, consumeRecognitionQuota, refundRecognitionQuota,
  searchStocksByName, fuzzySearchStocksByName, damerauLevenshtein, getStockNameById,
  deleteAnalysisRecord,
  saveMarketFocus, getMarketFocus, saveMarketFocusMeta, getMarketFocusMeta,
  saveMarketFocusWind, getMarketFocusWind,
  logMarketFocusEvent, getLatestMarketFocusLog, listMarketFocusLogs, cleanupMarketFocusLogs,
  cleanupSocialCardImages,
  saveCycleEntrySignals, getCycleEntrySignalsByEdition,
  saveCycleEntryMeta, getLatestCycleEntryMeta, getCycleEntryMetaByEdition,
  listCycleEntryEditions, countCycleEntrySignals,
  ARENA_MAX_AGENTS_PER_USER,
  saveArenaSeason, getArenaSeasonById, getActiveArenaSeason, ensureActiveArenaSeason, ensureSystemArenaAgents, listArenaSeasons, updateArenaSeasonStatus,
  createArenaAgent, getActiveArenaAgentByOwner, countArenaAgentsByOwner,
  getArenaAgentById, listActiveArenaAgents, listArenaAgentsBySeason,
  updateArenaAgentConfig, setArenaAgentStatus, updateArenaAgentLastRound, updateArenaAgentCash,
  getArenaHoldings, replaceArenaHoldings, insertArenaTrade, getArenaTrades,
  upsertArenaSnapshot, getArenaSnapshots, getArenaLeaderboard, resetArenaAgentLedger,
  saveArenaIntradayPrices, getArenaIntradayPrices,
  saveArenaMarketBriefing, getArenaMarketBriefing,
  getArenaRoundProgress, listArenaRoundProgress, markArenaRoundProgress, clearArenaRoundProgress,
  replaceArenaRoundUniverse, getArenaRoundUniverse, clearArenaPhaseArtifacts,
  getArenaTradesByRound, getArenaTradesAllByRound,
  insertArenaDecisionLog, getArenaDecisionLogs, getArenaRoundDecisionLogs,
  saveArenaDiscussion, getArenaDiscussion, listArenaRoundDates,
  hasSocialPosted, countSocialPublishedPosts, countSocialPublishedSince, hasAnySocialPublishedSince, createSocialPost, updateSocialPost, listSocialPosts, deleteSocialPostByEdition, getSocialPost, listDueDeferredSocialPosts,
  saveSocialCardImage, getSocialCardImage,
  getAgentSetting, setAgentSetting, listAgentSettings,
  getUserUsageReport,
  subscribeMarketFocus, confirmMarketFocusSubscription, unsubscribeMarketFocusByToken, setMarketFocusSubscriberStatus,
  getAlertSubscriptionsByUser, getAlertSubscriptionByUserAndType, upsertAlertSubscription,
  listActiveAlertSubscriptions, unsubscribeAlertsByToken, hasAlertEvent, recordAlertEvent,
  getLatestAlertEvent, countAlertEventsOnDate, isAlertType,
  deleteMarketFocusSubscriber, listMarketFocusSubscribers, listActiveMarketFocusSubscribers,
  countMarketFocusSubscribers,
  logLlmUsage,
  getLlmUsageReport,
  getLlmUsageDailyReport,
  getLlmUsageMinuteReport,
  groupLlmUsageByDay,
  groupLlmUsageByMinute,
  taipeiDayOf,
  taipeiMinuteOf,
  toTaipeiParts,
  taipeiTodayStr,
  LLM_OTPM_LIMIT,
  LLM_OTPM_ALERT_THRESHOLD,
  LLM_USAGE_DAILY_MAX_DAYS,
  LLM_USAGE_ROW_LIMIT,
  saveAnalysisJob, updateAnalysisJob, getAnalysisJobById, listAnalysisJobsByUser,
  saveArenaTickJob, updateArenaTickJob, getArenaTickJobById, findRunningArenaTickJob, cleanupArenaTickJobs,
  saveSyncJob, updateSyncJob, getSyncJobById, findRunningSyncJob, cleanupSyncJobs,
  upsertTwseDividends, getTwseDividendsByYear, hasTwseDividendsForDate, getTwseDividendsInWindow, deleteTwseDividendIfMatches,
  normalizeArenaDividendSymbol, saveArenaDividendCredit, hasArenaDividendCredit, getArenaDividendCredits,
  saveDcaPlan, getDcaPlans, logDcaEvent, getDcaEventStats,
  upsertMarketLevel, upsertMarketLevels, getMarketLevels, getLatestMarketLevel, getMarketLevelByDate,
  upsertDailyMover, getDailyMoversHistory, getLatestDailyMover, getDailyMoverByDate, listDailyMoverDates,
  upsertEtfDividendComposition, getEtfDividendCompositions, getCurrentEtfDividendComposition,
  upsertTdccWeeklyDistribution, getTdccWeeklyDistribution,
  upsertEtfRebalanceEvents, getEtfRebalanceEvents, computeEtfRebalanceEstFlow,
  getEtfRebalanceStatsSnapshot, saveEtfRebalanceStatsSnapshot, ETF_REBALANCE_STATS_SNAPSHOT_KEY,
} from './db.js'
export type { AnalysisRecord, AnalysisJobRow, AnalysisJobInput, AnalysisJobUpdate, AnalysisJobAgentState, AnalysisJobStatus, PortfolioRecord, PortfolioRecordInput, PortfolioRecordUpdate, PortfolioSyncedPricePatch, PortfolioSyncTarget, TradeJournalEntry, TradeJournalInput, TradeJournalDirection, TradeJournalUpdate, HistoricalGift, UserRow, UserIdentityRow, AuthProvider, IdentityInput, QuotaResult, MarketFocusItem, MarketFocusMeta, MarketFocusWind, MarketFocusWindDirection, MarketFocusLogRow, MarketFocusLogInput,
  ArenaSeasonRow, ArenaAgentRow, ArenaHoldingRow, ArenaTradeRow, ArenaSnapshotRow, ArenaAgentInput, ArenaLeaderboardRow,
  ArenaIntradayPriceRow, ArenaMarketBriefingRow, ArenaDecisionLogRow, ArenaDiscussionRow,
  SocialPostRow, SocialPostInput, SocialPostPlatform, SocialPostStatus,
  AgentSettingRow, UserUsageReportRow,
  MarketFocusSubscriberRow, MarketFocusSubscriberStatus,
  AlertType, AlertSubscriptionStatus, AlertSubscriptionRow, AlertEventRow,
  CycleEntrySignalRow, CycleEntryMetaRow,
  LlmUsageLogInput, LlmUsageAgentReport, LlmUsageReportResult,
  LlmUsageRawRow, LlmUsageDailyAgentRow, LlmUsageDailyDay, LlmUsageDailyResult,
  LlmUsageMinuteBucket, LlmUsageMinuteResult,   ArenaTickJobRow, ArenaTickJobInput, ArenaTickJobUpdate,
  SyncJobRow, SyncJobInput, SyncJobUpdate, SyncJobStatus,
  TwseDividendRow, TwseDividendInput, ArenaDividendCreditRow, ArenaDividendCreditInput, DcaPlanRow, DcaPlanInput,
  MarketLevelRow, MarketLevelStatus, MarketLevelInput,
  DailyMoverRow, DailyMoverInput,
  EtfDividendCompositionRow, EtfDividendCompositionInput,
  TdccWeeklyDistributionRow, TdccWeeklyDistributionInput,
  EtfRebalanceEventRow, EtfRebalanceEventInput, EtfRebalanceStatsSnapshotRow,
  PortfolioTransactionInput, PortfolioTransactionRow, PortfolioTransactionUpdatePatch, PortfolioOwnerFilter,
  ApiErrorCategory, ApiErrorActorType, ApiErrorLogInput, ApiErrorLogRow, ApiErrorSummary } from './db.js'
export { exportSyncData, mergeExports, applySyncMerge, applySyncImport, SYNC_TABLES } from './sync.js'
export type { SyncExport, SyncRow, MergedExport, SyncTableName, TaggedRow, RowSource } from './sync.js'
export type { Database } from 'better-sqlite3'
export { fetchTwseOddLots, parseDatedOddLotResponse, deleteOddLotByDate, listOddLotDateCounts } from './fetchers/twse-odd-lot.js'
export {
  fetchTwseIndustry,
  backfillNonStockIndustries,
  buildNonStockRows,
  parseIndustryRows,
  classifyNonStockCode,
  TWSE_INDUSTRY_NAMES,
} from './fetchers/twse-industry.js'
export type { IndustryRow } from './fetchers/twse-industry.js'
export { fetchStockGift, fetchStockGiftRows } from './fetchers/stock-gift.js'
export type { GiftRow } from './fetchers/stock-gift.js'
export {
  fetchMopsMeetings,
  fetchMopsAnnouncementText,
  classifyClaimRule,
  rocToMonthDay,
  extractGiftEvidence,
} from './fetchers/mops.js'
export type { MopsMeeting, ClaimRule, ClaimResult } from './fetchers/mops.js'
export { fetchTwseMeetings } from './fetchers/twse-meetings.js'
export type { TwseMeeting } from './fetchers/twse-meetings.js'


export { logApiError, listApiErrorLogs, pruneOldApiErrorLogs, countRecentClientErrors } from './db.js'
export {
  upsertStockNames,
  getStockMultilingualName,
  getStockMultilingualNames,
} from './db.js'
export type { StockNameRow, StockNameUpsertInput } from './db.js'
export {
  logRecognitionEvent,
  getRecognitionEventStats,
  logRecognitionFieldEdit,
  getRecognitionFieldEditStats,
} from './db.js'
export type {
  RecognitionEventInput,
  RecognitionEventStats,
  RecognitionPathStats,
  RecognitionFieldEditInput,
  RecognitionFieldEditStats,
  RecognitionFieldEditPathStats,
} from './db.js'
export {
  syncTwseAndTpexStockNames,
  ensureTwStockNamesSynced,
} from './fetchers/twse-stock-names.js'
