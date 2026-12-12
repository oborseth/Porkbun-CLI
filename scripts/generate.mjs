// Generate the command table from the OpenAPI spec.
//
// One spec, three surfaces: the docs, the MCP server and this CLI all describe
// the same API, so the command list is derived rather than hand-written. A new
// endpoint becomes a command on the next build; a removed one disappears. The
// alternative -- a hand-maintained command list -- is a fourth place for the
// truth to drift, which is exactly the failure this project keeps hitting.
import { readFileSync, writeFileSync } from "node:fs";

const spec = JSON.parse(readFileSync(new URL("../spec/openapi.json", import.meta.url), "utf8"));

// tag -> command group. Short, lowercase, what someone would type.
const GROUPS = {
  "Porkbun DNS": "dns", "DNS": "dns", "Domain": "domain", "Account": "account",
  "Hosting": "hosting", "Cloudflare": "cloudflare", "Agent Naming (ANS)": "ans",
  "Webhooks": "webhook", "Link in Bio": "linkinbio", "Email": "email",
  "API Key Management": "apikey", "Abuse (Partner-only)": "abuse", "Utility": "util",
  "Closeouts": "closeout", "Sandbox": "sandbox", "Pricing": "pricing", "SSL": "ssl",
  "Marketplace": "marketplace", "Auth": "auth-api", "Mock": "mock", "Aftermarket": "aftermarket",
};

const kebab = (s) => s.replace(/([a-z0-9])([A-Z])/g, "$1-$2").replace(/[_\s]+/g, "-").toLowerCase();

// Credentials are supplied by the CLI, never typed as flags.
const AUTH_FIELDS = new Set(["apikey", "secretapikey"]);

function deref(node) {
  if (!node || typeof node !== "object") return node;
  if (node.$ref) {
    const name = node.$ref.split("/").pop();
    return deref(spec.components?.schemas?.[name] ?? {});
  }
  // "Auth fields plus this endpoint's own" is written as allOf: [AuthRequest, {own fields}].
  // Merge the parts, or every such endpoint loses its own fields (hosting delete lost
  // `confirm` and could never succeed).
  if (Array.isArray(node.allOf)) {
    const merged = { type: "object", properties: {}, required: [] };
    for (const part of node.allOf.map(deref)) {
      Object.assign(merged.properties, part?.properties || {});
      merged.required.push(...(part?.required || []));
    }
    Object.assign(merged.properties, node.properties || {});
    merged.required.push(...(node.required || []));
    return merged;
  }
  return node;
}

const commands = [];
for (const [path, item] of Object.entries(spec.paths)) {
  for (const [method, op] of Object.entries(item)) {
    if (!["get", "post", "put", "delete", "patch"].includes(method)) continue;

    const tag = (op.tags || ["Utility"])[0];
    const group = GROUPS[tag] || kebab(tag);
    const opId = op.operationId;

    // dnsCreate -> "create" in group "dns"; keep the whole id when it does not
    // start with its group so nothing collides silently.
    let verb = kebab(opId);
    const prefix = group + "-";
    if (verb.startsWith(prefix)) verb = verb.slice(prefix.length);
    if (!verb) verb = kebab(opId);
    // `porkbun domain check-domain` and `porkbun pricing get-pricing` say the
    // group twice. Drop the group word wherever it appears as a token, so the
    // command reads the way someone would say it: domain check, domain
    // check-bulk, pricing get. Collisions fall back to the full name below.
    let tokens = verb.split("-").filter((t) => t !== group && t !== group + "s");
    // The GET twin of an endpoint is often named getPricingGet / getTransferGet,
    // which squashes to "get-get" and "get-transfer-get". Drop a repeated or
    // trailing "get" so the command reads as a person would say it.
    tokens = tokens.filter((t, i) => t !== tokens[i - 1]);
    if (tokens.length > 1 && tokens[tokens.length - 1] === "get") tokens = tokens.slice(0, -1);
    const preferred = tokens.join("-") || verb;

    const pathParams = (op.parameters || [])
      .filter((p) => p && p.in === "path")
      .map((p) => ({ name: p.name, required: p.required !== false, description: p.description || "" }));

    const bodySchema = deref(op.requestBody?.content?.["application/json"]?.schema);
    const required = new Set(bodySchema?.required || []);
    const body = Object.entries(bodySchema?.properties || {})
      .filter(([name]) => !AUTH_FIELDS.has(name))
      .map(([name, s]) => {
        const d = deref(s);
        return {
          name,
          required: required.has(name),
          type: d.type || "string",
          enum: d.enum || undefined,
          description: (d.description || "").replace(/\s+/g, " ").slice(0, 220),
        };
      });

    const query = (op.parameters || [])
      .filter((p) => p && p.in === "query")
      .map((p) => ({ name: p.name, required: !!p.required, description: (p.description || "").slice(0, 160) }));

    const meta = op["x-porkbun-agent"] || {};
    commands.push({
      group, verb, preferred, name: `${group} ${verb}`, operationId: opId,
      method: method.toUpperCase(), path,
      summary: (op.summary || "").replace(/\s+/g, " "),
      description: (op.description || "").replace(/\s+/g, " ").slice(0, 400),
      pathParams, query, body,
      supportsDryRun: body.some((f) => f.name === "dryRun"),
      safe: meta.safe === true,
      cost: meta.cost === true,
      destructive: meta.destructive === true,
      confirm: meta.requiresConfirmation === true,
    });
  }
}

// Several endpoints accept both GET and POST on the same path (the API takes
// credentials in headers or in the body). That is one command, not two: keep
// the GET, which needs no request body. A name clash across DIFFERENT paths is
// a real problem -- one endpoint would silently shadow another -- so it stops
// the build rather than picking a winner.
// First collapse by PATH: /ssl/retrieve/{domain} exists as both sslRetrieve
// (POST) and getSslRetrieve (GET), which generated two differently named
// commands for one endpoint. Same path and same summary is one command.
const byPath = new Map();
const dropped = [];
for (const c of [...commands]) {
  const key = c.path + "\u0000" + c.summary;
  const prev = byPath.get(key);
  if (!prev) { byPath.set(key, c); continue; }
  const keep = prev.method === "GET" ? prev : c;
  const drop = keep === prev ? c : prev;
  // Take the GET's transport but the better NAME. The GET variants are often
  // named getDnsRecords/pingGet, which generate "dns get-dns-records" and
  // "util ping-get"; the POST sibling is usually the clean one (dnsRetrieve,
  // ping). Prefer a verb that does not start with get- and is shorter.
  const nicer = (x, y) => {
    const xg = x.verb.startsWith("get-") || x.verb === "get" || x.verb.endsWith("-get");
    const yg = y.verb.startsWith("get-") || y.verb === "get" || y.verb.endsWith("-get");
    if (xg !== yg) return xg ? y : x;
    return x.verb.length <= y.verb.length ? x : y;
  };
  const named = nicer(keep, drop);
  keep.verb = named.verb;
  // Carry the chosen name's SHORT form too, or the later shortening pass
  // reverts to the GET twin's name: dnsRetrieve/getDnsRecords picks "retrieve"
  // here and then became "get-records" again.
  keep.preferred = named.preferred;
  keep.name = `${keep.group} ${named.verb}`;
  byPath.set(key, keep);
  dropped.push(`${drop.operationId} (${drop.method}) in favour of ${keep.operationId} (${keep.method}) as "${keep.name}"`);
}
commands.length = 0;
commands.push(...byPath.values());

const byName = new Map();
for (const c of commands) {
  const prev = byName.get(c.name);
  if (!prev) { byName.set(c.name, c); continue; }
  if (prev.path === c.path) {
    const keep = prev.method === "GET" ? prev : c;
    const drop = keep === prev ? c : prev;
    byName.set(c.name, keep);
    dropped.push(`${drop.operationId} (${drop.method}) in favour of ${keep.operationId} (${keep.method})`);
    continue;
  }
  console.error(`DUPLICATE command "${c.name}": ${prev.operationId} (${prev.path}) and ${c.operationId} (${c.path})`);
  process.exit(1);
}
commands.length = 0;
commands.push(...byName.values());

// Apply the shorter names, but only where nothing else wants them. A clash
// would mean two endpoints under one command, so the loser keeps its full name.
{
  const want = new Map();
  for (const c of commands) {
    const key = `${c.group} ${c.preferred}`;
    want.set(key, (want.get(key) || 0) + 1);
  }
  const taken = new Set(commands.map((c) => c.name));
  for (const c of commands) {
    const key = `${c.group} ${c.preferred}`;
    if (c.preferred === c.verb) continue;
    if (want.get(key) !== 1) continue;            // two commands want it
    if (taken.has(key) && key !== c.name) continue; // already another command's name
    taken.delete(c.name);
    c.verb = c.preferred;
    c.name = key;
    taken.add(key);
  }
  for (const c of commands) delete c.preferred;
}

commands.sort((a, b) => a.name.localeCompare(b.name));
const out = `// GENERATED by scripts/generate.mjs from spec/openapi.json. Do not edit.
// API ${spec.info.version}, ${commands.length} commands.
export interface Field { name: string; required: boolean; type: string; enum?: string[]; description: string }
export interface Command {
  group: string; verb: string; name: string; operationId: string;
  method: string; path: string; summary: string; description: string;
  pathParams: { name: string; required: boolean; description: string }[];
  query: { name: string; required: boolean; description: string }[];
  body: Field[];
  supportsDryRun: boolean; safe: boolean; cost: boolean; destructive: boolean; confirm: boolean;
}
export const API_VERSION = ${JSON.stringify(spec.info.version)};
export const COMMANDS: Command[] = ${JSON.stringify(commands, null, 1)};
`;
writeFileSync(new URL("../src/generated.ts", import.meta.url), out);

const groups = [...new Set(commands.map((c) => c.group))].sort();
console.error(`generated ${commands.length} commands in ${groups.length} groups: ${groups.join(" ")}`);
if (dropped.length) console.error(`  same path, two methods: ${dropped.length} dropped (${dropped.join("; ")})`);
console.error(`  needing confirmation: ${commands.filter((c) => c.confirm || c.destructive || c.cost).length}`);
console.error(`  supporting dryRun:    ${commands.filter((c) => c.supportsDryRun).length}`);
