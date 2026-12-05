# زیرساخت آنلاین RISE — فاز پایه

این پوشه بک‌اند Cloudflare Worker را اضافه می‌کند. کلاینت فعلی بازی در ریشه مخزن همچنان نسخه محلی است؛ این فاز هنوز چندنفره کامل نیست و منطق بازی را از localStorage به سرور منتقل نکرده است.

## اجزا و API

- Cloudflare Worker: API و Telegram Webhook
- Neon PostgreSQL: کاربران، جهان‌ها، بازیکنان، کیف پول و دفترکل سکه
- Telegram Mini App: اعتبارسنجی HMAC برای initData و بررسی تاریخ اعتبار
- Session: توکن HMAC امضاشده با عمر محدود
- online/client/api.js: آداپتور اولیه ورود و دریافت snapshot

مسیرها:
- GET /api/health — سلامت Worker و دیتابیس
- POST /api/auth/telegram — ورود با initData تلگرام
- GET /api/me — حساب و بازیکنان
- GET /api/worlds — جهان‌های فعال
- GET /api/game/snapshot?world=main — snapshot بازیکن
- POST /telegram/webhook — وب‌هوک ربات با بررسی secret header
- POST /api/game/command با actionهای `collect`، `upgrade` و `train` — تولید، هزینه و صف ارتقا/آموزش را با ساعت سرور و state دیتابیس محاسبه می‌کند. هر فرمان باید `requestId` یکتای UUID داشته باشد؛ درخواست تکراری همان نتیجه قبلی را برمی‌گرداند.

## راه‌اندازی

1. در Neon یک پروژه PostgreSQL بساز.
2. به‌ترتیب فایل‌های `migrations/0001_init.sql` و `migrations/0002_game_engine.sql` را در SQL Editor دیتابیس اجرا کن. مهاجرت دوم جدول‌های فرمان‌های تکرارناپذیر، قبیله، اعضا، لشکرکشی و تابع اتمیک موتور بازی را می‌سازد.
3. در این پوشه اجرا کن:

   npm install
   npx wrangler login

4. Secretها را ثبت کن (مقادیر را در چت یا GitHub قرار نده):

   npx wrangler secret put DATABASE_URL
   npx wrangler secret put BOT_TOKEN
   npx wrangler secret put TELEGRAM_WEBHOOK_SECRET
   npx wrangler secret put SESSION_SECRET

5. APP_ORIGIN و TELEGRAM_WEBAPP_URL را در wrangler.toml با origin واقعی فرانت‌اند تنظیم کن.
6. Worker را منتشر کن:

   npm run deploy

7. وب‌هوک را با توکن تازه و secret تنظیم کن:

   curl -X POST "https://api.telegram.org/bot<NEW_BOT_TOKEN>/setWebhook" \
     -H "content-type: application/json" \
     -d '{"url":"https://<WORKER_SUBDOMAIN>.workers.dev/telegram/webhook","secret_token":"<TELEGRAM_WEBHOOK_SECRET>"}'

8. GET https://<WORKER_SUBDOMAIN>.workers.dev/api/health را بررسی کن.


## چرخه فصل و پاک‌سازی امن (Migration 023)

در نصب فعلی که مهاجرت‌های پایه و مهاجرت‌های Worker تا شماره 022 اجرا شده‌اند، فایل زیر را **یک‌بار در Neon SQL Editor** اجرا کن:

`worker/migrations/023_season_rollover_cleanup.sql`

این مهاجرت فقط جدول‌ها و تابع لازم را اضافه می‌کند؛ هنگام اجرای خودش هیچ پیشرفت بازیکنی را پاک نمی‌کند. Worker در `/api/health` تا وقتی جدول‌های برندگان/دستاوردها و تابع نهایی‌سازی موجود نباشند، schema را آماده اعلام نمی‌کند.

پایان فصل به این ترتیب انجام می‌شود:
1. رتبه‌بندی فصل قفل و ثبت می‌شود.
2. پاداش سکه و اسکین‌ها به بازیکنان پرداخت می‌شود؛ اگر پرداختی باقی مانده باشد پاک‌سازی انجام نمی‌شود.
3. ده رتبه اول در `season_winners` و افتخارات ویژه در `account_achievements` ثبت می‌شوند.
4. چت‌ها، گزارش‌های نبرد، لشکرکشی‌ها، عضویت قبیله‌ها، صف‌ها و رسیدهای موقت فصل حذف می‌شوند.
5. منابع، ساختمان‌ها، نیروها، توکن‌های فصلی، آمار و پیشرفت بازیکنان به حالت شروع فصل برمی‌گردد.
6. فصل بعد آغاز می‌شود.

**دارایی‌های دائمی حذف نمی‌شوند:** ردیف بازیکن و کیف پول او، دفترکل سکه، اسکین‌های دائمی، اسکین قلعه انتخاب‌شده و پروفایل/آواتار حفظ می‌شوند. شناسه بازیکن در جهان اصلی ثابت می‌ماند؛ به همین دلیل موجودی سکه و اسکین‌ها در چرخه فصل‌های همان جهان همراه حساب می‌مانند.

دستور مدیریتی `/season 45` نیز از همین روند تسویه و پاک‌سازی استفاده می‌کند و دیگر صرفاً شماره فصل را جلو نمی‌برد. از اجرای دستی دستورهای تغییر `worlds.season_number` خودداری کن؛ چون تسویه و پاک‌سازی را دور می‌زنند.

## امنیت

- توکن رباتی که قبلاً در گفتگو منتشر شده باید در BotFather باطل و جایگزین شود. فقط توکن تازه را در Cloudflare Secret ثبت کن.
- SESSION_SECRET و TELEGRAM_WEBHOOK_SECRET باید تصادفی، جداگانه و حداقل ۳۲ نویسه باشند.
- .dev.vars و فایل‌های .env در Git نادیده گرفته می‌شوند.
- شناسه عددی تلگرام هویت اصلی است؛ username ممکن است تغییر کند.
- کلاینت حق تعیین منابع، سکه، نتیجه نبرد، زمان ساخت یا مالکیت را ندارد.

## فازهای بعدی

1. اتصال رابط اصلی به ورود تلگرام و snapshot
2. تکمیل مهاجرت تولید منابع و زمان‌بندی به سرور (فرمان collect اکنون پیاده‌سازی اولیه دارد)
3. ارتقای ساختمان و صف آموزش با تراکنش و idempotency
4. لشکرکشی، مسیر‌یابی و نبرد کاملاً سروری
5. NPC، غار، گنج، مناطق باستانی و غارت
6. قبیله، پیام‌رسان، رتبه‌بندی و فصل‌های ۴۵ روزه
7. خرید سکه با ثبت تغییرات در gold_ledger
8. تست بار و پایش قبل از دعوت بازیکنان

## تست

   npm test

Cloudflare deployment trigger - 2026-11-29
