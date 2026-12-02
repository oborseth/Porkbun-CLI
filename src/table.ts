/**
 * `--table`: the same result, laid out for a person.
 *
 * JSON stays the default because that is what pipes and agents want. This is
 * for the moment you are reading your own DNS records in a terminal and do not
 * want to pipe through jq to see them.
 *
 * The API returns one object per endpoint, with the interesting part under a
 * different key each time (records, domains, forwards, invoices...). Rather
 * than keep a map of endpoint to key, find the first array of objects in the
 * response and lay that out; fall back to key/value for a flat object.
 */
const SKIP = new Set(["status", "message", "requestId", "sandbox", "limits", "ttlRemaining", "next_action", "cloudflare"]);
const MAX_CELL = 48;

function cell(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "object") return JSON.stringify(v);
  const s = String(v);
  return s.length > MAX_CELL ? s.slice(0, MAX_CELL - 1) + "…" : s;
}

function rowsOf(data: any): { rows: Record<string, unknown>[]; label: string } | null {
  if (Array.isArray(data) && data.every((x) => x && typeof x === "object")) return { rows: data, label: "" };
  if (!data || typeof data !== "object") return null;
  for (const [k, v] of Object.entries(data)) {
    if (SKIP.has(k)) continue;
    if (Array.isArray(v) && v.length && v.every((x) => x && typeof x === "object")) return { rows: v as Record<string, unknown>[], label: k };
  }
  return null;
}

export function toTable(data: any): string {
  const found = rowsOf(data);

  if (!found) {
    // A flat result (ping, balance, a single record): key then value, one per
    // line. Still a table, just a narrow one.
    const entries = Object.entries(data || {}).filter(([k]) => !SKIP.has(k) || k === "message");
    if (!entries.length) return String(data ?? "");
    const w = Math.max(...entries.map(([k]) => k.length));
    return entries.map(([k, v]) => `${k.padEnd(w)}  ${cell(v)}`).join("\n");
  }

  const { rows, label } = found;
  // Union of keys, in first-seen order, so a row missing a field does not
  // silently drop the column for everyone else.
  const cols: string[] = [];
  for (const r of rows) for (const k of Object.keys(r)) if (!cols.includes(k)) cols.push(k);

  const widths = cols.map((c) => Math.max(c.length, ...rows.map((r) => cell(r[c]).length)));
  const line = (cells: string[]) => cells.map((c, i) => c.padEnd(widths[i])).join("  ").trimEnd();

  const out = [
    line(cols.map((c) => c.toUpperCase())),
    line(widths.map((w) => "-".repeat(w))),
    ...rows.map((r) => line(cols.map((c) => cell(r[c])))),
  ];
  if (label) out.push("", `${rows.length} ${label}`);
  return out.join("\n");
}
