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
- قبیله‌های فصلی، درخواست عضویت، پذیرش/رد درخواست توسط رهبر، مدیریت نقش افسر، اخراج عضو، ترک اتحاد و چت قبیله.
- پیام خصوصی، فهرست قابل جست‌وجوی بازیکنان و مرتب‌سازی پیام‌ها از جدید به قدیم.
- چهار آواتار پایهٔ ثابت، اسکین‌های فصلی و قاب‌های دائمی پروفایل.
- پنل مالک، تنظیم سکه و مسدودسازی بازیکن، ثبت رخدادهای مدیریتی و صف اعلان عضو جدید به تلگرام مالک.
- رابط واکنش‌گرا برای قلعه، نقشه، ارتش، فرماندهان، قبیله، پیام‌رسان، حساب و مدیریت.
- موتور نبرد سمت سرور برای PvP و NPC، جاسوسی، تلفات، غنیمت، گزارش محرمانه، قفل تصرف NPC و اعلان خصوصی حمله.
- لشکرکشی زمان‌دار، تسریع حرکت با سکه، تسویهٔ اتمیک در زمان رسیدن و جلوگیری از مصرف دوبارهٔ نیروها.
- بیمارستان با تبدیل بخشی از تلفات به مجروح، صف درمان با هزینهٔ غذا و بازگشت نیروها به ارتش آماده.
- مخفیگاه با محافظت مرحله‌ای از منابع در برابر غارت.
- اردوگاه موقت روی خانهٔ خالی نقشه، حرکت نیروها به اردوگاه، بازگشت/انقضای خودکار و احتساب نیروهای اردوگاه در سقف ۱۰ میلیون؛ کمین بازیکن علیه اردوگاه دشمن با محاسبه تلفات، مجروحان، گزارش محرمانه و اعلان به مالک اردوگاه.
- حمله خودکار NPC به قلعه: انتخاب سکونتگاه نزدیک و متناسب با سطح قلعه، حداکثر یک حمله در ۲۴ ساعت، هشدار ۱۵ دقیقه‌ای، لغو با شیلد فعال، محاسبه دفاع ارتش و دیوار، غارت محدود منابع و کاهش غارت به‌وسیله مخفیگاه.
- فروشگاه فصلی با کیف پول و دفترکل جدا از سکه دائمی؛ نشان فصلی از مأموریت‌ها (روزانه ۱ و هفتگی ۴)، قیمت اسکین‌های فرمانروا ۲۰ تا ۳۶ و قلعه ۲۸ تا ۴۰ نشان، و عدم انتقال موجودی و خریدهای فصلی به فصل بعد.
- مأموریت‌های روزانه و هفتگی، پیشرفت مبتنی بر رویدادهای سرور، دریافت idempotent پاداش سکه و نشان فصلی و دستاوردهای دائمی حساب.
- رتبه‌بندی هفتگی مستقل از رتبه‌بندی نهایی فصل؛ NPCها در رتبه‌بندی بازیکنان وارد نمی‌شوند.
- جلوگیری از پردازش تکراری آپدیت‌های Telegram webhook و امکان تلاش مجدد برای پردازش‌های نیمه‌تمام.
- پاسخ‌های API با `no-store` و غیرفعال بودن cache application-level برای داده‌های بازیکن.

## قرارداد مشترک کلاینت و Worker

- پکیج `packages/shared` مرجع مشترک تایپ‌های API، ورودی‌های فرمان و فرمول‌های نیرو/نبرد/فرمانده است. کلاینت و کد محاسباتی Worker مستقیماً همین فایل‌ها را import می‌کنند؛ مسیرهای قدیمی `packages/domain` فقط برای سازگاری re-export هستند.
- `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `useUnknownInCatchVariables`, `noImplicitReturns` و `noFallthroughCasesInSwitch` فعال‌اند. استفاده از `any` ممنوع است؛ ورودی JSON باید `unknown` تلقی و با guard اعتبارسنجی شود.
- فرمان نبرد از کلاینت فقط مختصات هدف، فرمانده انتخابی و کلید idempotency را می‌پذیرد. ارتش، دیوار، شیلد، منابع، تلفات، غنیمت و نتیجه نبرد نباید از کلاینت دریافت یا معتبر شمرده شوند.
- محاسبهٔ نبرد و تسویهٔ منابع/تلفات در توابع SQL سمت سرور انجام می‌شود؛ endpointهای حمله، جاسوسی و رسیدن لشکر به همین توابع متصل‌اند. کلاینت فقط هدف، ترکیب نیرو و کلید idempotency را ارسال می‌کند و نتیجهٔ نهایی را تعیین نمی‌کند.
- موتور نبرد خالص در `apps/worker/src/battle-engine.ts` و قراردادهای `packages/shared` برای محاسبات قابل‌آزمون نگهداری می‌شوند؛ منبع حقیقت وضعیت بازیکن، ارتش، شیلد، غنیمت و تلفات دیتابیس است.
- تلفات نبرد و ضربه به غول فصل از مسیر recovery عبور می‌کنند؛ ۳۵٪ تلفات واجد شرایط به مجروح تبدیل می‌شود و بیمارستان آن‌ها را درمان می‌کند.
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

برای دیتابیس تازه، همه migrationها باید به ترتیب نام فایل اجرا شوند. دیتابیس مستقل Neon نسخهٔ V2 اکنون migrationهای ۰۰۰۱ تا ۰۰۲۷ را دارد؛ migrationهای ۰۰۲۵ تا ۰۰۲۷ در workflow مستقل با تراکنش واحد اعمال و بررسی ساختار آن با موفقیت انجام شده است. برای اجرای مجدد/بازیابی، از Actions ورک‌فلو `Apply RISE V2 gameplay completion migrations (0025-0027)` استفاده کن؛ اجرای دوباره به‌دلیل DDL و توابع idempotent امن است.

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
- `GET /api/v2/map`, `GET /api/v2/marches`, `POST /api/v2/marches/launch`, `POST /api/v2/marches/speed-up`
- `POST /api/v2/battle/action`, `GET /api/v2/battle/reports`
- `POST /api/v2/camps/launch`, `POST /api/v2/camps/recall`, `POST /api/v2/camps/ambush`
- `POST /api/v2/buildings/upgrade`, `POST /api/v2/troops/train`, `GET /api/v2/activities`, `POST /api/v2/hospital/heal`
- `POST /api/v2/quests/claim`, `POST /api/v2/achievements/claim`, `GET /api/v2/leaderboard/weekly`, `GET /api/v2/npc-raids`
- `GET /api/v2/commanders`, `POST /api/v2/commanders/unlock`, `POST /api/v2/commanders/upgrade`
- `GET /api/v2/clans`, `GET /api/v2/clans/me`, `POST /api/v2/clans/*`, `GET/POST /api/v2/clans/messages`, مدیریت اعضا و نقش‌ها
- `GET /api/v2/chat/players`, `GET /api/v2/chat/conversations`, `GET/POST /api/v2/chat/messages`, `POST /api/v2/chat/read`
- `GET /api/v2/cosmetics`, `POST /api/v2/profile/*`, `POST /api/v2/shop/profile-frame`, `GET /api/v2/shop/seasonal`, `POST /api/v2/shop/seasonal/purchase`
- مالک: `GET /api/v2/admin/overview`, `GET /api/v2/admin/players`, `POST /api/v2/admin/gold`, `POST /api/v2/admin/ban`

## مواردی که هنوز برای جایگزینی کامل نسخه قدیمی باید تکمیل شوند

برای جایگزینی کامل نسخهٔ قدیمی هنوز این موارد باقی مانده‌اند: تکمیل دارایی‌های گرافیکی اختصاصی قلعه/فرمانده/لشکر و جزئیات بصری نقشه، و آزمون end-to-end روی Cloudflare Worker + Pages + Telegram + Neon. حمله NPC، کمین اردوگاه و فروشگاه فصلی اکنون در دیتابیس، Worker و رابط کاربری پیاده‌سازی شده‌اند؛ بااین‌حال تا انتشار Preview و اجرای سناریوهای واقعی چندبازیکنه، آن‌ها را آمادهٔ انتشار عمومی تلقی نکن.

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
