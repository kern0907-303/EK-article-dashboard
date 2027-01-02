# 稿件台多圖換版與還原

本文件供日後經授權的換版使用。此分支不執行正式 SQL、不發布 n8n、不合併 main。

## 私有檔案

從正式流程 qPmCIFC8Nw0E0KqF 重新匯出 JSON，備份至限制存取的本機私有目錄。匯出可能含憑證參照及敏感設定，不可提交公開倉庫。保留原始檔與雜湊。從該份新匯出產生離線換版檔。

```sh
python3 scripts/build-desk-multi-image-workflow.py PRIVATE_ORIGINAL.json PRIVATE_REPLACEMENT.json --production-template
```

核對兩檔 workflow ID、Queue Webhook 的 path 與 webhookId 完全相同。產物預設 active=false，只供離線比對與更新既有流程。保留原正式流程 ID，勿將匯入的新流程當成正式流程。確認所有憑證參照、節點連線、錯誤處理與 published 參數。私有檔案不得放入 Git。

## 換版

1. 由 Claude 依授權執行 docs/sql/2027-01-01_desk_extra_images.sql，驗證欄位與函式。未成功就停止。
2. 在換版前唯讀查 publish_queue。預定換版時間前後 15 分鐘不得有 pending 或 sending；另外確認沒有任何 sending 或已逾期 pending。查詢失敗或有資料就延後換版。換版後再查並持續監看 15 分鐘，異常時停止後續合併並調查。
3. 在既有正式流程內更新節點，保留 workflow ID、Queue Webhook path 與 webhookId。核對新舊差異與憑證參照後，依授權發布該流程。勿建立第二個正式 webhook。
4. 確認正式流程版本與 webhook 路徑，再由有授權者合併 main。順序固定為 SQL、n8n、main。

唯讀查詢範例供有權限者使用，執行前以實際換版時間替換 now()。

```sql
select id, status, scheduled_at
from public.publish_queue
where status = 'sending'
   or (status = 'pending' and scheduled_at <= now() + interval '15 minutes')
order by scheduled_at;
```

## 還原

1. 停止後續換版與 main 合併，先查佇列並確認沒有執行中或即將到期的工作。對結果不明的工作先查粉專，禁止直接重發。
2. 使用私有原始備份還原同一個正式流程，核對 ID、path、webhookId 和憑證參照。由有授權者發布並確認版本。
3. 若 main 已合併，透過一般修正提交還原程式並依授權部署。保留新增欄位，直到確認沒有多圖待發資料與使用該欄位的程式。
4. 只有經另行授權且備份完成，才評估 docs/sql/2027-01-01_desk_extra_images_rollback.sql。此檔會移除多圖欄位及其中資料，執行前須確認資料已保存且不再使用。
