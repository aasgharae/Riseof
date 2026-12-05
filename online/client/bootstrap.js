import { createRiseApi } from "./api.js?v=resource-authority-shop-20261205a";

const API_BASE = "https://rise-online-api.aasgharae.workers.dev";

export async function connectRiseOnline() {
  const telegram = window.Telegram?.WebApp;
  telegram?.ready?.();
  telegram?.expand?.();
  const initData = telegram?.initData || "";
  if (!initData) {
    throw new Error("برای ساخت حساب و دریافت سکه، بازی را از دکمه ورود داخل ربات تلگرام باز کن.");
  }
  const api = createRiseApi(API_BASE);
  const login = await api.loginWithTelegram(initData);
  const result = await api.snapshot("main");
  if (!result?.snapshot?.player_id) throw new Error("بازیکن در جهان اصلی پیدا نشد؛ ورود دوباره را امتحان کن.");
  const map = await api.map("main");
  if (!Array.isArray(map?.players)) throw new Error("فهرست بازیکنان جهان دریافت نشد.");
  return { api, user: login.user, player: { id: result.snapshot.player_id }, snapshot: { ...result.snapshot, resourceAuthority: !!result.resourceAuthority }, map };
}
