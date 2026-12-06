# RISE OF CLANS v2

بازسازی مستقل TypeScript با Cloudflare Workers و PostgreSQL/Neon.

## وضعیت
این شاخه اسکلت اجرایی و هسته اولیه دامنه را دارد؛ هنوز جایگزین کامل همه قابلیت‌های نسخه قدیمی نیست و برای انتشار بازیکنان آماده نیست.

## راه‌اندازی
1. در پوشه v2 وابستگی‌ها را نصب کنید: npm install
2. مهاجرت database/migrations/0001_core.sql را روی دیتابیس مستقل و خالی v2 اجرا کنید.
3. Secretهای DATABASE_URL و BOT_TOKEN را در تنظیمات Worker قرار دهید.
4. npm test و npm run typecheck را اجرا کنید.
5. npm run dev برای اجرای محلی.

## API پایه
GET /health؛ GET /api/v2/me؛ POST /api/v2/seasons/join؛ GET /api/v2/chat/players؛ POST /api/v2/chat/messages؛ GET /api/v2/chat/messages?with=<account-id>.
تمام endpointهای بازی به Telegram Mini App initData معتبر نیاز دارند. پاسخ‌ها no-store هستند و پیام خصوصی/وضعیت بازیکن cache نمی‌شود.

## موارد تکمیل‌نشده
موتور کامل اقتصاد، ساختمان، تولید، آموزش، نبرد، NPC، قبیله، نقشه، فرماندهان، مأموریت‌ها، پنل مدیریت، UI کامل Mini App، وضعیت خوانده‌شدن پیام‌ها، چرخه کامل پایان فصل، مهاجرت assetها و تست یکپارچگی Neon هنوز باید پیاده‌سازی و بررسی شوند. Deploy اصلی تا آن زمان ممنوع است.

آخرین تغییرات این شاخه باید از طریق CI بررسی شوند؛ اجرای مهاجرت‌ها فقط روی دیتابیس مستقل و خالی مجاز است.

CI اکنون تست‌های طلای فصلی، موجودی شروع فصل، سقف ارتش و جداسازی آیتم‌ها را روی PostgreSQL واقعی اجرا می‌کند.
