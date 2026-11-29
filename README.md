# tsgerambot on Cloudflare

مخزن را با شاخه main، مسیر ریشه، Build command خالی و Deploy command برابر npx wrangler deploy متصل کن. تنظیم Browser Run در wrangler.jsonc تعریف شده. Worker پس از Deploy در مسیر / مقدار revision برابر cloudflare-clean-v1 برمی‌گرداند.

داخل Cloudflare همان Worker، مقدار TELEGRAM_WEBHOOK_SECRET را در Settings → Variables and secrets به شکل Secret ثبت کن. نسخه محلی این مقدار را فقط در secret.txt کنار setup_webhook.py نگه دار. فایل توسط gitignore کنار گذاشته می‌شود.

در CMD اجرا کن: python setup_webhook.py --probe-only. آدرس Worker با انتهای /webhook را وارد کن. پاسخ پروب باید ok=True و sample.views داشته باشد. اگر ok=False بود، diagnostic تعداد لینک‌ها، کاورها و ویوها یا شکست Browser Run را نشان می‌دهد.

پس از موفقیت تست، TELEGRAM_BOT_TOKEN را در تنظیمات Secret Worker ثبت کن و python setup_webhook.py را بدون --probe-only اجرا کن. حساب BotFather باید متعلق به @tsgerambot باشد. بعد /start را در پیوی تست کن.
