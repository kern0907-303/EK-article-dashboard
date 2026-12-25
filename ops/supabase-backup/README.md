# Supabase 4T 備份

所有密鑰和 Postgres connection string 只放在 Mac mini 的 4T 設定檔，不進 Git、不印 log。預設讀取 `/Volumes/4T/Frontend Dashboard/.env.local`；至少需要 `SUPABASE_DB_URL`（或 `DATABASE_URL` / `SUPABASE_DB_CONNECTION_STRING` / `POSTGRES_URL`）。圖片清單需要 `NEXT_PUBLIC_SUPABASE_URL` 與 `SUPABASE_SERVICE_ROLE_KEY`。

```sh
node ops/supabase-backup/traffic-estimate.mjs
node ops/supabase-backup/backup.mjs --no-telegram
node ops/supabase-backup/setup-connection.mjs
```

`setup-connection.mjs` 會以不回顯輸入的方式要求貼上 `postgresql://` 連線字串，寫入同一個 `.env.local` 並設為 600；接著只用 `pg_dump --schema-only --schema=public` 測試連線。連線字串不會印到畫面、log 或回應。

第一次執行圖片同步只把目前 Storage 清單寫進 manifest，標記 `skipped_existing`，不下載既有圖片；之後每天只下載清單中新增的圖片，且每次都檢查資料庫與圖片合計流量。不存在完整下載開關。

```sh
node ops/supabase-backup/backup.mjs --images
```

若沒有 `SUPABASE_MANAGEMENT_API_TOKEN`，`usage-check.mjs` 顯示「用量提醒未啟用」並正常結束，不發 Telegram、不算失敗；不會呼叫猜測的端點或爬 Dashboard。若有設定，它使用 Supabase 官方 v2 usage meters API；threshold state 存在 4T，不會重複發 70%／90% 提醒。

`pg_dump` 使用 `--format=custom --compress=0`；Supabase 傳輸量以未壓縮 `public.dump` 檔案大小計算，之後才用 `tar.gz` 壓縮存放。`public.knowledge_notes` 與 `public.knowledge_import_batches` 只保留表結構、不備份資料；兩張表的原始資料在 4T 的 MDbook，需還原後依 MDbook 匯入流程重新匯入。

launchd plist 要安裝到 `~/Library/LaunchAgents/` 前，先確認 repo 實際路徑和 4T 已掛載；`RunAtLoad` 只在開機時執行一次，lock 會避免與 04:00 排程重複。清理 SQL 和 rollback 只供人工審閱，備份程式不會執行。
