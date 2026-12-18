#!/bin/sh
# MiniMax 额度读取：只读本机已授权的 OAuth 凭据，直接打 MiniMax 官方接口。
# 输出上游 usage-limits 能解析的形状（control_response / rate_limits.limits）。
# percent 一律是「剩余」百分比；积分（Credits）走同一份输出里的 credits 字段。
set -u

AUTH_FILE="${MUSEY_MINIMAX_AUTH_FILE:-$HOME/.config/magpie/plugin-auth.json}"
PRIMARY_URL="https://www.minimaxi.com/backend/account/token_plan/remains_percent"
FALLBACK_URL="https://www.minimaxi.com/v1/api/openplatform/coding_plan/remains"
PLAN_URL="https://www.minimaxi.com/v1/api/openplatform/charge/combo/cycle_audio_resource_package?biz_line=2&cycle_type=1&resource_package_type=7"
CURL_TIMEOUT=20
HELPER_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)

fail() {
  printf '{"type":"control_response","response":{"subtype":"error","error":"%s"}}\n' "$1"
  exit 1
}

command -v curl >/dev/null 2>&1 || fail "缺少 curl"
command -v python3 >/dev/null 2>&1 || fail "缺少 python3"
[ -r "$AUTH_FILE" ] || fail "读不到凭据文件 $AUTH_FILE"

TOKEN=$(python3 - "$AUTH_FILE" <<'PY'
import json, sys
try:
    data = json.load(open(sys.argv[1]))
except Exception:
    sys.exit(1)
entry = data.get("minimax-code")
if not isinstance(entry, dict):
    sys.exit(1)
token = entry.get("access")
print(token if isinstance(token, str) else "", end="")
PY
) || fail "$AUTH_FILE 里没有 minimax-code.access"
[ -n "$TOKEN" ] || fail "minimax-code.access 是空的"

fetch() {
  curl -sS -m "$CURL_TIMEOUT" -H "Authorization: Bearer $TOKEN" -H "Accept: application/json" "$1" 2>/dev/null || true
}

PRIMARY=$(fetch "$PRIMARY_URL")
FALLBACK=$(fetch "$FALLBACK_URL")
PLAN=$(fetch "$PLAN_URL")

# 积分账本：独立一条路，取不到只是没有积分这一项，不影响上面两个额度窗口。
# MUSEY_MINIMAX_CREDITS_HOST 可以换积分接口的域名（逗号分隔，按顺序试）。
CREDITS_JSON=$(python3 "$HELPER_DIR/minimax-credits.py" "$AUTH_FILE" "${MUSEY_MINIMAX_CREDITS_HOST:-}" 2>/dev/null) || CREDITS_JSON=""
[ -n "$CREDITS_JSON" ] || CREDITS_JSON='{"ok":false,"error":"积分接口没有返回结果"}'

PRIMARY="$PRIMARY" FALLBACK="$FALLBACK" PLAN="$PLAN" CREDITS_JSON="$CREDITS_JSON" python3 - <<'PY'
import json, os, sys

def load(raw):
    if not raw:
        return None
    try:
        body = json.loads(raw)
    except Exception:
        return None
    return body if isinstance(body, dict) else None

def general(body):
    rows = body.get("model_remains") if isinstance(body, dict) else None
    if not isinstance(rows, list) or not rows:
        return None
    for row in rows:
        if isinstance(row, dict) and str(row.get("model_name", "")).strip().lower() == "general":
            return row
    return rows[0] if isinstance(rows[0], dict) else None

def pct(value):
    if value is None:
        return None
    if isinstance(value, str):
        value = value.strip().rstrip("%")
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if 0 <= number <= 100 else None

def epoch(ms):
    try:
        number = float(ms)
    except (TypeError, ValueError):
        return None
    if number <= 0:
        return None
    return int(number / 1000) if number > 1e12 else int(number)

primary = load(os.environ.get("PRIMARY"))
fallback = load(os.environ.get("FALLBACK"))
plan = load(os.environ.get("PLAN"))
credits_raw = load(os.environ.get("CREDITS_JSON"))

for name, body in (("primary", primary), ("fallback", fallback)):
    if body is None:
        continue
    code = (body.get("base_resp") or {}).get("status_code")
    if isinstance(code, int) and code != 0:
        print(json.dumps({"type": "control_response", "response": {
            "subtype": "error",
            "error": (body.get("base_resp") or {}).get("status_msg") or f"MiniMax {name} 返回 {code}",
        }}, ensure_ascii=False))
        sys.exit(1)

primary_row = general(primary)
fallback_row = general(fallback)
if primary_row is None and fallback_row is None:
    print(json.dumps({"type": "control_response", "response": {
        "subtype": "error", "error": "MiniMax 接口没有返回 model_remains",
    }}, ensure_ascii=False))
    sys.exit(1)

def window(kind, remaining, used, end_ms):
    value = pct(remaining)
    if value is None:
        used_value = pct(used)
        value = None if used_value is None else max(0.0, 100.0 - used_value)
    if value is None:
        return None
    return {"kind": kind, "percent": int(round(value)), "resets_at": epoch(end_ms)}

limits = []
session = None
weekly = None
if fallback_row is not None:
    session = window("session", fallback_row.get("current_interval_remaining_percent"),
                     fallback_row.get("current_interval_used_percent"), fallback_row.get("end_time"))
    weekly = window("weekly_all", fallback_row.get("current_weekly_remaining_percent"),
                    fallback_row.get("current_weekly_used_percent"), fallback_row.get("weekly_end_time"))
if primary_row is not None:
    session = session or window("session", primary_row.get("current_interval_remaining_percent"),
                                primary_row.get("current_interval_used_percent"), primary_row.get("end_time"))
    weekly = weekly or window("weekly_all", primary_row.get("current_weekly_remaining_percent"),
                              primary_row.get("current_weekly_used_percent"), primary_row.get("weekly_end_time"))
for item in (session, weekly):
    if item is not None:
        limits.append(item)

if not limits:
    print(json.dumps({"type": "control_response", "response": {
        "subtype": "error", "error": "MiniMax 接口没有返回额度窗口",
    }}, ensure_ascii=False))
    sys.exit(1)

title = None
if isinstance(plan, dict):
    subscribe = plan.get("current_subscribe")
    if isinstance(subscribe, dict):
        candidate = subscribe.get("current_subscribe_title")
        if isinstance(candidate, str) and candidate.strip():
            title = candidate.strip()

# 积分：只有账本完整读到、并且有未过期批次，才算数；其余一律 null，面板显示数据不可用。
credits = None
if isinstance(credits_raw, dict) and credits_raw.get("ok") is True:
    remaining = credits_raw.get("remaining")
    limit = credits_raw.get("limit")
    try:
        remaining = float(remaining)
        limit = float(limit)
    except (TypeError, ValueError):
        remaining = limit = None
    if remaining is not None and limit is not None and limit > 0:
        credits = {
            "remaining": remaining,
            "limit": limit,
            "resets_at": credits_raw.get("resets_at"),
        }

print(json.dumps({"type": "control_response", "response": {
    "subtype": "success",
    "response": {
        "rate_limits": {"limits": limits},
        "subscription_type": title,
        "credits": credits,
    },
}}, ensure_ascii=False))
PY
