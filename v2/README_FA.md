# RISE OF CLANS v2

بازسازی مستقل بازی با TypeScript، Cloudflare Workers، Telegram Mini App و PostgreSQL/Neon. شاخه فعال توسعه: `rebuild-v2`.

## بخش‌های پیاده‌سازی‌شده در این شاخه

- حساب تلگرام و کیف پول دائمی سکه با دفترکل تغییرناپذیر.
- شارژ حداقل ۳۰۰۰ سکه در اولین ورود هر حساب به هر فصل؛ فقط کسری موجودی جبران می‌شود و موجودی ۳۰۰۰ یا بیشتر تغییر نمی‌کند.
- جداسازی موجودی آیتم‌های دائمی، فصلی و مناسبتی در جدول‌ها و triggerهای جداگانه.
- فصل‌های دقیقاً ۴۵ روزه؛ غول آخر از شروع روز ۴۲ تا پایان روز ۴۴ (۷۲ ساعت) فعال است.
- رتبه‌بندی وزنی فصل: ۷۰٪ آسیب غول آخر، ۱۵٪ کشتار ثبت‌شده تا پایان روز ۴۴ و ۱۵٪ تعداد قبایل فتح‌شده تا پایان روز ۴۴؛ امتیاز هر معیار نسبت به بهترین عملکرد همان فصل نرمال می‌شود.
- ثبت رویدادهای کشتار و فتح قبیله با کلید idempotency و اعتبارسنجی سمت دیتابیس؛ رنکینگ بازیکنان NPCها را شامل نمی‌شود.
- ساخت فصل بعد، آرشیو و پاداش‌های فصل با عملیات idempotent.
- منابع فصلی، ساختمان‌ها، صف ارتقا، آموزش نیرو، سقف کل ۱۰ میلیون سرباز و تولید بدون سقف ذخیره‌سازی.
- کاتالوگ ۱۳ نوع نیرو، ۱۰ نوع ساختمان، ۱۲ فرمانده و ۵ جناح NPC.
- ۶۰۰ سکونتگاه NPC برای فصل اولیه و تخصیص مختصات قلعه بازیکن بدون هم‌پوشانی.
- قبیله‌های فصلی، درخواست عضویت و چت قبیله.
- پیام خصوصی، فهرست قابل جست‌وجوی بازیکنان و مرتب‌سازی پیام‌ها از جدید به قدیم.
- چهار آواتار پایهٔ ثابت، اسکین‌های فصلی و قاب‌های دائمی پروفایل.
- پنل مالک، تنظیم سکه و مسدودسازی بازیکن، ثبت رخدادهای مدیریتی و صف اعلان عضو جدید به تلگرام مالک.
- رابط واکنش‌گرا برای قلعه، نقشه، ارتش، فرماندهان، قبیله، پیام‌رسان، حساب و مدیریت.
- پاسخ‌های API با `no-store` و غیرفعال بودن cache application-level برای داده‌های بازیکن.

## قرارداد مشترک کلاینت و Worker

- پکیج `packages/shared` مرجع مشترک تایپ‌های API، ورودی‌های فرمان و فرمول‌های نیرو/نبرد/فرمانده است. کلاینت و کد محاسباتی Worker مستقیماً همین فایل‌ها را import می‌کنند؛ مسیرهای قدیمی `packages/domain` فقط برای سازگاری re-export هستند.
- `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `useUnknownInCatchVariables`, `noImplicitReturns` و `noFallthroughCasesInSwitch` فعال‌اند. استفاده از `any` ممنوع است؛ ورودی JSON باید `unknown` تلقی و با guard اعتبارسنجی شود.
- فرمان نبرد از کلاینت فقط مختصات هدف، فرمانده انتخابی و کلید idempotency را می‌پذیرد. ارتش، دیوار، شیلد، منابع، تلفات، غنیمت و نتیجه نبرد نباید از کلاینت دریافت یا معتبر شمرده شوند.
- محاسبهٔ خالص نبرد در `apps/worker/src/battle-engine.ts` از همان فرمول‌های `packages/shared` استفاده می‌کند. این موتور فقط زمانی مجاز به اجراست که Worker داده‌های ارتش/دیوار/فرمانده را از دیتابیس خوانده باشد. ذخیرهٔ نتیجه، بررسی شیلد و اعمال تلفات/منابع باید در یک تراکنش سروری و با کنترل idempotency انجام شود.
- ضربه به غول فصل از قبل با تابع SQL سمت سرور محاسبه و ثبت می‌شود. موتور PvP و تسویهٔ اتمیک نبرد هنوز به endpoint اجرایی متصل نشده و تا تکمیل آن نباید PvP را آمادهٔ انتشار دانست.
- قانون شیلد: یک شیلد رایگان ۲۴ساعته فقط برای عضویتی که در ۲۴ ساعت اول فصل ساخته شود؛ هر اقدام خصمانهٔ آغازشده علیه بازیکن/قبیله باید در همان تراکنش تابع `prepare_hostile_action` را صدا بزند تا شیلد مهاجم مصرف و شیلد هدف بررسی شود. شیلد فعال، حمله و جاسوسی را مسدود می‌کند.
- خرید شیلد ۱۲ و ۲۴ ساعته از endpointهای `/api/v2/shield` و `/api/v2/shop/shield` آماده است؛ قیمت هر محصول در `seasonal_shield_products.gold_cost` تنظیم می‌شود و تا پیش از تعیین قیمت، محصول قابل خرید نیست. خریدها با reference یکتا و ledger طلا idempotent هستند.

## راه‌اندازی محلی

از پوشه `v2`:

```bash
npm install
npm run typecheck
npm test
npm run build:web
```

برای اجرای Worker:

```bash
npm run dev
```

## دیتابیس

**فقط یک دیتابیس Neon مستقل و خالی برای v2 استفاده کن.** دیتابیس نسخه قدیمی را به `DATABASE_URL` نسخه ۲ وصل نکن.

همه migrationها باید به ترتیب نام فایل اجرا شوند:

```bash
for migration in database/migrations/*.sql; do
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f "$migration" || exit 1
done
```

CI همین روند را روی PostgreSQL 17 تازه اجرا می‌کند و سپس آزمون‌های یکپارچگی SQL را اجرا می‌کند.

## تنظیمات Worker

در تنظیمات Cloudflare Worker نسخه preview، این secretها را جداگانه ثبت کن:

- `DATABASE_URL`: اتصال دیتابیس مستقل v2 در Neon.
- `BOT_TOKEN`: توکن ربات تلگرام.
- `TELEGRAM_WEBHOOK_SECRET`: رشته تصادفی محرمانه برای اعتبارسنجی webhook.
- `OWNER_TELEGRAM_ID`: شناسه عددی تلگرام مالک برای پنل مدیریت و اعلان‌ها.
- `TELEGRAM_WEBAPP_URL`: آدرس HTTPS نسخه منتشرشده رابط v2.

نمونه دستورها (مقادیر را خودت وارد کن):

```bash
wrangler secret put DATABASE_URL --env preview
wrangler secret put BOT_TOKEN --env preview
wrangler secret put TELEGRAM_WEBHOOK_SECRET --env preview
wrangler secret put OWNER_TELEGRAM_ID --env preview
wrangler secret put TELEGRAM_WEBAPP_URL --env preview
wrangler deploy --env preview
```

پس از انتشار رابط وب، webhook ربات باید با همان `TELEGRAM_WEBHOOK_SECRET` و آدرس Worker نسخه preview ثبت شود. قبل از آن، `/start` عمداً دکمه ورود را نشان نمی‌دهد تا کاربر به نسخه قدیمی یا مسیر اشتباه هدایت نشود.

## وضعیت انتشار

این شاخه هنوز جایگزین نسخه زنده نیست. CI و تست دیتابیس باید روی آخرین commit سبز باشند، رابط وب باید در نشانی مستقل v2 منتشر شود، سپس Worker preview به Neon مستقل وصل و سناریوهای ورود، شروع فصل، خرید سکه، پیام‌رسان، مدیریت و عملیات بازی به‌صورت end-to-end آزمایش شوند. تا آن زمان branch قدیمی و دیتابیس قدیمی دست‌نخورده باقی می‌مانند.

## API فعلی

- `GET /health`
- `POST /telegram/webhook`
- `GET /api/v2/me`, `GET /api/v2/game/state`, `POST /api/v2/seasons/join`
- `GET /api/v2/map`
- `POST /api/v2/buildings/upgrade`, `POST /api/v2/troops/train`
- `GET /api/v2/commanders`, `POST /api/v2/commanders/unlock`, `POST /api/v2/commanders/upgrade`
- `GET /api/v2/clans`, `POST /api/v2/clans/*`, `GET/POST /api/v2/clans/messages`
- `GET /api/v2/chat/players`, `GET /api/v2/chat/conversations`, `GET/POST /api/v2/chat/messages`, `POST /api/v2/chat/read`
- `GET /api/v2/cosmetics`, `POST /api/v2/profile/*`, `POST /api/v2/shop/profile-frame`
- مالک: `GET /api/v2/admin/overview`, `GET /api/v2/admin/players`, `POST /api/v2/admin/gold`, `POST /api/v2/admin/ban`

## مواردی که هنوز برای جایگزینی کامل نسخه قدیمی باید تکمیل شوند

موتور لشکرکشی و بازگشت نیرو، نبرد PvP/NPC و گزارش‌های نبرد، جاسوسی، غارت گنج و غار، بیمارستان و درمان، کمپ و کمین، حمله‌های NPC، لیدربورد هفتگی/فصلی کامل، مأموریت‌های روزانه و هفتگی و دستاوردها، خرید و انتقال کامل آیتم‌های فصلی، نمایش گرافیکی کامل نقشه و قلعه، و آزمون‌های end-to-end روی Cloudflare/Neon هنوز نیاز به پیاده‌سازی دارند. هیچ‌کدام از این قابلیت‌ها را نباید صرفاً به‌خاطر وجود جدول یا دکمه، تکمیل‌شده فرض کرد.

## استقرار مستقل نسخهٔ preview با GitHub Actions

تمام مراحل فقط از شاخهٔ `rebuild-v2` اجرا می‌شوند و Worker قدیمی `rise-online-api` را تغییر نمی‌دهند.

1. در GitHub → Settings → Secrets and variables → Actions، این Repository secrets را بساز:
   - `CLOUDFLARE_API_TOKEN`: توکن Cloudflare با دسترسی لازم برای Workers و در صورت استفاده از Pages، Cloudflare Pages.
   - `CLOUDFLARE_ACCOUNT_ID`: شناسه حساب Cloudflare.
   - `V2_DATABASE_URL`: اتصال دیتابیس Neon مستقل و خالی v2؛ این مقدار فقط برای اجرای migrationها در GitHub Actions است.
2. از Actions، ورک‌فلو `Prepare isolated RISE v2 database` را فقط یک‌بار اجرا کن. این workflow اگر دیتابیس حتی یک جدول عمومی داشته باشد متوقف می‌شود؛ دیتابیس قدیمی را به آن معرفی نکن.
3. در Cloudflare Worker با نام `rise-online-api-v2-preview`، secretهای `DATABASE_URL`، `BOT_TOKEN`، `TELEGRAM_WEBHOOK_SECRET`، `OWNER_TELEGRAM_ID` و `TELEGRAM_WEBAPP_URL` را تنظیم کن. `DATABASE_URL` باید به همان دیتابیس مستقل v2 اشاره کند. توکن ربات را تا پایان آزمون به ربات زندهٔ نسخه قدیمی متصل نکن.
4. در Actions، ورک‌فلو `Deploy RISE v2 preview` را اجرا کن. برای انتشار فقط Worker، ورودی‌های Pages را خالی بگذار. برای انتشار رابط وب، ابتدا یک پروژهٔ Cloudflare Pages مستقل بساز، سپس نام پروژه و URL عمومی Worker preview را در ورودی‌های `pages_project` و `api_base_url` بده.
5. پس از انتشار، آدرس Worker و Pages را بررسی و ورود تلگرام و عملیات را end-to-end آزمایش کن. ثبت webhook ربات و تغییر دکمهٔ ربات قدیمی، مرحلهٔ جداگانه و فقط پس از تأیید صریح مالک است.

**هشدار:** workflow قدیمی `Deploy RISE online Worker` همچنان نسخهٔ `cloudflare-foundation` را deploy می‌کند؛ برای v2 آن را اجرا نکن.
