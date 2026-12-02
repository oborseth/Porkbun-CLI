/**
 * Credentials. The API takes a key pair, so there is no browser sign-in to do:
 * environment first (what CI and coding agents use), then the file written by
 * `porkbun auth login`.
 *
 * Keys are never accepted as command-line flags. Arguments show up in `ps` and
 * in shell history, and a leaked API key can register domains.
 */
import { readFileSync, writeFileSync, mkdirSync, chmodSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";

export interface Creds { apikey: string; secretapikey: string }

export function configPath(): string {
  const base = process.env.XDG_CONFIG_HOME || join(homedir(), ".config");
  return join(base, "porkbun", "config.json");
}

export function loadCreds(): Creds | null {
  const envKey = process.env.PORKBUN_API_KEY;
  const envSecret = process.env.PORKBUN_SECRET_API_KEY || process.env.PORKBUN_SECRET_KEY;
  if (envKey && envSecret) return { apikey: envKey, secretapikey: envSecret };

  const p = configPath();
  if (existsSync(p)) {
    try {
      const j = JSON.parse(readFileSync(p, "utf8"));
      if (j.apikey && j.secretapikey) return { apikey: j.apikey, secretapikey: j.secretapikey };
    } catch { /* fall through to the error below */ }
  }
  return null;
}

export function saveCreds(c: Creds): string {
  const p = configPath();
  mkdirSync(dirname(p), { recursive: true, mode: 0o700 });
  writeFileSync(p, JSON.stringify(c, null, 2) + "\n", { mode: 0o600 });
  chmodSync(p, 0o600);   // explicit: an existing file keeps its old mode otherwise
  return p;
}

export const MISSING_CREDS =
  "No API credentials.\n" +
  "  Set PORKBUN_API_KEY and PORKBUN_SECRET_API_KEY, or run: porkbun auth login\n" +
  "  Create a key pair at https://porkbun.com/account/api\n" +
  "  Sandbox keys (pk1_sb_...) work the same way and touch nothing real.";
