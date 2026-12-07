export interface Env {
  DATABASE_URL: string;
  APP_ENV: "preview" | "test" | "production";
  ASSETS?: { fetch(request: Request): Promise<Response> };
}
