#!/usr/bin/env python3
# MiniMax Code 积分账本（Settings → Usage → 积分明细）：只读本机已授权的 OAuth 凭据，
# 打 MiniMax 官方接口 /minimax-cloud/api/v1/credit/details。
#
# 签名方式（四个头）照抄 magpie 插件 @magpie-community/opencode-minimax-auth 的 signed()，MIT：
#   x-timestamp: 秒
#   x-signature: md5(秒 + "I*7Cf%WZ#S&%1RlZJ&C2")
#   yy: md5(encodeURIComponent(路径+查询串) + "_{}" + md5(毫秒) + "ooui")
# 凭据只读 ~/.config/magpie/plugin-auth.json 的 minimax-code.access / .uid，不写回、不入库。
import hashlib
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

SIGN_SECRET = "I*7Cf%WZ#S&%1RlZJ&C2"
PATH = "/minimax-cloud/api/v1/credit/details"
DEFAULT_ORIGINS = ["https://agent.minimaxi.com", "https://agent.minimax.cn"]
PAGE_SIZE = 20
MAX_PAGES = 10
TIMEOUT_S = 15


def md5(text):
    return hashlib.md5(text.encode("utf-8")).hexdigest()


def amount(value, clamp_negative=False):
    """账本金额：字符串可能带千分位；负数（剩余为负）按 0 记。"""
    if value is None:
        return None
    text = str(value).replace(",", "").strip()
    if not text:
        return None
    if clamp_negative and text.startswith("-"):
        return 0.0 if _is_number(text[1:]) else None
    return float(text) if _is_number(text) else None


def _is_number(text):
    try:
        float(text)
        return True
    except ValueError:
        return False


def read_credentials(path):
    with open(path, "r", encoding="utf-8") as handle:
        data = json.load(handle)
    entry = data.get("minimax-code")
    if not isinstance(entry, dict):
        raise RuntimeError("plugin-auth.json 里没有 minimax-code")
    access = entry.get("access")
    if not isinstance(access, str) or not access.strip():
        raise RuntimeError("plugin-auth.json 里 minimax-code.access 是空的")
    uid = entry.get("uid") or entry.get("realUserID") or "0"
    return access.strip(), str(uid).strip() or "0"


def signed_request(origin, access, uid, page, now):
    query = [
        ("device_platform", "web"),
        ("biz_id", "3"),
        ("app_id", "3001"),
        ("version_code", "22201"),
        ("is_desktop", "1"),
        ("desktop_version", "0.6.12"),
        ("page_number", str(page)),
        ("page_size", str(PAGE_SIZE)),
        ("include_expired", "true"),
        ("unix", str(now)),
        ("timezone_offset", str(-time.timezone)),
        ("sys_language", "zh"),
        ("lang", "zh"),
        ("device_id", "0"),
        ("os_name", "darwin"),
        ("browser_name", "mcode"),
        ("user_id", uid),
        ("client", "mcode"),
    ]
    search = urllib.parse.urlencode(query)
    at = PATH + "?" + search
    ts = now // 1000
    headers = {
        "Accept": "application/json",
        "Content-Type": "application/json",
        "User-Agent": "MiniMaxCode",
        "Authorization": "Bearer " + access,
        "yy": md5(urllib.parse.quote(at, safe="") + "_{}" + md5(str(now)) + "ooui"),
        "x-timestamp": str(ts),
        "x-signature": md5(str(ts) + SIGN_SECRET),
    }
    return urllib.request.Request(origin + at, headers=headers)


def fetch_batches(access, uid, origins):
    """翻页取整本账本；读不全就报错，不拿半本账本算额度。"""
    now = int(time.time() * 1000)
    last_error = None
    for origin in origins:
        batches = []
        total = None
        try:
            for page in range(1, MAX_PAGES + 1):
                request = signed_request(origin, access, uid, page, now)
                with urllib.request.urlopen(request, timeout=TIMEOUT_S) as response:
                    body = json.loads(response.read().decode("utf-8"))
                if not isinstance(body, dict):
                    raise RuntimeError("积分接口没有返回 JSON 对象")
                details = body.get("details")
                if not isinstance(details, list):
                    details = (body.get("data") or {}).get("details")
                if not isinstance(details, list) or not isinstance(body.get("total_count"), int):
                    raise RuntimeError("积分接口没有返回 details / total_count")
                batches.extend(details)
                total = body["total_count"]
                if len(batches) >= total or not details:
                    break
            if total is None or len(batches) < total:
                raise RuntimeError("积分账本只读到一部分")
            return batches
        except (urllib.error.URLError, OSError, ValueError, RuntimeError) as error:
            last_error = error
            continue
    raise RuntimeError("积分接口打不通：%s" % (last_error,))


def summarize(batches, now_ms):
    total = 0.0
    left = 0.0
    soonest = None
    for batch in batches:
        if not isinstance(batch, dict):
            continue
        if batch.get("credit_type") not in (1, 2):
            continue
        granted = amount(batch.get("granted_amount"))
        rest = amount(batch.get("remaining_amount"), clamp_negative=True)
        expire = batch.get("expire_at_ms")
        if granted is None or rest is None or not isinstance(expire, (int, float)):
            continue
        if expire <= now_ms:
            continue
        total += granted
        left += min(rest, granted)
        if rest > 0 and (soonest is None or expire < soonest):
            soonest = expire
    if total <= 0:
        return None
    return {
        "remaining": round(left, 2),
        "limit": round(total, 2),
        "resets_at": int(soonest / 1000) if soonest else None,
    }


def main():
    auth_file = sys.argv[1] if len(sys.argv) > 1 else os.path.expanduser("~/.config/magpie/plugin-auth.json")
    origins = [o.strip() for o in (sys.argv[2] if len(sys.argv) > 2 else "").split(",") if o.strip()] or DEFAULT_ORIGINS
    try:
        access, uid = read_credentials(auth_file)
        batches = fetch_batches(access, uid, origins)
    except Exception as error:  # 取不到就报出来，面板显示数据不可用，不编数字
        print(json.dumps({"ok": False, "error": str(error)}, ensure_ascii=False))
        return
    summary = summarize(batches, int(time.time() * 1000))
    if summary is None:
        print(json.dumps({"ok": False, "error": "没有未过期的积分批次"}, ensure_ascii=False))
        return
    print(json.dumps({"ok": True, **summary}, ensure_ascii=False))


if __name__ == "__main__":
    main()
