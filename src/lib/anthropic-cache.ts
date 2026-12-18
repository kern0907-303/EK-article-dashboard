// Log token counts only. Prompts and credentials must never be logged.
export async function anthropicFetch(url: string, init: RequestInit & { body: string }, operation = "messages") {
  const body = JSON.parse(init.body);
  if (typeof body.system === "string" && body.system) {
    body.system = [{ type: "text", text: body.system, cache_control: { type: "ephemeral" } }];
  } else if (!Array.isArray(body.system)) {
    body.cache_control = { type: "ephemeral" };
  }
  const response = await fetch(url, { ...init, body: JSON.stringify(body) });
  if (response.ok) {
    try {
      const payload = await response.clone().json();
      const usage = payload.usage || {};
      console.info(JSON.stringify({ event: "anthropic_cache_usage", operation, model: body.model, output_tokens: usage.output_tokens ?? 0,
        cache_creation_input_tokens: usage.cache_creation_input_tokens ?? 0,
        cache_read_input_tokens: usage.cache_read_input_tokens ?? 0,
        input_tokens: usage.input_tokens ?? 0 }));
    } catch { /* Telemetry must not interrupt a successful request. */ }
  }
  return response;
}

export function anthropicFor(operation: string) {
  return (url: string, init: RequestInit & { body: string }) => anthropicFetch(url, init, operation);
}
