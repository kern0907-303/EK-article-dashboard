import fs from 'node:fs';
import crypto from 'node:crypto';
import { parseEnv } from 'node:util';

const specs = {
  'social-images': { file: '/Users/erickair/Downloads/20261225_刪除清單_social-images.tsv', md5: '62cfb286e588d9fec8a006dc3ce73061', count: 2820, ref: 'wbbnjasjyfuatkvnoogi' },
  'tw-studio': { file: '/Users/erickair/Downloads/20261225_刪除清單_tw-studio.tsv', md5: '66988f89ef5e4cc82e39d83e3bcbd135', count: 94, ref: 'oggbqjwiayxebfyiqvzt' }
};
const [mode, bucket] = process.argv.slice(2);
function fail(message) { throw new Error(message); }
async function main() {
  if (!['--dry-run', '--execute'].includes(mode) || !Object.hasOwn(specs, bucket)) fail('參數錯誤');
  const spec = specs[bucket];
  const data = fs.readFileSync(spec.file);
  if (crypto.createHash('md5').update(data).digest('hex') !== spec.md5) fail('清單 MD5 不符');
  const lines = data.toString('utf8').replace(/\r/g, '').trimEnd().split('\n');
  if (lines.shift() !== 'bucket\tpath\tsize') fail('清單標頭錯誤');
  const entries = new Map();
  for (const line of lines) {
    const [b, path, size, ...extra] = line.split('\t');
    if (b !== bucket || !path || path.startsWith('/') || path.split('/').some(s => !s || s === '.' || s === '..') || !/^\d+$/.test(size) || extra.length || entries.has(path)) fail('清單格式或重複路徑錯誤');
    entries.set(path, Number(size));
  }
  if (entries.size !== spec.count) fail('清單筆數不符');
  const configPath = bucket === 'social-images' ? '/Volumes/4T/Frontend Dashboard/.env.local' : process.env.TW_STORAGE_CONFIG;
  if (!configPath || !fs.existsSync(configPath)) fail('缺收款後台金鑰');
  const env = parseEnv(fs.readFileSync(configPath, 'utf8'));
  const url = env.NEXT_PUBLIC_SUPABASE_URL || env.SUPABASE_URL;
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  let origin;
  try { const u = new URL(url); if (u.protocol !== 'https:' || u.hostname !== spec.ref + '.supabase.co' || u.pathname !== '/' || u.username || u.password) fail('專案不符'); origin = u.origin; } catch { fail('專案設定缺失或不符'); }
  if (!key) fail('缺專案金鑰');
  async function request(path, method, body) {
    let response;
    try {
      response = await fetch(origin + path, { method, redirect: 'error', headers: { apikey: key, Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(60000) });
    } catch { fail('Storage API 連線失敗，請核對現況'); }
    if (!response.ok) fail('Storage API 回應異常 HTTP ' + response.status + '，請核對現況');
    try { return await response.json(); } catch { fail('Storage API 回應格式異常'); }
  }
  const base = '/storage/v1/object/';
  async function inventory() {
    const files = new Map();
    const folders = [''];
    const seen = new Set();
    while (folders.length) {
      const prefix = folders.pop();
      if (seen.has(prefix)) fail('資料夾重複');
      seen.add(prefix);
      for (let offset = 0;; offset += 1000) {
        const rows = await request('/storage/v1/object/list/' + bucket, 'POST', { prefix, limit: 1000, offset, sortBy: { column: 'name', order: 'asc' } });
        if (!Array.isArray(rows)) fail('清單回應格式異常');
        for (const row of rows) {
          if (typeof row.name !== 'string') fail('物件名稱異常');
          const path = prefix ? prefix + '/' + row.name : row.name;
          if (row.id == null && row.metadata == null) folders.push(path);
          else {
            if (files.has(path)) fail('物件重複');
            files.set(path, Number(row.metadata?.size ?? NaN));
          }
        }
        if (rows.length < 1000) break;
      }
    }
    return files;
  }
  const before = await inventory();
  const eligible = [];
  const skipped = [];
  for (const [path, size] of entries) {
    if (!before.has(path)) skipped.push({ path, reason: '已不存在' });
    else if (before.get(path) !== size) skipped.push({ path, reason: '大小不符' });
    else eligible.push(path);
  }
  const bytes = eligible.reduce((n, p) => n + entries.get(p), 0);
  const summary = { bucket, mode, before: before.size, listed: entries.size, eligible: eligible.length, bytes, skipped };
  if (mode === '--dry-run') { console.log(JSON.stringify(summary)); return; }
  if (eligible.length !== spec.count || skipped.length) fail('筆數不符，禁止刪除');
  let submitted = 0;
  try {
    for (let i = 0; i < eligible.length; i += 100) {
      const batch = eligible.slice(i, i + 100);
      await request(base + bucket, 'DELETE', { prefixes: batch });
      submitted += batch.length;
      console.error('已送出刪除 ' + submitted + '/' + eligible.length);
    }
  } catch (error) {
    console.error('刪除中止，已成功送出批次筆數 ' + submitted);
    throw error;
  }
  const after = await inventory();
  const remainingListed = [...entries.keys()].filter(p => after.has(p));
  const missingOther = [...before.keys()].filter(p => !entries.has(p) && !after.has(p));
  const addedOther = [...after.keys()].filter(p => !entries.has(p) && !before.has(p));
  console.log(JSON.stringify({ ...summary, submitted, after: after.size, remainingListed, missingOther, addedOther }));
  if (remainingListed.length || missingOther.length || addedOther.length) process.exitCode = 1;
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
