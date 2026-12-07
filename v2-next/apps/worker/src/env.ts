export interface Env {
  DATABASE_URL: string;
  BOT_TOKEN: string;
  SESSION_SECRET: string;
  APP_ENV: "preview" | "test" | "production";
  TELEGRAM_MAX_AUTH_AGE_SECONDS?: string;
  ASSETS?: { fetch(request: Request): Promise<Response> };
}
