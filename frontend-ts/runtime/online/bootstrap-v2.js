import { createRiseV2Api } from "./api-v2.js?v=boot-timeout-20261208";

function status(message, isError = false) {
  const gate = document.getElementById("onlineGate");
  const node = gate?.querySelector("[data-online-message]");
  if (gate) gate.classList.toggle("has-error", isError);
  if (node) { node.hidden = false; node.textContent = message; }
}

export async function connectRiseOnlineV2() {
  const telegram = window.Telegram?.WebApp;
  telegram?.ready?.();
  telegram?.expand?.();
  const initData = telegram?.initData || "";
  if (!initData) throw new Error("برای ورود به نسخه جدید، بازی را از دکمه ورود ربات تلگرام باز کن.");

  const apiBase = window.RISE_V2_API_BASE || "";
  const api = createRiseV2Api(apiBase);
  status("نسخه جدید: احراز هویت امن تلگرام…");
  const login = await api.loginWithTelegram(initData);
  status("نسخه جدید: دریافت قلعه و وضعیت فصل…");
  const result = await api.snapshot("main");
  if (!result.snapshot?.player_id || !result.snapshot?.state) {
    throw new Error("وضعیت قلعه در سرور V2 پیدا نشد.");
  }
  status("نسخه جدید: دریافت نقشه جهان…");
  const map = await api.map("main");
  if (!Array.isArray(map?.players) || !Array.isArray(map?.npcSettlements)) {
    throw new Error("داده نقشه V2 ناقص است.");
  }
  const pirateEvent = await api.pirateEvent("main");
  status("اطلاعات نسخه جدید دریافت شد؛ در حال آماده‌سازی Canvas…");
  return {
    api,
    user: login.user,
    streak: login.streak || { currentStreak: 0, bestStreak: 0, totalActiveDays: 0, rewards: [] },
    player: { id: result.snapshot.player_id },
    snapshot: { ...result.snapshot, resourceAuthority: !!result.resourceAuthority },
    map,
    pirateEvent
  };
}
