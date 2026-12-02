/**
 * `porkbun login` — get a key pair without copying one by hand.
 *
 * The API already has a device-authorization flow: /apikey/request returns a
 * URL for the account holder to approve in a browser, and /apikey/retrieve
 * hands the key pair back once they have. PKCE (RFC 7636) binds the two, so the
 * approval can only be redeemed by the process that started it: the verifier
 * never leaves this machine, and anyone who intercepts the request token cannot
 * use it.
 */
import { createHash, randomBytes } from "node:crypto";
import { hostname } from "node:os";
import { call } from "./api.js";
import { saveCreds } from "./auth.js";
import { result, note, fail } from "./out.js";

const b64url = (b: Buffer) => b.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

const POLL_MS = 3000;
const GIVE_UP_MS = 30 * 60 * 1000;   // the authUrl is valid for 30 minutes

export async function login(opts: { name?: string; json?: boolean; userAgent: string }): Promise<void> {
  const verifier = b64url(randomBytes(32));
  const challenge = b64url(createHash("sha256").update(verifier).digest());
  const name = opts.name || `Porkbun CLI on ${hostname()}`;

  // No credentials on this call: that is the point of the flow.
  const empty = { apikey: "", secretapikey: "" };
  const req = await call({
    method: "POST", path: "/apikey/request", creds: empty, userAgent: opts.userAgent,
    body: { name, codeChallenge: challenge, codeChallengeMethod: "S256" },
  });

  if (req.json?.status !== "SUCCESS" || !req.json?.authUrl || !req.json?.requestToken)
    fail(`could not start the approval: ${req.json?.message || "HTTP " + req.status}`);

  const { authUrl, requestToken } = req.json;
  note(`Approve this request while signed in to Porkbun:\n\n    ${authUrl}\n`);
  note(`Requesting as "${name}". The link is good for 30 minutes.\nWaiting for approval... (Ctrl-C to stop; the request expires on its own)`);

  const started = Date.now();
  for (;;) {
    await new Promise((r) => setTimeout(r, POLL_MS));
    const res = await call({
      method: "POST", path: "/apikey/retrieve", creds: empty, userAgent: opts.userAgent,
      body: { requestToken, codeVerifier: verifier },
    });
    const j = res.json || {};

    if (j.status === "SUCCESS" && j.apikey && j.secretapikey) {
      const where = saveCreds({ apikey: j.apikey, secretapikey: j.secretapikey });
      note(`\nApproved. Key pair saved to ${where} (mode 0600).`);
      // The pair itself is NOT printed: it would land in scrollback and in any
      // log that captures stdout. `porkbun auth status` confirms it works.
      if (opts.json) result({ status: "SUCCESS", savedTo: where, apikey: j.apikey });
      return;
    }
    if (j.status === "PENDING" || j.code === "PENDING") {
      if (Date.now() - started > GIVE_UP_MS) fail("\nThe request expired without being approved. Run `porkbun login` again.");
      continue;
    }
    fail(`\nApproval failed: ${j.code ? j.code + ": " : ""}${j.message || "HTTP " + res.status}`);
  }
}
