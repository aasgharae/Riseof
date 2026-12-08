export interface Env {
  DATABASE_URL: string;
  BOT_TOKEN: string;
  SESSION_SECRET: string;
  APP_ENV: "preview" | "test" | "production";
  APP_ORIGIN?: string;
  OWNER_TELEGRAM_ID?: string;
  TELEGRAM_MAX_AUTH_AGE_SECONDS?: string;
  TELEGRAM_CHAT_ARCHIVE_ID?: string;
  CHAT_ROOMS: DurableObjectNamespace;
  ASSETS?: { fetch(request: Request): Promise<Response> };
}
