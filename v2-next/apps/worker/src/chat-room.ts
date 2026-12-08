import type { Env } from "./env.js";

type ChatMessage = {
  id: string;
  senderId: string;
  senderName: string;
  body: string;
  roomType?: "clan" | "direct";
  recipientId?: string;
  recipientName?: string;
  created_at: string;
  expiresAt: number;
};

const RETENTION_MS = 5 * 24 * 60 * 60 * 1000;
const MAX_MESSAGES_PER_ROOM = 1000;
const MAX_MESSAGE_LENGTH = 500;

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export class ChatRoom {
  constructor(private readonly state: DurableObjectState, private readonly env: Env) {}

  private async prune(now = Date.now()): Promise<number | null> {
    const entries = await this.state.storage.list<ChatMessage>({ prefix: "message:" });
    let nextExpiry: number | null = null;
    const valid: Array<[string, ChatMessage]> = [];
    for (const [key, message] of entries) {
      if (!message || !Number.isFinite(message.expiresAt) || message.expiresAt <= now) {
        await this.state.storage.delete(key);
        continue;
      }
      valid.push([key, message]);
      nextExpiry = nextExpiry === null ? message.expiresAt : Math.min(nextExpiry, message.expiresAt);
    }
    if (valid.length > MAX_MESSAGES_PER_ROOM) {
      valid.sort((a, b) => a[1].expiresAt - b[1].expiresAt);
      const removeCount = valid.length - MAX_MESSAGES_PER_ROOM;
      for (let i = 0; i < removeCount; i++) await this.state.storage.delete(valid[i]![0]);
      const remaining = valid.slice(removeCount);
      nextExpiry = remaining.reduce<number | null>((min, item) =>
        min === null ? item[1].expiresAt : Math.min(min, item[1].expiresAt), null);
    }
    if (nextExpiry === null) await this.state.storage.deleteAlarm();
    else await this.state.storage.setAlarm(nextExpiry);
    return nextExpiry;
  }

  private async flushArchiveQueue(): Promise<void> {
    const chatId = this.env.TELEGRAM_CHAT_ARCHIVE_ID?.trim();
    const token = this.env.BOT_TOKEN;
    if (!chatId || !token) return;

    const pending = await this.state.storage.list<ChatMessage>({ prefix: "archive:" });
    for (const [key, message] of pending) {
      if (!message || message.expiresAt <= Date.now()) {
        await this.state.storage.delete(key);
        continue;
      }
      try {
        const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            chat_id: chatId,
            text: message.roomType === "direct"
              ? `گفتگوی خصوصی رایز\nفرستنده: ${message.senderName}\nگیرنده: ${message.recipientName || "بازیکن"}\nپیام: ${message.body}\nزمان: ${message.created_at}`
              : `گفتگوی قبیله‌ای رایز\nفرستنده: ${message.senderName}\nقبیله: ${message.recipientName || "نامشخص"}\nپیام: ${message.body}\nزمان: ${message.created_at}`
          })
        });
        const result = await response.json() as { ok?: boolean };
        if (!response.ok || result.ok !== true) {
          await this.state.storage.setAlarm(Date.now() + 60_000);
          break;
        }
        await this.state.storage.delete(key);
      } catch {
        // Keep the durable queue entry and retry it shortly.
        await this.state.storage.setAlarm(Date.now() + 60_000);
        break;
      }
    }
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const now = Date.now();
    await this.prune(now);

    if (request.method === "GET" && url.pathname === "/messages") {
      const entries = await this.state.storage.list<ChatMessage>({ prefix: "message:" });
      const messages = [...entries.values()]
        .filter(message => message.expiresAt > now)
        .sort((a, b) => a.created_at.localeCompare(b.created_at))
        .slice(-100)
        .map(({ expiresAt: _expiresAt, ...message }) => message);
      return Response.json({ messages });
    }

    if (request.method === "POST" && url.pathname === "/messages") {
      let body: unknown;
      try { body = await request.json(); } catch { return Response.json({ error: "invalid_json" }, { status: 400 }); }
      if (!isRecord(body)) return Response.json({ error: "invalid_message" }, { status: 400 });
      const senderId = typeof body.senderId === "string" ? body.senderId : "";
      const senderName = typeof body.senderName === "string" ? body.senderName.trim().slice(0, 80) : "";
      const messageBody = typeof body.body === "string"
        ? body.body.replace(/[\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F\\u007F]/g, "").trim()
        : "";
      if (!senderId || !senderName || !messageBody || messageBody.length > MAX_MESSAGE_LENGTH) {
        return Response.json({ error: "invalid_message" }, { status: 400 });
      }

      const recent = await this.state.storage.list<ChatMessage>({ prefix: "message:" });
      const recentFromSender = [...recent.values()].filter(item =>
        item.senderId === senderId && now - Date.parse(item.created_at) < 10_000
      ).length;
      if (recentFromSender >= 8) {
        return Response.json({ error: "chat_rate_limited" }, { status: 429 });
      }

      const createdAt = new Date(now).toISOString();
      const recipientId = typeof body.recipientId === "string" ? body.recipientId : undefined;
      const recipientName = typeof body.recipientName === "string" ? body.recipientName.slice(0, 80) : undefined;
      const message: ChatMessage = {
        id: crypto.randomUUID(),
        senderId,
        senderName,
        body: messageBody,
        roomType: body.roomType === "clan" ? "clan" : "direct",
        ...(recipientId !== undefined ? { recipientId } : {}),
        ...(recipientName !== undefined ? { recipientName } : {}),
        created_at: createdAt,
        expiresAt: now + RETENTION_MS
      };
      await this.state.storage.put("message:" + String(now).padStart(13, "0") + ":" + message.id, message);
      if (body.archive === true && this.env.TELEGRAM_CHAT_ARCHIVE_ID?.trim() && this.env.BOT_TOKEN) {
        await this.state.storage.put("archive:" + String(now).padStart(13, "0") + ":" + message.id, message);
      }
      await this.prune(now);
      await this.flushArchiveQueue();
      const { expiresAt: _expiresAt, ...publicMessage } = message;
      return Response.json({ message: publicMessage }, { status: 201 });
    }

    return Response.json({ error: "not_found" }, { status: 404 });
  }

  async alarm(): Promise<void> {
    await this.prune(Date.now());
    await this.flushArchiveQueue();
  }
}
