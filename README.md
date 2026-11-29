# ربات @tsgerambot روی Cloudflare

این پروژه برای تب عمومی Reels پیج @bmepulsetech است. Worker با JavaScript نوشته شده و اسکریپت ثبت Webhook با Python اجرا می‌شود. نیازی به Render یا Meta Developer نیست.

## ۱. استقرار Worker

ZIP را باز کن. ترمینال را در پوشه‌ای باز کن که wrangler.jsonc داخل آن است. با Node.js نسخه ۲۲ یا جدیدتر اجرا کن.

```sh
npm install
npx wrangler login
npx wrangler deploy
```

حساب Cloudflare خودت را در مرورگر انتخاب کن. آدرس workers.dev را که Wrangler چاپ می‌کند یادداشت کن. می‌توانی فایل‌ها را در GitHub هم بگذاری. wrangler.jsonc اتصال BROWSER را هنگام Deploy تعریف می‌کند.

## ۲. آزمون اینستاگرام بدون توکن تلگرام

```sh
python -c "import secrets; print(secrets.token_urlsafe(32))"
npx wrangler secret put TELEGRAM_WEBHOOK_SECRET
python setup_webhook.py --probe-only
```

خروجی دستور اول را در اعلان دستور دوم وارد کن. اسکریپت آدرس Worker با انتهای /webhook و همان secret را می‌پرسد. در ویندوز می‌توانی به جای python از py استفاده کنی. خروجی موفق باید شامل ok=True و sample شامل شناسه و عدد بازدید باشد. وجود sample یعنی Worker هم کاور و هم ویو را برای دست‌کم یک ریلز پیدا کرده است.

اگر ok=False بود، در Cloudflare Logs یا با npx wrangler tail علت را بررسی کن. پیام «No reel cards with views» یعنی صفحه‌ای که Cloudflare دیده کارت با عدد قابل خواندن نداشته است. برای خطای 429، پشت سر هم امتحان نکن. پلن رایگان ۱۰ دقیقه اجرای مرورگر در روز و یک Quick Action در هر ۱۰ ثانیه دارد. فهرست اخیر در هر مرکز داده حداکثر ۲۵ ثانیه برای پاسخ سریع استفاده می‌شود. آخرین داده موجود ممکن است هنگام خطا همراه زمان ثبت نمایش داده شود. Cache ذخیره دائمی نیست.

## ۳. اتصال تلگرام بعد از موفقیت آزمون

```sh
npx wrangler secret put TELEGRAM_BOT_TOKEN
python setup_webhook.py
```

توکن کامل BotFather را فقط در اعلان Wrangler و اسکریپت محلی وارد کن. اسکریپت دوباره پروب را اجرا می‌کند و بعد تطابق شناسه 9240941585 و نام @tsgerambot را بررسی می‌کند. بین دو اجرای پروب دست‌کم ۱۰ ثانیه فاصله بگذار. توکن و secret را در GitHub نگذار.

در BotFather، /setinline را فعال کن و /setinlinefeedback را روی 100% بگذار. در Saved Messages نام @tsgerambot را با یک فاصله تایپ کن. روی کاور بزن. اگر «در حال بررسی» باقی ماند، دکمه استعلام را بزن. در گروه ربات را اضافه کن و /start@tsgerambot را برای کارت تصویری بفرست.

ویو از تب Reels، لایک و کامنت از صفحه همان ریلز و زمان استعلام به تقویم شمسی و ساعت تهران نمایش داده می‌شوند. استعلام پست عکس و آلبوم در این نسخه پوشش داده نشده است.
