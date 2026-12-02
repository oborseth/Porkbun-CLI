/**
 * "A newer version is available" — one line, at most once a day.
 *
 * A generated CLI goes stale in a way an ordinary one does not: an old install
 * does not merely miss a flag, it offers an older COMMAND SET, so a command
 * that exists on the API comes back as "unknown command". That is a confusing
 * failure, and the person hitting it has no reason to suspect their install.
 *
 * Deliberately invisible when it would be noise:
 *   - never on stdout, so pipes and jq are untouched
 *   - not at all when stdout is not a terminal, or CI is set: scripts and
 *     coding agents get nothing
 *   - at most one check a day, cached beside the config
 *   - never blocks: a slow or offline registry is dropped silently
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { configPath } from "./auth.js";
import { note } from "./out.js";

const DAY = 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 1500;

const stampPath = () => join(dirname(configPath()), "update-check.json");

function lastCheck(): { at: number; latest?: string } {
  try { return JSON.parse(readFileSync(stampPath(), "utf8")); } catch { return { at: 0 }; }
}

function remember(latest: string | undefined): void {
  try {
    mkdirSync(dirname(stampPath()), { recursive: true, mode: 0o700 });
    writeFileSync(stampPath(), JSON.stringify({ at: Date.now(), latest: latest ?? null }));
  } catch { /* a cache we cannot write is not worth an error */ }
}

/** Compare dotted versions without pulling in semver for one comparison. */
function newer(a: string, b: string): boolean {
  const pa = a.split(".").map((n) => parseInt(n, 10) || 0);
  const pb = b.split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] ?? 0) > (pb[i] ?? 0)) return true;
    if ((pa[i] ?? 0) < (pb[i] ?? 0)) return false;
  }
  return false;
}

export async function maybeNoteUpdate(current: string, pkg: string): Promise<void> {
  if (!process.stdout.isTTY || !process.stderr.isTTY) return;
  if (process.env.CI || process.env.PORKBUN_NO_UPDATE_CHECK) return;

  const prev = lastCheck();
  if (Date.now() - (prev.at || 0) < DAY) {
    if (prev.latest && newer(prev.latest, current)) tell(prev.latest, current, pkg);
    return;
  }

  let latest: string | undefined;
  try {
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), TIMEOUT_MS);
    const res = await fetch(`https://registry.npmjs.org/${pkg}/latest`, {
      signal: ac.signal, headers: { Accept: "application/vnd.npm.install-v1+json" },
    });
    clearTimeout(t);
    if (res.ok) latest = (await res.json() as any)?.version;
  } catch { /* offline, slow, blocked: say nothing */ }

  remember(latest);
  if (latest && newer(latest, current)) tell(latest, current, pkg);
}

function tell(latest: string, current: string, pkg: string): void {
  note(`A newer ${pkg} is available: ${current} -> ${latest}. Commands are generated from the API, so an old install can be missing commands that exist.\n  npm install --global ${pkg}@latest     (PORKBUN_NO_UPDATE_CHECK=1 silences this)`);
}
