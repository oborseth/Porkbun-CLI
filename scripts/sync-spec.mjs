// Copy the OpenAPI spec the CLI generates from. The local webroot wins when
// present (that is the source of truth and always current); otherwise fetch the
// published one. Keeping a committed copy means `npm install && npm run build`
// works with no network and no access to the app repo.
import { writeFileSync, existsSync, readFileSync } from "node:fs";
const LOCAL = ["/var/www/html/porkbun.com/application/config/swagger.json",
               "/var/www/html/owen.porkbun.com/application/config/swagger.json"];
const URL_ = "https://porkbun.com/api/json/v3/spec";
let raw = null, from = null;
for (const p of LOCAL) if (!raw && existsSync(p)) { raw = readFileSync(p, "utf8"); from = p; }
if (!raw) {
  const r = await fetch(URL_, { headers: { "User-Agent": "porkbun-cli-spec-sync" } });
  if (!r.ok) { console.error(`spec fetch failed: HTTP ${r.status}`); process.exit(1); }
  raw = await r.text(); from = URL_;
}
const spec = JSON.parse(raw);
writeFileSync(new URL("../spec/openapi.json", import.meta.url), JSON.stringify(spec, null, 1));
console.error(`spec: ${Object.keys(spec.paths).length} paths from ${from} (API v${spec.info.version})`);
