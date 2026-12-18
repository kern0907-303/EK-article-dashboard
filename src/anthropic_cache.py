"""Anthropic cache metadata helpers. Do not log request contents."""
import json

def cached_payload(payload):
    payload = dict(payload)
    if not payload.get("system"):
        payload["cache_control"] = {"type": "ephemeral"}
    return payload

def log_usage(payload, operation):
    usage = payload.get("usage") or {}
    def count(key):
        try:
            return int(usage.get(key) or 0)
        except (TypeError, ValueError, OverflowError):
            return 0
    print(json.dumps({
        "event": "anthropic_cache_usage", "operation": operation,
        **{key: count(key) for key in (
            "cache_creation_input_tokens", "cache_read_input_tokens", "input_tokens"
        )},
    }), flush=True)
