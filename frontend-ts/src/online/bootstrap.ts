import { createRiseApi } from "./api.js";
import type { LegacyOnlineSession, TelegramMiniAppUser } from "../contracts.js";

declare global {
  interface Window {
    Telegram?: {
      WebApp?: {
        initData?: string;
        ready?: () => void;
        expand?: () => void;
      };
    };
  }
}

const API_BASE = "https://rise-online-api.aasgharae.workers.dev";

function bootStatus(message: string, isError = false): void {
  const gate = document.getElementById("onlineGate");
  const node = gate?.querySelector<HTMLElement>("[data-online-message]");
  if (gate) {
    gate.classList.toggle("has-error", !!isError);
  }
  if (node) {
    node.hidden = false;
    node.textContent = message;
  }
}

async function bootStep<T>(
  label: string,
  task: () => Promise<T>,
  timeoutMs = 18000
): Promise<T> {
  bootStatus(label);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      Promise.resolve().then(task),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(label + " (مهلت پاسخ سرور تمام شد)")),
          timeoutMs
        );
      })
    ]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

export async function connectRiseOnline(): Promise<LegacyOnlineSession> {
  const telegram = window.Telegram?.WebApp;
  telegram?.ready?.();
  telegram?.expand?.();
  const initData = telegram?.initData || "";
  if (!initData) {
    throw new Error("برای ساخت حساب و دریافت سکه، بازی را از دکمه ورود داخل ربات تلگرام باز کن.");
  }

  const api = createRiseApi(API_BASE);
  const login = await bootStep(
    "مرحله ۱ از ۳: ورود امن به حساب تلگرام…",
    () => api.loginWithTelegram(initData)
  );
  const result = await bootStep(
    "مرحله ۲ از ۳: دریافت اطلاعات قلعه…",
    () => api.snapshot("main")
  );
  if (!result.snapshot?.player_id) {
    throw new Error("بازیکن در جهان اصلی پیدا نشد؛ ورود دوباره را امتحان کن.");
  }

  const map = await bootStep(
    "مرحله ۳ از ۳: دریافت نقشه جهان…",
    () => api.map("main")
  );
  if (!Array.isArray(map?.players)) {
    throw new Error("فهرست بازیکنان جهان دریافت نشد.");
  }

  bootStatus("اطلاعات دریافت شد؛ در حال ساخت نقشه بازی…");
  return {
    api,
    user: login.user as TelegramMiniAppUser,
    player: { id: result.snapshot.player_id },
    snapshot: { ...result.snapshot, resourceAuthority: !!result.resourceAuthority },
    map
  };
}
