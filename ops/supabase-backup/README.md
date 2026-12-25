# Supabase 4T 備份

所有密鑰和 Postgres connection string 只放在 Mac mini 的 4T 設定檔，不進 Git、不印 log。預設讀取 `/Volumes/4T/Frontend Dashboard/.env.local`；至少需要 `SUPABASE_DB_URL`（或 `DATABASE_URL` / `SUPABASE_DB_CONNECTION_STRING` / `POSTGRES_URL`）。圖片清單需要 `NEXT_PUBLIC_SUPABASE_URL` 與 `SUPABASE_SERVICE_ROLE_KEY`。

```sh
node ops/supabase-backup/traffic-estimate.mjs
node ops/supabase-backup/backup.mjs --no-telegram
```

第一次完整圖片同步本期預設拒絕；下一計費週期第一天仍須明確執行：

```sh
node ops/supabase-backup/backup.mjs --images --allow-full-image-bootstrap
```

若沒有 `SUPABASE_MANAGEMENT_API_TOKEN` 與 `SUPABASE_ORG_SLUG`，`usage-check.mjs` 只回報設定缺少，不會呼叫猜測的端點或爬 Dashboard。若有設定，它使用 Supabase 官方 v2 usage meters API；threshold state 存在 4T，不會重複發 70%／90% 提醒。

launchd plist 要安裝到 `~/Library/LaunchAgents/` 前，先確認 repo 實際路徑和 4T 已掛載；`RunAtLoad` 只在開機時執行一次，lock 會避免與 04:00 排程重複。清理 SQL 和 rollback 只供人工審閱，備份程式不會執行。
