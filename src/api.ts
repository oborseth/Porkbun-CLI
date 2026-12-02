/**
 * The HTTP layer. Every command is one call to the Porkbun JSON API.
 *
 * Credentials go in the body on POST (what the API documents) and in headers on
 * GET, so a read command never needs a body at all.
 */
import type { Creds } from "./auth.js";

export const DEFAULT_BASE = process.env.PORKBUN_API_URL || "https://api.porkbun.com/api/json/v3";

export interface CallOptions {
  method: string;
  path: string;                       // already has its path params filled in
  body?: Record<string, unknown>;
  query?: Record<string, string>;
  creds: Creds;
  userAgent: string;
  timeoutMs?: number;
}

export interface CallResult {
  status: number;
  json: any;
  requestId?: string;
}

export async function call(o: CallOptions): Promise<CallResult> {
  const url = new URL(DEFAULT_BASE + o.path);
  for (const [k, v] of Object.entries(o.query || {})) if (v !== undefined) url.searchParams.set(k, v);

  const headers: Record<string, string> = { "User-Agent": o.userAgent, Accept: "application/json" };
  const init: RequestInit = { method: o.method, headers };

  if (o.method === "GET" || o.method === "DELETE") {
    headers["X-API-Key"] = o.creds.apikey;
    headers["X-Secret-API-Key"] = o.creds.secretapikey;
  } else {
    headers["Content-Type"] = "application/json";
    init.body = JSON.stringify({ ...(o.body || {}), apikey: o.creds.apikey, secretapikey: o.creds.secretapikey });
  }

  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), o.timeoutMs ?? 60_000);
  init.signal = ac.signal;

  let res: Response;
  try {
    res = await fetch(url, init);
  } catch (e: any) {
    if (e?.name === "AbortError") throw new Error(`timed out after ${(o.timeoutMs ?? 60_000) / 1000}s: ${o.method} ${o.path}`);
    throw new Error(`request failed: ${e?.message || e}`);
  } finally {
    clearTimeout(timer);
  }

  const text = await res.text();
  let json: any;
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    // An HTML error page from an edge or a proxy, not from the API. Say which.
    throw new Error(`non-JSON response (HTTP ${res.status}) from ${url.pathname}: ${text.slice(0, 180)}`);
  }
  return { status: res.status, json, requestId: json?.requestId };
}
