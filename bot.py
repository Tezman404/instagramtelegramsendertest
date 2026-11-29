"""Telegram webhook for @tsgerambot."""
import hmac
import logging
import os
from datetime import datetime
from threading import Lock
from time import monotonic
from zoneinfo import ZoneInfo

import jdatetime
import requests
from flask import Flask, abort, request

from instagram import CODE, detail, reels

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 65536
BOT = "tsgerambot"
LOCK = Lock()
GRID = []
GRID_TIME = None
CACHE = {}
TEHRAN = ZoneInfo("Asia/Tehran")
PERSIAN = str.maketrans("0123456789,", "۰۱۲۳۴۵۶۷۸۹٬")
WAITING = "⏳ در حال بررسی…"


def telegram(method, **data):
    token = os.environ["TELEGRAM_BOT_TOKEN"]
    response = requests.post(f"https://api.telegram.org/bot{token}/{method}", json=data, timeout=8)
    result = response.json()
    if not result.get("ok"):
        raise RuntimeError(f"Telegram {method}: {result.get('error_code')}")
    return result["result"]


def grid():
    global GRID, GRID_TIME
    with LOCK:
        if GRID_TIME is not None and monotonic() - GRID_TIME < 8:
            return GRID, True
        try:
            found = reels()
            if not found:
                raise RuntimeError("Empty reels grid")
            GRID, GRID_TIME = found, monotonic()
            return GRID, True
        except Exception as error:
            logging.warning("Instagram grid unavailable (%s)", type(error).__name__)
            return GRID, False


def stamp():
    local = datetime.now(TEHRAN)
    day = jdatetime.date.fromgregorian(date=local.date())
    return (day.strftime("%Y/%m/%d") + " ساعت " + local.strftime("%H:%M")).translate(PERSIAN)


def stats(code):
    items, fresh = grid()
    item = next((item for item in items if item["code"] == code), {})
    values = {"views": item.get("views") if fresh else None}
    try:
        values.update(detail(code))
    except Exception as error:
        logging.warning("Instagram reel unavailable (%s)", type(error).__name__)
    timestamp = stamp()
    with LOCK:
        old = CACHE.setdefault(code, {})
        if len(CACHE) > 200:
            CACHE.pop(next(iter(CACHE)))
        parts = []
        for field, label in (("views", "👁 بازدید"), ("likes", "❤️ لایک"), ("comments", "💬 کامنت")):
            value = values.get(field)
            if value is not None:
                old[field] = (value, timestamp)
                parts.append(f"{label} {value.translate(PERSIAN)}")
            elif field in old:
                saved, saved_at = old[field]
                parts.append(f"{label} {saved.translate(PERSIAN)} · آخرین ثبت {saved_at}")
            else:
                parts.append(f"{label} در دسترس نیست")
    return "\n".join([*parts, f"🕒 {timestamp} · تهران"])


def button(label, payload):
    return {"text": label, "callback_data": payload}


def keyboard(code, previous=None, following=None):
    rows = [[button("استعلام / به‌روزرسانی", "s:" + code)]]
    nav = []
    if previous:
        nav.append(button("قبلی", "p:" + previous))
    if following:
        nav.append(button("بعدی", "p:" + following))
    if nav:
        rows.append(nav)
    rows.append([{"text": "باز کردن ریلز", "url": f"https://www.instagram.com/reel/{code}/"}])
    return {"inline_keyboard": rows}


def inline(query):
    items, fresh = grid()
    results = []
    for item in items[:50]:
        code, cover = item["code"], item["cover"]
        if cover:
            results.append({
                "type": "photo", "id": code, "photo_url": cover, "thumbnail_url": cover,
                "title": item["title"], "caption": WAITING, "reply_markup": keyboard(code),
            })
    data = {"inline_query_id": query["id"], "results": results, "cache_time": 0, "is_personal": True}
    if not results:
        data["button"] = {"text": "فهرست در دسترس نیست · تلاش از پیوی", "start_parameter": "reels"}
    telegram("answerInlineQuery", **data)


def group_card(chat_id, code=None, message_id=None):
    items, fresh = grid()
    if not items:
        telegram("sendMessage", chat_id=chat_id, text="تب ریلز فعلاً در دسترس نیست. کمی بعد دوباره /start را بزن.")
        return
    index = next((i for i, item in enumerate(items) if item["code"] == code), 0)
    item = items[index]
    code = item["code"]
    previous = items[index - 1]["code"] if index else None
    following = items[index + 1]["code"] if index + 1 < len(items) else None
    markup = keyboard(code, previous, following)
    caption = f"ریلز {index + 1} از {len(items)} · {item['title']}"
    if not fresh:
        caption += "\nفهرست آخرین بارگذاری"
    if not item["cover"]:
        telegram("sendMessage", chat_id=chat_id, text=caption, reply_markup=markup)
    elif message_id:
        telegram("editMessageMedia", chat_id=chat_id, message_id=message_id,
                 media={"type": "photo", "media": item["cover"], "caption": caption}, reply_markup=markup)
    else:
        telegram("sendPhoto", chat_id=chat_id, photo=item["cover"], caption=caption, reply_markup=markup)


def update_stats(code, target, photo=True, markup=None, show_waiting=False):
    method, field = ("editMessageCaption", "caption") if photo else ("editMessageText", "text")
    markup = markup or keyboard(code)
    if show_waiting:
        try:
            telegram(method, **target, **{field: WAITING}, reply_markup=markup)
        except RuntimeError:
            pass
    report = stats(code)
    telegram(method, **target, **{field: report}, reply_markup=markup)


@app.get("/")
def health():
    return {"ok": True, "bot": BOT}


def verify_secret():
    expected = os.environ.get("TELEGRAM_WEBHOOK_SECRET", "")
    supplied = request.headers.get("X-Telegram-Bot-Api-Secret-Token", "")
    if not expected or not hmac.compare_digest(expected.encode(), supplied.encode()):
        abort(403)


@app.post("/probe")
def probe():
    verify_secret()
    items, fresh = grid()
    visible = [item for item in items if item["cover"] and item["views"]]
    return {"ok": bool(fresh and visible), "reels": len(items),
            "with_cover_and_views": len(visible),
            "sample": [{key: item[key] for key in ("code", "views")} for item in visible[:1]]}


@app.post("/webhook")
def webhook():
    verify_secret()
    update = request.get_json()
    if "inline_query" in update:
        inline(update["inline_query"])
    elif "chosen_inline_result" in update:
        chosen = update["chosen_inline_result"]
        if chosen.get("inline_message_id") and CODE.fullmatch(chosen["result_id"]):
            update_stats(chosen["result_id"], {"inline_message_id": chosen["inline_message_id"]})
    elif "callback_query" in update:
        callback = update["callback_query"]
        telegram("answerCallbackQuery", callback_query_id=callback["id"])
        action, _, code = callback.get("data", "").partition(":")
        if CODE.fullmatch(code):
            message = callback.get("message", {})
            if callback.get("inline_message_id"):
                if action == "s":
                    update_stats(code, {"inline_message_id": callback["inline_message_id"]}, show_waiting=True)
            elif message.get("chat"):
                chat_id, message_id = message["chat"]["id"], message["message_id"]
                if action == "p":
                    group_card(chat_id, code, message_id if message.get("photo") else None)
                elif action == "s":
                    update_stats(code, {"chat_id": chat_id, "message_id": message_id},
                                 photo=bool(message.get("photo")), markup=message.get("reply_markup"),
                                 show_waiting=True)
    elif "message" in update:
        message = update["message"]
        command = message.get("text", "").split(maxsplit=1)
        if command and command[0].lower() in ("/start", f"/start@{BOT}"):
            group_card(message["chat"]["id"])
    return {"ok": True}
