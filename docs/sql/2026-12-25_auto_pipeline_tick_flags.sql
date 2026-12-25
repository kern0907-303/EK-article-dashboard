-- 由操作者先核對 Render 的 AUTO_PIPELINE_ENABLED、AUTO_MULTIPLATFORM_ENABLED、
-- AUTO_IG_ENABLED。前兩者只有字面值 true 才啟用，IG 只有 false 才停用。
-- 將下方三個值改為 JSON boolean 後執行。設定變更時須同步更新 Vault。
-- 預設佔位文字會使檢查失敗，不會建立設定。
do $$
declare config jsonb := '{"pipeline":"REPLACE","multiplatform":"REPLACE","instagram":"REPLACE"}'::jsonb;
begin
  if jsonb_typeof(config->'pipeline') is distinct from 'boolean'
     or jsonb_typeof(config->'multiplatform') is distinct from 'boolean'
     or jsonb_typeof(config->'instagram') is distinct from 'boolean' then
    raise exception '請先填入三個 Render 功能開關的 boolean 值';
  end if;
  if exists (select 1 from vault.decrypted_secrets where name = 'auto_pipeline_tick_flags_v1') then
    raise exception '設定已存在，請先核對現有設定';
  end if;
  perform vault.create_secret(config::text, 'auto_pipeline_tick_flags_v1', 'Auto pipeline tick feature flags');
end;
$$;
