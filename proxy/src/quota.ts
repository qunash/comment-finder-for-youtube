export type Client = "extension" | "site";
export type Refusal = "dailyLimitExceeded" | "userDailyLimitExceeded";

export interface Budget {
  daily: number;
  siteShare: number;
  perIp: Record<Client, number>;
}

export interface QuotaNamespace {
  idFromName(name: string): unknown;
  get(id: unknown): {
    fetch(input: string, init?: RequestInit): Promise<Response>;
  };
}

interface SqlStorage {
  exec(query: string, ...bindings: unknown[]): {
    toArray(): Array<Record<string, unknown>>;
  };
}

interface DurableObjectStateLike {
  storage: {
    sql: SqlStorage;
  };
}

type QuotaMessage =
  | { op: "charge"; client: Client; ip: string; budget: Budget; now: number }
  | { op: "exhaust"; budget: Budget; now: number };

const TOTAL = "all";

const pacific = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Los_Angeles",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

const parts = (now: Date): Record<string, string> =>
  Object.fromEntries(pacific.formatToParts(now).map((p) => [p.type, p.value]));

export function quotaDay(now: Date = new Date()): string {
  const p = parts(now);
  return `${p.year}-${p.month}-${p.day}`;
}

export function secondsToReset(now: Date = new Date()): number {
  const p = parts(now);
  return 86400 - (Number(p.hour) * 3600 + Number(p.minute) * 60 + Number(p.second));
}

async function ipKey(ip: string, now: Date): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${quotaDay(now)}:${ip}`));
  return [...new Uint8Array(digest).slice(0, 12)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function send(namespace: QuotaNamespace, message: QuotaMessage): Promise<Response> {
  const response = await namespace.get(namespace.idFromName("youtube")).fetch("https://quota/", {
    body: JSON.stringify(message),
    method: "POST",
  });
  if (!response.ok) throw new Error(`quota object answered ${response.status}`);
  return response;
}

export async function charge(
  namespace: QuotaNamespace,
  client: Client,
  ip: string,
  budget: Budget,
  now: Date = new Date(),
): Promise<Refusal | null> {
  return (
    await send(namespace, { op: "charge", client, ip: await ipKey(ip, now), budget, now: now.getTime() })
  ).json() as Promise<Refusal | null>;
}

export async function exhaust(namespace: QuotaNamespace, budget: Budget, now: Date = new Date()): Promise<void> {
  await send(namespace, { op: "exhaust", budget, now: now.getTime() });
}

export class Quota {
  private readonly sql: SqlStorage;

  constructor(state: DurableObjectStateLike) {
    this.sql = state.storage.sql;
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS usage (day TEXT NOT NULL, key TEXT NOT NULL, units INTEGER NOT NULL, PRIMARY KEY (day, key))",
    );
  }

  private units(day: string, key: string): number {
    return Number(this.sql.exec("SELECT units FROM usage WHERE day = ? AND key = ?", day, key).toArray()[0]?.units ?? 0);
  }

  private set(day: string, key: string, units: number): void {
    this.sql.exec(
      "INSERT INTO usage (day, key, units) VALUES (?, ?, ?) ON CONFLICT (day, key) DO UPDATE SET units = excluded.units",
      day,
      key,
      units,
    );
  }

  async fetch(request: Request): Promise<Response> {
    const message = (await request.json()) as QuotaMessage;
    const day = quotaDay(new Date(message.now));
    const total = this.units(day, TOTAL);
    if (message.op === "exhaust") {
      this.set(day, TOTAL, Math.max(total, message.budget.daily));
      return Response.json(null);
    }

    const { budget, client } = message;
    const key = `${client}:${message.ip}`;
    const mine = this.units(day, key);
    if (client === "site" && total >= budget.daily * budget.siteShare) return Response.json("dailyLimitExceeded");
    if (mine >= budget.perIp[client]) return Response.json("userDailyLimitExceeded");
    if (total === 0) this.sql.exec("DELETE FROM usage WHERE day <> ?", day);
    this.set(day, TOTAL, total + 1);
    this.set(day, key, mine + 1);
    return Response.json(null);
  }
}
