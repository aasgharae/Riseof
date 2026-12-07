# معماری هدف V2

## مرزبندی دامنه‌ها

- Identity: Telegram initData verification، accounts، ban state، session context.
- World: worlds، 45-day seasons، season memberships، map coordinates.
- Economy: permanent gold wallet + immutable gold ledger; seasonal resource wallet + resource ledger.
- Construction: building catalog, building instances, construction queues.
- Army: troop catalog, troop stacks, training queues, hospital/wounded stacks.
- Command: commanders, unlocks, progression, march composition.
- World map: NPC settlements, player castles, camps, map region queries and level-of-detail.
- Warfare: march lifecycle, scouting, PvP/PvE resolution, casualty/recovery, loot, battle reports.
- Social: clans, membership roles, applications, clan chat, private messages.
- Progression: quests, achievements, weekly and seasonal rankings.
- Commerce: permanent cosmetics, seasonal items, shop, idempotent purchases.
- Operations: admin audit, notifications, webhook inbox, scheduled settlement.

## قواعد تراکنش

1. هر فرمان بازی یک request idempotency key دارد.
2. هر تغییر پول/منبع با ledger append-only ثبت می‌شود.
3. عملیات حساس ردیف‌های لازم را با ترتیب قفل ثابت می‌گیرند.
4. settlement صف‌ها با `FOR UPDATE SKIP LOCKED` انجام می‌شود.
5. وضعیت نهایی نبرد فقط در تابع/سرویس سمت سرور محاسبه و ثبت می‌شود.
6. ورودی کلاینت هرگز شامل نتیجه نبرد، منابع قابل اعتماد، مالکیت یا تعداد نیروهای قطعی نیست.
7. Telegram webhook ابتدا در inbox با update_id یکتا ثبت و سپس پردازش می‌شود.

## کارایی نقشه

- API نقشه فقط viewport/bounds و سطح جزئیات را می‌گیرد.
- در zoom-out، خوشه‌بندی و نماد جناح به‌جای رندر کامل جزئیات قلعه استفاده می‌شود.
- در zoom-in، assetهای قلعه و ساختمان‌ها بارگذاری می‌شوند.
- مسیر لشکرها فقط برای viewport فعال و با تعداد محدود نقطه ارسال می‌شود.
- NPCها و بازیکنان از یک قرارداد مکانی مشترک ولی نوع/مالکیت مجزا استفاده می‌کنند.
- هیچ حلقه رندر یا انیمیشن نباید برای ۱۱۰۰ موجودیت، هر فریم query شبکه یا ساخت آبجکت سنگین انجام دهد.

## جداسازی محیط‌ها

- production legacy: فقط `cloudflare-foundation` و Neon فعلی.
- V2 rewrite preview: دیتابیس Neon مستقل V2 + Worker و Pages preview مستقل.
- secrets نام‌گذاری‌شده و جدا؛ هیچ fallback خودکار به DATABASE_URL تولیدی مجاز نیست.
