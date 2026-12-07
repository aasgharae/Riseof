import type { ClassicDrawerId, ClassicSheetId } from "./contracts.js";

export interface ClassicDrawerItem {
  readonly id: ClassicDrawerId;
  readonly label: string;
  readonly icon: string;
  readonly sheet: ClassicSheetId;
  readonly group: "player" | "kingdom" | "social" | "system";
}

/**
 * Canonical registry for the existing classic drawer.
 * IDs and destinations intentionally match the current index.html/app.js contract.
 * Rendering, labels, CSS, gestures and sheet content stay owned by the classic UI.
 */
export const CLASSIC_DRAWER_ITEMS = [
  { id: "profile", label: "پروفایل من", icon: "assets/ui/profile.svg", sheet: "profile", group: "player" },
  { id: "quests", label: "دستاوردها و مأموریت‌ها", icon: "assets/ui/quests.svg", sheet: "quests", group: "player" },
  { id: "board", label: "جدول رده‌بندی", icon: "assets/ui/trophy.svg", sheet: "board", group: "player" },
  { id: "empire", label: "امپراتوری", icon: "assets/ui/empire.svg", sheet: "empire", group: "kingdom" },
  { id: "clan", label: "قبیله و اتحادها", icon: "assets/ui/clan.svg", sheet: "clan", group: "social" },
  { id: "msgs", label: "پیام‌ها", icon: "assets/ui/messages.svg", sheet: "msgs", group: "social" },
  { id: "reports", label: "تاریخچه نبردها", icon: "assets/ui/reports.svg", sheet: "reports", group: "social" },
  { id: "shop", label: "فروشگاه", icon: "assets/ui/shop.svg", sheet: "shop", group: "kingdom" },
  { id: "settings", label: "تنظیمات بازی", icon: "⚙️", sheet: "settings", group: "system" },
  { id: "admin", label: "پنل مدیریت", icon: "🛡️", sheet: "admin", group: "system" },
  { id: "help", label: "راهنمای بازی", icon: "assets/ui/book.svg", sheet: "help", group: "system" }
] as const satisfies readonly ClassicDrawerItem[];

export function drawerItem(id: ClassicDrawerId): ClassicDrawerItem | undefined {
  return CLASSIC_DRAWER_ITEMS.find((item) => item.id === id);
}

export function sheetForDrawerItem(id: ClassicDrawerId): ClassicSheetId | undefined {
  return drawerItem(id)?.sheet;
}
