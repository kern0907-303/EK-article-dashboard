# Supabase 4T 備份（每 3 天一次）

所有金鑰只放在 Mac mini 的 4T 設定檔，不進 Git、不印 log。預設讀取 `/Volumes/4T/Frontend Dashboard/.env.local`；需要 `NEXT_PUBLIC_SUPABASE_URL` 與 `SUPABASE_SERVICE_ROLE_KEY`，備份只透過 PostgREST 讀取，不使用資料庫密碼。

```sh
node ops/supabase-backup/traffic-estimate.mjs
node ops/supabase-backup/backup.mjs --no-telegram
```

備份會先讀 PostgREST 根路徑的 OpenAPI，依公開資源與其中的 `<pk/>` 標記取得表格清單與主鍵排序欄位，不寫死表名。每表每頁最多 1,000 列，存成 `tables/*.json`；`knowledge_notes` 與 `knowledge_import_batches` 只建立空 JSON 並標記排除，不讀取其資料。沒有主鍵的公開資源會以 OpenAPI 的全部欄位排序，並在 `metadata/table-files.json` 註明。

第一次執行圖片同步只把目前 Storage 清單寫進 manifest，標記 `skipped_existing`，不下載既有圖片；之後只透過 Storage API 讀取清單並下載新增圖片，且每次都檢查資料庫與圖片合計流量。排程的 launchd plist 維持原樣、不帶 `--images`；需要圖片同步時才手動加上 `--images`。

```sh
node ops/supabase-backup/backup.mjs --images
```

若沒有 `SUPABASE_MANAGEMENT_API_TOKEN`，`usage-check.mjs` 顯示「用量提醒未啟用」並正常結束，不發 Telegram、不算失敗；不會呼叫猜測的端點或爬 Dashboard。若有設定，它使用 Supabase 官方 v2 usage meters API；計費週期預設每月 25 日起算，可用 `SUPABASE_BILLING_CYCLE_START_DAY`（1～28）覆寫；threshold state 存在 4T，去重鍵包含週期起始日，不會重複發 70%／90% 提醒。

實際傳輸量以 PostgREST／Storage 回應收到的位元組數計算，之後才把 JSON 與 metadata 打成 `tar.gz`。每月推估仍以每 3 天一次、每月 10 次計算，0.5 GB 為上限；manifest 與 Telegram 都列本次實際傳輸量、壓縮檔大小、MD5 與推估每月傳輸量。

若最近一次 manifest 已有實際 `database_transfer_bytes`，`traffic-estimate.mjs` 優先用它；沒有時才用 2026-12-25 估計的 14 MB 預設值。launchd plist 仍維持每天 04:00 觸發；程式會讀取最近成功 manifest，距離上次成功未滿 3 天就直接結束，不連線、不傳輸。沒有成功紀錄，或已滿 3 天才執行備份。安裝到 `~/Library/LaunchAgents/` 前，先確認 repo 實際路徑和 4T 已掛載；`RunAtLoad` 只在開機時執行一次，lock 會避免同時執行並在結束時清除。還原時依 `docs/sql` 的 migration 先重建表格結構，再用 `restore-local.mjs` 預設驗證 JSON；只有明確指定測試專案與 `--write` 才會以 PostgREST 寫回。
