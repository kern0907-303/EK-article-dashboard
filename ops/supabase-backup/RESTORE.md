# Supabase 備份還原手冊

本手冊的命令都要在確認目標、時間和資料庫連線後才執行。備份程式不會自動建立新 Supabase 專案、不會執行雲端 SQL，也不會把 vault secret 值寫入備份。

## 1. 先確認備份

1. 把 4T 接上，確認 `/Volumes/4T/backups/supabase/YYYY-MM-DD/manifest.json` 存在。
2. 讀 `archive`、`archive_md5` 和 `archive_bytes`，用 Node 重新計算 MD5；不一致就停止。
3. 確認目標是新專案的資料庫，不要把還原指令指向現有正式專案。

```sh
node -e 'const c=require("crypto"),f=require("fs");const p=process.argv[1];console.log(c.createHash("md5").update(f.readFileSync(p)).digest("hex"))' \
  /Volumes/4T/backups/supabase/YYYY-MM-DD/supabase-public-YYYY-MM-DD.tar.gz
```

## 2. 還原到新的 Supabase 專案

1. 在 Supabase Dashboard 建立新專案（不要建立第二個日常使用專案；只有災難復原時才建立，並記下 project ref）。
2. 從新專案的 Database > Connect 取得一次性的 Postgres connection string，只放在本機暫時環境變數，不寫入 Git、進度檔、Telegram 或 shell history。
3. 解開備份：

```sh
mkdir -m 700 /tmp/ek-supabase-restore
tar -xzf /Volumes/4T/backups/supabase/YYYY-MM-DD/supabase-public-YYYY-MM-DD.tar.gz -C /tmp/ek-supabase-restore
```

4. 先建立 extensions、RLS policy 與 migration 定義，再以 `pg_restore` 匯入 `public.dump`。不要把 `cron.job_run_details`、`net._http_response` 等系統表直接灌回新專案；排程由 `cleanup-system-records.sql` 另經人工審閱後建立。
5. 匯入完成後，對照 `metadata/public-table-counts.json` 的表筆數；任何不一致先停，不要接回網站。
6. Storage 圖片是獨立同步流程。只有流量檢查通過、且已在新週期明確允許時，才用 `--allow-full-image-bootstrap` 同步 `social-images`；不直接把雲端舊圖重抓。

## 3. 各系統要改的設定

- 官網：`NEXT_PUBLIC_SUPABASE_URL`、伺服器端 `SUPABASE_SERVICE_ROLE_KEY`，並確認 redirect URL、Auth site URL。
- 儀表板：同樣的 Supabase URL／server key，以及排程、Storage bucket 名稱；不要把 service role key 放前端。
- n8n：Supabase URL、service role key、webhook URL 與任何資料表／RPC 參照逐一更新，先以 test mode 驗證，不要直接發文。
- 收款後台：Supabase URL、server key、付款回呼／訂單資料表設定；先用測試付款流程確認，不要把正式訂單寫入新庫。
- 台股工具：只更新它自己的 Supabase URL／key 或 DB URL；先跑唯讀資料檢查，再恢復寫入排程。

以上設定值只在各服務的祕密管理器或本機設定檔保存。vault 只備份名稱，不含 secret 值；每一個 secret 必須由負責人重新建立。

## 4. 本機演練

`restore-local.mjs` 只接受本機 Postgres/Docker 連線，並會將還原後各 public table 筆數與備份時的 `public-table-counts.json` 比對。演練紀錄寫入備份目錄的 `restore-local-result.json`，不連任何 Supabase URL。

```sh
node ops/supabase-backup/restore-local.mjs \
  --backup-dir /Volumes/4T/backups/supabase/YYYY-MM-DD \
  --local-db-url 'postgresql://localhost:5432/ek_restore'
```

若本機沒有 Postgres 或 Docker daemon，標記為「未完成，等待本機資料庫」，不得用雲端專案代替演練。
