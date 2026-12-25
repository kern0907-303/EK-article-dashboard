# Supabase 4T 備份（每 3 天一次）

所有密鑰和 Postgres connection string 只放在 Mac mini 的 4T 設定檔，不進 Git、不印 log。預設讀取 `/Volumes/4T/Frontend Dashboard/.env.local`；至少需要 `SUPABASE_DB_URL`（或 `DATABASE_URL` / `SUPABASE_DB_CONNECTION_STRING` / `POSTGRES_URL`）。圖片清單使用現有 Postgres 連線；實際下載圖片才需要 `NEXT_PUBLIC_SUPABASE_URL` 與 `SUPABASE_SERVICE_ROLE_KEY`。

```sh
node ops/supabase-backup/traffic-estimate.mjs
node ops/supabase-backup/backup.mjs --no-telegram
node ops/supabase-backup/setup-connection.mjs
```

`setup-connection.mjs` 會以不回顯輸入的方式要求貼上 `postgresql://` 連線字串，寫入同一個 `.env.local` 並設為 600；接著只用 `pg_dump --schema-only --schema=public` 測試連線。連線字串不會印到畫面、log 或回應。

第一次執行圖片同步只把目前 Storage 清單寫進 manifest，標記 `skipped_existing`，不下載既有圖片；之後每天只下載清單中新增的圖片，且每次都用現有 Postgres 連線讀 `storage.objects`、檢查資料庫與圖片合計流量。排程的 launchd plist 維持原樣、不帶 `--images`；需要圖片同步時才手動加上 `--images`。

```sh
node ops/supabase-backup/backup.mjs --images
```

若沒有 `SUPABASE_MANAGEMENT_API_TOKEN`，`usage-check.mjs` 顯示「用量提醒未啟用」並正常結束，不發 Telegram、不算失敗；不會呼叫猜測的端點或爬 Dashboard。若有設定，它使用 Supabase 官方 v2 usage meters API；計費週期預設每月 25 日起算，可用 `SUPABASE_BILLING_CYCLE_START_DAY`（1～28）覆寫；threshold state 存在 4T，去重鍵包含週期起始日，不會重複發 70%／90% 提醒。

`pg_dump` 使用 `--format=custom --compress=0`；Supabase 傳輸量以未壓縮 `public.dump` 檔案大小計算，之後才用 `tar.gz` 壓縮存放。`public.knowledge_notes` 與 `public.knowledge_import_batches` 只保留表結構、不備份資料；兩張表的原始資料在 4T 的 MDbook，需還原後依 MDbook 匯入流程重新匯入。

若最近一次 manifest 已有實際 `database_transfer_bytes`，`traffic-estimate.mjs` 優先用它；沒有時才用 2026-12-25 估計的 14 MB 預設值。launchd plist 仍維持每天 04:00 觸發；程式會讀取最近成功 manifest，距離上次成功未滿 3 天就直接結束，不連線、不傳輸。沒有成功紀錄，或已滿 3 天才執行備份。安裝到 `~/Library/LaunchAgents/` 前，先確認 repo 實際路徑和 4T 已掛載；`RunAtLoad` 只在開機時執行一次，lock 會避免同時執行並在結束時清除。清理 SQL 和 rollback 只供人工審閱，備份程式不會執行。
