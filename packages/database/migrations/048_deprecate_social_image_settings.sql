-- 048_deprecate_social_image_settings.sql
-- 2026-12：社群生圖提示詞已統一移轉至 AI Control Center（https://ai.vestential.com/social）
-- 獨立資料庫託管並供 Meta Muse MCP 呼叫；Vestential 後台生圖工作室與 IG/FB 設定均已停用。
-- 本遷移以標準 ANSI SQL（同時相容 SQLite 與 Azure SQL）將既有舊鍵標記為 category='deprecated'，
-- 保留紀錄供稽核而不再生效，並自 /admin/settings 後台清單隱藏。

UPDATE agent_settings
SET category = 'deprecated',
    label = '[已移轉至 ai.vestential.com/social] 舊社群生圖設定（停用）'
WHERE setting_key LIKE 'social.image_%'
   OR setting_key LIKE 'social.prompt_history.image-%';

UPDATE agent_settings
SET category = 'deprecated',
    label = '[已停用] 舊 IG/FB 社群設定（2026-11 停用）'
WHERE setting_key IN (
  'social.ig_prompt',
  'social.ig_max_chars',
  'social.fb_prompt',
  'social.fb_max_chars'
);
