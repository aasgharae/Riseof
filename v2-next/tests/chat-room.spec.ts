import { afterEach, describe, expect, it, vi } from "vitest";
import { ChatRoom } from "../apps/worker/src/chat-room.js";

class MemoryStorage {
  values = new Map<string, unknown>();
  alarm: number | null = null;
  async list<T>({ prefix = "" }: { prefix?: string } = {}) {
    return new Map([...this.values.entries()].filter(([key]) => key.startsWith(prefix))) as Map<string, T>;
  }
  async put(key: string, value: unknown) { this.values.set(key, value); }
  async delete(key: string) { return this.values.delete(key); }
  async setAlarm(at: number) { this.alarm = at; }
  async deleteAlarm() { this.alarm = null; }
}
function room(envInput: Record<string, string> = {}) {
  const storage = new MemoryStorage();
  const state = { storage } as unknown as DurableObjectState;
  const env = envInput as never;
  return { chat: new ChatRoom(state, env), storage };
}

describe("season-scoped ephemeral chat room", () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it("accepts messages and returns them without persisting to the game database", async () => {
    const { chat, storage } = room();
    const response = await chat.fetch(new Request("https://chat.internal/messages", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ senderId: "member-1", senderName: "فرمانروا", body: "سلام" })
    }));
    expect(response.status).toBe(201);
    expect(storage.values.size).toBe(1);
    const listed = await chat.fetch(new Request("https://chat.internal/messages"));
    const data = await listed.json() as { messages: Array<{ body: string; senderId: string }> };
    expect(data.messages).toHaveLength(1);
    expect(data.messages[0]?.body).toBe("سلام");
    expect(data.messages[0]?.senderId).toBe("member-1");
    expect(JSON.stringify(data)).not.toContain("expiresAt");
  });

  it("removes messages at the five-day expiry and clears the alarm", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-07T12:00:00.000Z"));
    const { chat, storage } = room();
    await chat.fetch(new Request("https://chat.internal/messages", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ senderId: "m1", senderName: "A", body: "temporary" })
    }));
    expect(storage.alarm).toBe(Date.now() + 5 * 24 * 60 * 60 * 1000);
    vi.setSystemTime(new Date("2026-12-12T12:00:01.000Z"));
    const listed = await chat.fetch(new Request("https://chat.internal/messages"));
    const data = await listed.json() as { messages: unknown[] };
    expect(data.messages).toHaveLength(0);
    expect(storage.values.size).toBe(0);
    expect(storage.alarm).toBeNull();
  });

  it("archives private and clan messages with conversation metadata", async () => {
    const telegramFetch = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal("fetch", telegramFetch);
    const { chat, storage } = room({ TELEGRAM_CHAT_ARCHIVE_ID: "-1001234567890", BOT_TOKEN: "test-token" });

    const privateMessage = await chat.fetch(new Request("https://chat.internal/messages", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({
        senderId: "m1", senderName: "Alice", body: "private message", archive: true,
        roomType: "direct", recipientId: "m2", recipientName: "Bob"
      })
    }));
    expect(privateMessage.status).toBe(201);
    expect(telegramFetch).toHaveBeenCalledTimes(1);
    const [privateUrl, privateInit] = telegramFetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(privateUrl).toContain("/bottest-token/sendMessage");
    expect(JSON.parse(String(privateInit.body)).chat_id).toBe("-1001234567890");
    expect(JSON.parse(String(privateInit.body)).text).toContain("گفتگوی خصوصی");
    expect(JSON.parse(String(privateInit.body)).text).toContain("Alice");
    expect(JSON.parse(String(privateInit.body)).text).toContain("Bob");
    expect(JSON.parse(String(privateInit.body)).text).toContain("private message");

    const clanMessage = await chat.fetch(new Request("https://chat.internal/messages", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({
        senderId: "m1", senderName: "Alice", body: "clan message", archive: true,
        roomType: "clan", recipientId: "c1", recipientName: "Wolves"
      })
    }));
    expect(clanMessage.status).toBe(201);
    expect(telegramFetch).toHaveBeenCalledTimes(2);
    const [, clanInit] = telegramFetch.mock.calls[1] as unknown as [string, RequestInit];
    expect(JSON.parse(String(clanInit.body)).text).toContain("گفتگوی قبیله‌ای");
    expect(JSON.parse(String(clanInit.body)).text).toContain("Wolves");
    expect(JSON.parse(String(clanInit.body)).text).toContain("clan message");
    expect([...storage.values.keys()].some(key => key.startsWith("archive:"))).toBe(false);
  });

  it("rejects empty and oversized messages", async () => {
    const { chat } = room();
    const empty = await chat.fetch(new Request("https://chat.internal/messages", {
      method: "POST", body: JSON.stringify({ senderId: "m1", senderName: "A", body: " " })
    }));
    const oversized = await chat.fetch(new Request("https://chat.internal/messages", {
      method: "POST", body: JSON.stringify({ senderId: "m1", senderName: "A", body: "x".repeat(501) })
    }));
    expect(empty.status).toBe(400);
    expect(oversized.status).toBe(400);
  });
});
