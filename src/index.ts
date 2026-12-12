#!/usr/bin/env node
/**
 * porkbun — the official Porkbun CLI.
 *
 * Commands are generated from the same OpenAPI spec that produces the docs and
 * the MCP server, so the three cannot drift apart. The hand-written part is
 * only what a generator cannot know: credentials, confirmation, output shape.
 */
import { createInterface } from "node:readline";
import { COMMANDS, API_VERSION, type Command, type Field } from "./generated.js";
import { loadCreds, saveCreds, configPath, MISSING_CREDS } from "./auth.js";
import { call } from "./api.js";
import { login } from "./login.js";
import { maybeNoteUpdate } from "./update.js";
import { result, note, fail, setTableMode } from "./out.js";

const VERSION = "0.3.1";
const PKG = "@porkbunllc/cli";
const UA = `porkbun-cli/${VERSION}`;

// ─── argument parsing ────────────────────────────────────────────────────────
interface Parsed { positional: string[]; flags: Record<string, string | boolean> }

function parseArgs(argv: string[]): Parsed {
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) { positional.push(a); continue; }
    const body = a.slice(2);
    if (body === "") { positional.push(...argv.slice(i + 1)); break; }   // `--` ends flags
    const eq = body.indexOf("=");
    if (eq !== -1) { flags[body.slice(0, eq)] = body.slice(eq + 1); continue; }
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith("--")) { flags[body] = next; i++; }
    else flags[body] = true;
  }
  return { positional, flags };
}

const truthy = (v: unknown) => v === true || v === "true" || v === "1" || v === "yes";

// ─── help ────────────────────────────────────────────────────────────────────
function groups(): string[] { return [...new Set(COMMANDS.map((c) => c.group))].sort(); }

function rootHelp(): void {
  note(`porkbun ${VERSION} — Porkbun from your terminal (API ${API_VERSION}, ${COMMANDS.length} commands)

  Not sure of the command?  porkbun commands "add an A record"

USAGE
  porkbun <group> <command> [arguments] [--flags]

GROUPS
${groups().map((g) => `  ${g.padEnd(12)}${COMMANDS.filter((c) => c.group === g).length} commands`).join("\n")}

OTHER
  porkbun commands "<task>"  find a command from a plain-language description
                             (porkbun search also works; for domains use domain check)
  porkbun schema <command>    the method, path, arguments and body fields
  porkbun login               get a key pair: approve it in your browser
  porkbun auth login          store a pair you already have (from the environment)
  porkbun auth status         check the stored credentials

EVERY COMMAND
  --dry-run     validate without changing anything (the API checks it for real
                where it can; otherwise the request is printed, unsent)
  --force       skip the confirmation prompt on a destructive or paid command
  --json-body   raw JSON object merged into the request body, for fields with
                no flag of their own
  --table       lay the result out for a person instead of printing JSON

  Results go to stdout; notes, prompts and errors go to stderr, so a pipe gets
  nothing but the JSON.

CREDENTIALS
  PORKBUN_API_KEY and PORKBUN_SECRET_API_KEY, or ${configPath()}
  Keys: https://porkbun.com/account/api   Docs: https://porkbun.com/cli`);
}

function groupHelp(g: string): void {
  const cs = COMMANDS.filter((c) => c.group === g).sort((a, b) => a.verb.localeCompare(b.verb));
  note(`porkbun ${g} — ${cs.length} commands\n`);
  for (const c of cs) {
    const marks = [c.cost ? "$" : "", c.destructive ? "!" : ""].join("");
    note(`  ${(c.verb + (marks ? " " + marks : "")).padEnd(30)}${c.summary}`);
  }
  note(`\n  $ spends money   ! destructive (both prompt unless --force)\n  porkbun ${g} <command> --help   for arguments`);
}

function commandHelp(c: Command): void {
  note(`porkbun ${c.name} — ${c.summary}\n`);
  if (c.description) note(c.description + "\n");
  note(`  ${c.method} ${c.path}`);
  if (c.pathParams.length) {
    note("\nARGUMENTS (in order)");
    for (const p of c.pathParams) note(`  <${p.name}>${p.required ? "" : " (optional)"}  ${p.description}`);
  }
  const flags = [...c.body, ...c.query.map((q) => ({ ...q, type: "string", enum: undefined } as Field))];
  if (flags.length) {
    note("\nFLAGS");
    for (const f of flags) {
      const label = `--${f.name}${f.type === "boolean" ? "" : " <" + f.type + ">"}`;
      note(`  ${label.padEnd(26)}${f.required ? "(required) " : ""}${f.description}`);
      if ((f as Field).enum) note(`  ${"".padEnd(26)}one of: ${(f as Field).enum!.join(", ")}`);
    }
  }
  if (c.cost) note("\n  Spends money. Prompts unless --force.");
  else if (c.destructive || c.confirm) note("\n  Destructive. Prompts unless --force.");
  if (c.supportsDryRun) note("  Supports --dry-run (validated by the API, nothing changed).");
}

// ─── discovery ───────────────────────────────────────────────────────────────
// Plain-language words rarely match the API's own verbs: people type "add",
// the spec says "create". Without this, `search "add an A record"` ranked
// `email add-forward` above `dns create`, which is the wrong answer to a
// question about DNS.
const SYNONYMS: Record<string, string[]> = {
  add: ["create", "new"], create: ["add", "new"], make: ["create"],
  remove: ["delete"], rm: ["delete"], del: ["delete"], destroy: ["delete"],
  show: ["get", "retrieve", "list"], view: ["get", "retrieve"], read: ["get", "retrieve"],
  list: ["get", "retrieve", "all"], change: ["edit", "update"], modify: ["edit", "update"],
  set: ["edit", "update"], rename: ["edit", "update"], buy: ["create", "register"],
  purchase: ["create", "register"], renew: ["renew"], move: ["transfer"],
  record: ["dns"], records: ["dns"], subdomain: ["dns"], nameserver: ["ns", "nameservers"],
  cert: ["ssl", "certificate"], certificate: ["ssl"], mailbox: ["email"], inbox: ["email"],
  site: ["hosting"], website: ["hosting"], page: ["hosting"],
};
const STOP = new Set(["a", "an", "the", "my", "for", "to", "of", "in", "on", "at", "and", "or", "is", "it", "me", "do", "how", "i", "with", "from", "that", "this"]);

function search(q: string): void {
  const query = q.trim();
  // `porkbun search example.com` is almost certainly someone asking whether a
  // domain is available, not someone looking for a command.
  if (/^[a-z0-9][a-z0-9-]*(\.[a-z0-9-]+)+$/i.test(query)) {
    note(`"${query}" looks like a domain name. To check availability:\n\n    porkbun domain check ${query}\n\nTo find a command, describe the task: porkbun commands "add an A record"`);
    process.exit(1);
  }

  const words = query.toLowerCase().split(/[^a-z0-9*]+/).filter((t) => t && !STOP.has(t));
  if (!words.length) fail('usage: porkbun commands "add an A record"');

  const scored = COMMANDS.map((c) => {
    const name = c.name.toLowerCase();
    const summary = c.summary.toLowerCase();
    const hay = `${name} ${c.operationId} ${summary} ${c.description}`.toLowerCase();
    let score = 0, matched = 0;

    for (const w of words) {
      const forms = [w, ...(SYNONYMS[w] || [])];
      // Best single hit per word, so a synonym never beats a literal match.
      let best = 0;
      for (const f of forms) {
        const literal = f === w;
        if (new RegExp(`\\b${f}\\b`).test(name)) best = Math.max(best, literal ? 10 : 7);
        else if (new RegExp(`\\b${f}\\b`).test(summary)) best = Math.max(best, literal ? 6 : 4);
        else if (hay.includes(f)) best = Math.max(best, literal ? 2 : 1);
      }
      if (best) { score += best; matched++; }
    }
    if (!matched) return { c, score: 0 };

    // Matching more of what was asked beats matching one word loudly.
    score *= matched / words.length;
    // A read command is the safer guess when the words are ambiguous.
    if (c.safe) score += 0.5;
    return { c, score };
  }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score || a.c.name.localeCompare(b.c.name)).slice(0, 5);

  if (!scored.length) { note(`no command matches "${q}". Try: porkbun --help`); process.exit(1); }
  result(scored.map((x) => ({ command: `porkbun ${x.c.name}`, summary: x.c.summary })));
}

function schema(name: string): void {
  const c = COMMANDS.find((x) => x.name === name || x.operationId === name);
  if (!c) fail(`unknown command "${name}". Try: porkbun search "${name}"`);
  result({
    command: `porkbun ${c.name}`, operationId: c.operationId, method: c.method, path: c.path,
    summary: c.summary, pathParams: c.pathParams, query: c.query, body: c.body,
    spendsMoney: c.cost, destructive: c.destructive, supportsDryRun: c.supportsDryRun,
  });
}

// ─── confirmation ────────────────────────────────────────────────────────────
async function confirm(c: Command, target: string): Promise<boolean> {
  // Non-interactive is the common case for CI and agents: refuse rather than
  // assume, the same way `cf` does, so an unattended run can never spend money
  // or delete something because nobody was there to say no.
  if (!process.stdin.isTTY || !process.stderr.isTTY || process.env.CI) {
    note(`Aborted. "porkbun ${c.name}" ${c.cost ? "spends money" : "is destructive"} and needs --force when nothing can answer a prompt.`);
    return false;
  }
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  const answer = await new Promise<string>((res) =>
    rl.question(`${c.cost ? "Spends money" : "Destructive"}: ${c.summary}${target ? ` (${target})` : ""}. Continue? [y/N] `, (a) => { rl.close(); res(a); }));
  return /^y(es)?$/i.test(answer.trim());
}

// ─── running a generated command ─────────────────────────────────────────────
async function run(c: Command, p: Parsed): Promise<never> {
  if (truthy(p.flags.help) || truthy(p.flags.h)) { commandHelp(c); process.exit(0); }

  // path params, positionally, in spec order
  const args = p.positional.slice(2);
  let path = c.path;
  const filled: Record<string, string> = {};
  for (let i = 0; i < c.pathParams.length; i++) {
    const def = c.pathParams[i];
    // A bare `--domain` with no value parses as boolean true; that is a missing
    // value, not a domain called "true".
    const val: string | boolean | undefined = args[i] ?? p.flags[def.name];
    if (val === undefined || typeof val === "boolean") {
      if (def.required) fail(`missing <${def.name}>\n  usage: porkbun ${c.name} ${c.pathParams.map((x) => "<" + x.name + ">").join(" ")}\n  porkbun ${c.name} --help`);
      continue;
    }
    filled[def.name] = String(val);
    path = path.replace(`{${def.name}}`, encodeURIComponent(String(val)));
  }
  if (/\{[^}]+\}/.test(path)) fail(`missing argument in path ${c.path}\n  porkbun ${c.name} --help`);

  // body from flags, typed by the spec
  const body: Record<string, unknown> = {};
  for (const f of c.body) {
    let v = p.flags[f.name];
    if (v === undefined) continue;
    if (f.type === "boolean") body[f.name] = truthy(v);
    else if (f.type === "integer" || f.type === "number") {
      const n = Number(v);
      if (!Number.isFinite(n)) fail(`--${f.name} must be a number, got "${String(v)}"`);
      body[f.name] = n;
    } else if (f.type === "array") {
      // JSON ('["a.com","b.com"]') or a plain comma list (a.com,b.com).
      const raw = String(v).trim();
      if (raw.startsWith("[")) {
        try { body[f.name] = JSON.parse(raw); }
        catch (e: any) { fail(`--${f.name} is not a valid JSON array: ${e.message}`); }
      } else body[f.name] = raw.split(",").map((x) => x.trim()).filter((x) => x !== "");
    } else if (f.type === "object") {
      try { body[f.name] = JSON.parse(String(v)); }
      catch (e: any) { fail(`--${f.name} must be a JSON object: ${e.message}`); }
    } else body[f.name] = String(v);
  }
  if (p.flags["json-body"] && typeof p.flags["json-body"] === "string") {
    try { Object.assign(body, JSON.parse(p.flags["json-body"] as string)); }
    catch (e: any) { fail(`--json-body is not valid JSON: ${e.message}`); }
  }
  for (const f of c.body) {
    if (f.required && body[f.name] === undefined && !truthy(p.flags["dry-run"]))
      fail(`missing --${f.name} (required)\n  porkbun ${c.name} --help`);
  }

  const query: Record<string, string> = {};
  for (const q of c.query) if (p.flags[q.name] !== undefined) query[q.name] = String(p.flags[q.name]);

  const wantsDryRun = truthy(p.flags["dry-run"]);

  // A dry run the API cannot check is still useful: show exactly what would be
  // sent. No credentials needed, nothing leaves the machine.
  if (wantsDryRun && !c.supportsDryRun) {
    note(`${c.name} has no server-side validation; printing the request instead of sending it.`);
    result({ command: `porkbun ${c.name}`, method: c.method, path, pathParams: filled, query, body, sent: false });
    process.exit(0);
  }
  if (wantsDryRun) body.dryRun = true;

  if ((c.cost || c.destructive || c.confirm) && !wantsDryRun && !truthy(p.flags.force) && !truthy(p.flags.yes)) {
    if (!(await confirm(c, Object.values(filled)[0] || ""))) process.exit(1);
  }

  const creds = loadCreds();
  if (!creds) fail(MISSING_CREDS);

  let res;
  try {
    res = await call({ method: c.method, path, body: c.method === "GET" || c.method === "DELETE" ? undefined : body, query, creds, userAgent: UA });
  } catch (e: any) {
    fail(e.message);
  }

  const j = res.json;
  // The API says what went wrong, including next_action for agents. Put the
  // whole envelope on stdout so a script keeps the error code and the hint.
  if (j?.status === "ERROR" || res.status >= 400) {
    result(j);
    const hint = recovery(j) ?? (j?.next_action?.hint ? `\n  ${j.next_action.hint}` : "");
    note(`${j?.code ? j.code + ": " : ""}${j?.message || "HTTP " + res.status}${hint}${res.requestId ? `\n  requestId ${res.requestId}` : ""}`);
    process.exit(1);
  }
  result(j);
  process.exit(0);
}


/**
 * Some failures have a single obvious next command. The API already returns the
 * facts (shortfall, whether a card is on file, how much would cover the order);
 * the hint carrying them is written for an agent reading JSON, so a person at a
 * terminal gets a paragraph where a command would do.
 *
 * Running out of credit mid-purchase is the one that matters: it is the step
 * where a registrar feels clumsy next to one holding a card on file.
 */
function recovery(j: any): string | null {
  if (j?.code !== "INSUFFICIENT_FUNDS") return null;

  const money = (c: unknown) => (typeof c === "number" ? "$" + (c / 100).toFixed(2) : null);
  const cover = typeof j.topUpAmountToCover === "number" ? j.topUpAmountToCover : null;
  const lines: string[] = [];

  const short = money(j.shortfall);
  if (short) {
    const detail = money(j.balance) ? " (balance " + money(j.balance) + ", cost " + money(j.cost) + ")" : "";
    lines.push("  Short by " + short + detail + ".");
  }

  if (j.topUpAvailable && cover) {
    lines.push("  A payment method is saved on this account. To charge it and continue:");
    lines.push("");
    lines.push("      porkbun account topup-credit --amount " + cover);
    lines.push("");
    lines.push("  That charges the card on file, so be sure the account holder expects it.");
  } else if (j.topUpAvailable) {
    lines.push("  A payment method is saved: porkbun account topup-credit --amount <cents>");
  } else {
    lines.push("  No payment method is saved, so credit has to come from elsewhere:");
    lines.push("      porkbun account topup-mpp      the account holder's card, paid by an agent wallet");
    lines.push("      porkbun account topup-crypto   USDC over x402, or a link they can pay");
    lines.push("      or add credit at https://porkbun.com/account/credit");
  }
  lines.push("  Then run the same command again.");
  return "\n" + lines.join("\n");
}

// ─── entry ───────────────────────────────────────────────────────────────────
async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const p = parseArgs(argv);
  const [a, b] = p.positional;

  setTableMode(truthy(p.flags.table));

  if (truthy(p.flags.version) || a === "version") { result({ cli: VERSION, api: API_VERSION, commands: COMMANDS.length }); return; }
  if (!a || ((truthy(p.flags.help) || truthy(p.flags.h)) && !b)) { if (!a) rootHelp(); else if (groups().includes(a)) groupHelp(a); else rootHelp(); return; }

  if (a === "help") { if (b && groups().includes(b)) groupHelp(b); else rootHelp(); return; }
  // "commands" rather than "search": people reasonably expect `porkbun search`
  // to look up a DOMAIN. `search` still works, and a query that looks like a
  // domain name is answered with the command they actually wanted.
  if (a === "commands" || a === "search") { search(p.positional.slice(1).join(" ")); return; }
  if (a === "schema") { schema(p.positional.slice(1).join(" ")); return; }

  // `porkbun login` is the front door: it asks the API for a key pair and waits
  // for the account holder to approve it in a browser. `auth login` keeps
  // working for the case where you already hold a pair in the environment.
  if (a === "login" || (a === "auth" && b === "login" && !process.env.PORKBUN_API_KEY)) {
    await login({ name: typeof p.flags.name === "string" ? p.flags.name : undefined, json: truthy(p.flags.json), userAgent: UA });
    return;
  }

  if (a === "auth") {
    if (b === "login") {
      const key = process.env.PORKBUN_API_KEY, secret = process.env.PORKBUN_SECRET_API_KEY;
      if (!key || !secret) fail("Set PORKBUN_API_KEY and PORKBUN_SECRET_API_KEY, then run `porkbun auth login` to store them,\n  or run `porkbun login` to approve a new key pair in your browser.");
      const where = saveCreds({ apikey: key, secretapikey: secret });
      note(`Saved to ${where} (mode 0600).`);
      return;
    }
    if (b === "status") {
      const creds = loadCreds();
      if (!creds) fail(MISSING_CREDS);
      const res = await call({ method: "POST", path: "/ping", creds, userAgent: UA, body: {} });
      result(res.json);
      if (res.json?.status !== "SUCCESS") process.exit(1);
      return;
    }
    fail("usage: porkbun auth login | porkbun auth status");
  }

  // `porkbun dns` on its own is a request for that group's commands, not a
  // mistake, so it lists them and exits 0.
  if (!b && groups().includes(a)) { groupHelp(a); return; }

  const name = b ? `${a} ${b}` : a;
  const cmd = COMMANDS.find((c) => c.name === name);
  if (cmd) return run(cmd, p);

  if (groups().includes(a)) {
    note(`unknown command "porkbun ${name}"`);
    groupHelp(a);
    process.exit(1);
  }
  note(`unknown command "porkbun ${name}". Closest matches:`);
  search([a, b].filter(Boolean).join(" "));
  process.exit(1);
}

// The notice runs after the command, so it can never delay or break the work,
// and a failed command still exits with its own status.
main()
  .then(() => maybeNoteUpdate(VERSION, PKG).catch(() => {}))
  .catch((e) => fail(e?.message || String(e)));
