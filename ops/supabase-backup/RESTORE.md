# Supabase 備份還原手冊

本手冊的命令都要在確認目標、時間和測試專案設定後才執行。備份程式不會自動建立新 Supabase 專案、不會執行 SQL，也不會把 vault secret 值寫入備份。

## 1. 先確認備份

1. 把 4T 接上，確認 `/Volumes/4T/backups/supabase/YYYY-MM-DD/manifest.json` 存在。
2. 讀 `archive`、`archive_md5` 和 `archive_bytes`，用 Node 重新計算 MD5；不一致就停止。
3. 確認目標是新的測試專案，不要把還原指令指向現有正式專案。

```sh
node -e 'const c=require("crypto"),f=require("fs");const p=process.argv[1];console.log(c.createHash("md5").update(f.readFileSync(p)).digest("hex"))' \
  /Volumes/4T/backups/supabase/YYYY-MM-DD/supabase-public-YYYY-MM-DD.tar.gz
```

## 2. 還原到新的 Supabase 專案

1. 在 Supabase Dashboard 建立新的測試專案（不要建立第二個日常使用專案；只有災難復原時才建立，並記下 project ref）。
2. 依 `docs/sql` 的 migration 檔重建 public 表格結構、RLS policy 與必要的 extensions；本備份只含資料 JSON，不含結構 SQL。
3. 解開備份：

```sh
mkdir -m 700 /tmp/ek-supabase-restore
tar -xzf /Volumes/4T/backups/supabase/YYYY-MM-DD/supabase-public-YYYY-MM-DD.tar.gz -C /tmp/ek-supabase-restore
```

4. 先執行預設驗證模式。它只讀取每表 JSON、確認檔案格式與排除表標記，不寫入任何專案：

```sh
node ops/supabase-backup/restore-local.mjs \
  --backup-dir /Volumes/4T/backups/supabase/YYYY-MM-DD
```

5. 指定測試專案 URL 與既有 service role key 後，不加 `--write` 只會逐表查筆數；確認無誤後，才可對測試專案加 `--write`，每次最多寫 1,000 列：

```sh
node ops/supabase-backup/restore-local.mjs \
  --backup-dir /Volumes/4T/backups/supabase/YYYY-MM-DD \
  --supabase-url 'https://測試專案.supabase.co'

node ops/supabase-backup/restore-local.mjs \
  --backup-dir /Volumes/4T/backups/supabase/YYYY-MM-DD \
  --supabase-url 'https://測試專案.supabase.co' --write
```

6. 寫入或驗證完成後，對照 `metadata/public-table-counts.json` 的表筆數；兩張排除表的 JSON 會是空陣列並標記 `excluded`，不要拿原正式庫筆數判定失敗。其他表任何不一致先停，不要接回網站。

## 3. 被排除的 MDbook 資料

`knowledge_notes` 與 `knowledge_import_batches` 的資料刻意不在每 3 天一次的 PostgREST JSON 匯出內，因為原始資料已保存在 `/Volumes/4T/MDbook`。還原完成後，先依 `docs/sql` 的 migration 重建兩張表的結構，再依 MDbook 現有的清洗、重複比對與匯入流程重新匯入；不要用未經核對的 SQL 直接灌入。匯入完成後記錄筆數，並與 MDbook 的匯入報告交叉核對。

## 4. 各系統要改的設定

- 官網：`NEXT_PUBLIC_SUPABASE_URL`、伺服器端 `SUPABASE_SERVICE_ROLE_KEY`，並確認 redirect URL、Auth site URL。
- 儀表板：同樣的 Supabase URL／server key，以及排程、Storage bucket 名稱；不要把 service role key 放前端。
- n8n：Supabase URL、service role key、webhook URL 與任何資料表／RPC 參照逐一更新，先以 test mode 驗證，不要直接發文。
- 收款後台：Supabase URL、server key、付款回呼／訂單資料表設定；先用測試付款流程確認，不要把正式訂單寫入新庫。
- 台股工具：只更新它自己的 Supabase URL／key；先跑唯讀資料檢查，再恢復寫入排程。

以上設定值只在各服務的祕密管理器或本機設定檔保存；不得放進 Git、進度檔、Telegram 或 shell history。vault 只備份名稱，不含 secret 值；每一個 secret 必須由負責人重新建立。

## 5. 本機演練

`restore-local.mjs` 預設只驗證本機 JSON，並將結果寫入備份目錄的 `restore-postgrest-result.json`；不連線、不寫入任何專案。指定測試專案時，使用 `--supabase-url` 與 service role key（或 4T `.env.local` 的既有設定）只做 PostgREST 筆數驗證；確認後加上 `--write` 才會寫回指定專案。

任何 URL、service role key 只從本機設定或安全輸入取得，不可印出或寫入紀錄。
