# ادغام کلاینت Canvas با موتور یکپارچه V2

## اصل طراحی
کلاینت اصلی، همان پروژه کلاسیک موجود در ریشه مخزن است؛ این شاخه از `classic-gameplay-integration` ساخته شده و فایل‌های رابط/گرافیک را از همان شاخه به ارث برده است. مسیر `v2-next/` موتور جدید است و جایگزین رابط کاربری نیست.

## فایل‌هایی که باید حفظ شوند
- `index.html`, `style.css`, `app.js`
- `js/renderer.js`, `js/castles.js`, `js/buildings.js`, `js/scenery.js`, `js/mapdetail.js`, `js/maplandmarks.js`
- `assets/**` و تمام منوها، پنل‌ها، داک و شیت‌های موجود
- `frontend-ts/runtime/**` و قراردادهای TypeScript فعلی

هیچ PixiJS یا بازطراحی UI در این مسیر اضافه نمی‌شود. Canvas 2D حفظ می‌شود.

## مرز کلاینت و سرور
کلاینت فقط این موارد را نگه می‌دارد:
- camera/zoom/pan و رسم Canvas
- باز و بسته کردن منوها و نمایش اطلاعات
- فرم انتخاب هدف، فرمانده و تعداد نیرو
- انیمیشن‌های نمایشی و شمارش معکوس تقریبی برای UX

سرور و دیتابیس تنها مرجع معتبر این موارد هستند:
- هویت، عضویت فصل و مالکیت قلعه/NPC
- موجودی طلا و منابع و تمام ledgerها
- سطح ساختمان و صف ارتقا
- ارتش آماده، نیروهای در حال آموزش، مجروحان و درمان
- فرماندهان و ارتقاهای آن‌ها
- حرکت لشکر، زمان رسیدن، نتیجه نبرد، تلفات، غنیمت و تصرف
- اتحاد، پیام‌ها، مأموریت و رتبه‌بندی

## لایه سازگاری UI
API قدیمی Canvas در `frontend-ts/runtime/online/api.js` قراردادهای مورد استفاده رابط را مشخص می‌کند. تا وقتی endpointهای معادل V2 پیاده‌سازی و تست نشده‌اند، `frontend-ts/runtime/online/bootstrap.js` و API زنده تغییر نمی‌کنند.

لایه سازگاری جدید باید همان شکل داده‌ای را به رابط بدهد، ولی پشت صحنه به endpointهای نسخه‌دار V2 وصل شود. این کار مانع بازنویسی همه منوها می‌شود و اجازه می‌دهد منوها یکی‌یکی به API جدید مهاجرت کنند.

## ترتیب اتصال
1. Auth و bootstrap: Telegram initData → account → world/season membership → snapshot.
2. Snapshot adapter: تبدیل ردیف‌های نرمال‌شده دیتابیس به قرارداد state فعلی Canvas.
3. Economy/Buildings/Training: collect، upgrade، train، cancel و speed-up با idempotency.
4. Map: viewport-based NPC/player data و clustering در zoom-out؛ ۶۰۰ NPC و تا ۵۰۰ بازیکن واقعی.
5. March/Combat: launch/recall/speed-up، settlement زمان‌دار، نبرد سرور و گزارش.
6. Social/progression: clans، chat، quests، achievements، leaderboard، cosmetics و admin.
7. حذف مسیر قدیمی فقط بعد از تست کامل preview؛ نه قبل از آن.

## خط قرمز انتشار
- این شاخه به Worker یا Neon زنده اشاره نمی‌کند.
- webhook ربات در هیچ workflow این شاخه تغییر نمی‌کند.
- preview باید Worker، Pages و Neon مستقل داشته باشد.
- cutover به ربات زنده مرحله‌ای جدا با تأیید صریح مالک است.
