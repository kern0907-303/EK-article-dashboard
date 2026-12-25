import fs from "node:fs/promises";
import path from "node:path";
import { EXCLUDED_TABLE_DATA } from "./backup-lib.mjs";

export const POSTGREST_PAGE_SIZE = 1000;

function isTablePath(resourcePath) {
  return /^\/[^/]+$/.test(resourcePath) && resourcePath !== "/";
}

function primaryKeysFromDefinition(definition = {}) {
  return Object.entries(definition.properties || {})
    .filter(([, property]) => String(property?.description || "").includes("<pk/>"))
    .map(([name]) => name);
}

export function parseOpenApiTables(openApi = {}) {
  const definitions = openApi.definitions || {};
  return Object.entries(openApi.paths || {})
    .filter(([resourcePath, methods]) => isTablePath(resourcePath) && methods?.get)
    .map(([resourcePath]) => {
      const name = decodeURIComponent(resourcePath.slice(1));
      const definition = definitions[name];
      if (!definition) throw new Error(`OpenAPI 缺少表格定義：${name}`);
      const primaryKeys = primaryKeysFromDefinition(definition);
      const allColumns = Object.keys(definition.properties || {});
      return {
        name,
        primaryKeys,
        orderColumns: primaryKeys.length ? primaryKeys : allColumns,
        orderFallback: primaryKeys.length ? null : "all_columns_no_primary_key",
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function tableFileName(tableName) {
  return `${Buffer.from(tableName, "utf8").toString("base64url")}.json`;
}

export function tableFilePath(tablesDir, tableName) {
  return path.join(tablesDir, tableFileName(tableName));
}

function apiHeaders(apiKey) {
  return {
    accept: "application/json",
    apikey: apiKey,
    authorization: `Bearer ${apiKey}`,
  };
}

async function readJsonResponse(response, label) {
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!response.ok) {
    throw new Error(`${label} 失敗：HTTP ${response.status}`);
  }
  let value;
  try {
    value = JSON.parse(bytes.toString("utf8"));
  } catch {
    throw new Error(`${label} 回傳不是 JSON`);
  }
  return { value, bytes: bytes.byteLength };
}

async function writeRowsJson(filePath, rows) {
  const handle = await fs.open(filePath, "w", 0o600);
  try {
    await handle.write("[\n");
    for (let index = 0; index < rows.length; index += 1) {
      const suffix = index === rows.length - 1 ? "\n" : ",\n";
      await handle.write(`${JSON.stringify(rows[index])}${suffix}`);
    }
    await handle.write("]\n");
  } finally {
    await handle.close();
  }
}

async function exportOneTable({ table, tablesDir, baseUrl, headers, fetchImpl, pageSize }) {
  const outputPath = tableFilePath(tablesDir, table.name);
  if (EXCLUDED_TABLE_DATA.includes(`public.${table.name}`)) {
    await writeRowsJson(outputPath, []);
    return {
      name: table.name,
      file: path.basename(outputPath),
      rows: 0,
      response_bytes: 0,
      excluded: true,
      order_columns: table.orderColumns,
      order_fallback: table.orderFallback,
    };
  }

  const handle = await fs.open(outputPath, "w", 0o600);
  let offset = 0;
  let rows = 0;
  let responseBytes = 0;
  let first = true;
  try {
    await handle.write("[\n");
    while (true) {
      const url = new URL(`${baseUrl}/rest/v1/${encodeURIComponent(table.name)}`);
      url.searchParams.set("select", "*");
      if (table.orderColumns.length) url.searchParams.set("order", table.orderColumns.map((column) => `${column}.asc`).join(","));
      url.searchParams.set("limit", String(pageSize));
      url.searchParams.set("offset", String(offset));
      const response = await fetchImpl(url, { headers });
      const payload = await readJsonResponse(response, `讀取表格 ${table.name}`);
      responseBytes += payload.bytes;
      if (!Array.isArray(payload.value)) throw new Error(`表格 ${table.name} 回傳不是陣列`);
      for (const row of payload.value) {
        await handle.write(`${first ? "" : ",\n"}${JSON.stringify(row)}`);
        first = false;
        rows += 1;
      }
      if (payload.value.length < pageSize) break;
      offset += payload.value.length;
    }
    await handle.write("\n]\n");
  } finally {
    await handle.close();
  }
  return {
    name: table.name,
    file: path.basename(outputPath),
    rows,
    response_bytes: responseBytes,
    excluded: false,
    order_columns: table.orderColumns,
    order_fallback: table.orderFallback,
  };
}

export async function exportPublicTables({ supabaseUrl, apiKey, outputDir, fetchImpl = fetch, pageSize = POSTGREST_PAGE_SIZE }) {
  if (!supabaseUrl || !apiKey) throw new Error("缺少 NEXT_PUBLIC_SUPABASE_URL 或 SUPABASE_SERVICE_ROLE_KEY");
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > POSTGREST_PAGE_SIZE) throw new Error(`分頁大小必須在 1 到 ${POSTGREST_PAGE_SIZE} 之間`);
  const baseUrl = supabaseUrl.replace(/\/$/, "");
  const headers = apiHeaders(apiKey);
  const rootResponse = await fetchImpl(`${baseUrl}/rest/v1/`, { headers });
  const root = await readJsonResponse(rootResponse, "讀取 PostgREST OpenAPI");
  const tables = parseOpenApiTables(root.value);
  await fs.mkdir(outputDir, { recursive: true });
  const results = [];
  for (const table of tables) {
    results.push(await exportOneTable({ table, tablesDir: outputDir, baseUrl, headers, fetchImpl, pageSize }));
  }
  const counts = Object.fromEntries(results.map((item) => [item.name, item.rows]));
  return {
    tables: results,
    counts,
    responseBytes: root.bytes + results.reduce((sum, item) => sum + item.response_bytes, 0),
    openApiBytes: root.bytes,
    pageSize,
  };
}
