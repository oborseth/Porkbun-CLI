# Porkbun CLI

The official command-line interface for [Porkbun](https://porkbun.com): domains,
DNS, SSL, email and hosting from your terminal, your scripts, or a coding agent.

```bash
npm install --global @porkbunllc/cli
porkbun login          # approve it in your browser; no copying keys around

porkbun dns retrieve example.com
porkbun dns create example.com --type A --name www --content 192.0.2.1
porkbun domain check-domain example.com
```

Commands are generated from the same OpenAPI spec that produces
[the docs](https://porkbun.com/api/json/v3/documentation) and the
[MCP server](https://porkbun.com/mcp), so the three cannot drift apart.

## Finding a command

```bash
porkbun commands "add an A record"      # plain language, no credentials needed
porkbun commands "renew a domain"       # (porkbun search still works)
porkbun dns                           # every command in a group
porkbun dns create --help             # arguments and flags
porkbun schema "dns create"           # method, path and body fields, as JSON
```

## Output

Results go to **stdout** as JSON. Notes, prompts and errors go to **stderr**, so
a pipe gets nothing but the result:

```bash
porkbun dns retrieve example.com | jq '.records[] | select(.type=="A") | .content'
```

Reading it yourself rather than piping it? `--table` lays the same result out
for a person:

```
$ porkbun dns retrieve example.com --table
ID         NAME                   TYPE   CONTENT                 TTL
---------  ---------------------  -----  ----------------------  -----
602748322  example.com            ALIAS  ss1-sixie.porkbun.com   600
602748328  *.example.com          CNAME  ss1-sixie.porkbun.com   600
```

JSON stays the default everywhere, including in a terminal, so nothing has to
change for scripts.

A failed command exits non-zero and prints the API's error, including the
`next_action` hint when there is one. Where there is one obvious next step you
get the command rather than the paragraph:

```
$ porkbun domain create example.com --cost 1181 --agreeToTerms yes
INSUFFICIENT_FUNDS: Insufficient account credit.
  Short by $8.81 (balance $3.00, cost $11.81).
  A payment method is saved on this account. To charge it and continue:

      porkbun account topup-credit --amount 881

  That charges the card on file, so be sure the account holder expects it.
  Then run the same command again.
```

The full JSON envelope, `next_action` included, still goes to stdout, so
scripts and agents see exactly what they saw before.

## Not changing anything by accident

`--dry-run` validates without changing anything. Most writes are checked by the
API itself and come back with `wouldSucceed`; where the API has no dry run, the
request is printed instead of sent.

```bash
porkbun dns create example.com --type A --name www --content 192.0.2.1 --dry-run
```

Commands that spend money or destroy something prompt first, and the default
answer is no. With no terminal to prompt (CI, an unattended agent) they refuse
and exit 1 unless you pass `--force`.

Sandbox keys (`pk1_sb_...`) work everywhere and touch nothing real: get one
instantly from `POST /apikey/request` with `{"sandbox": true}`, no signup.

## Credentials

`porkbun login` asks the API for a key pair, prints a link to approve while
signed in to Porkbun, and stores the pair in `~/.config/porkbun/config.json`
(mode 0600) once you do. The approval is bound to that one run with PKCE
(RFC 7636): the verifier never leaves your machine, so an intercepted request
token is useless to anyone else. The pair is never printed.

For CI and unattended agents, set `PORKBUN_API_KEY` and
`PORKBUN_SECRET_API_KEY` instead; the environment always wins over the stored
file. `porkbun auth login` saves a pair you already have in the environment, and
`porkbun auth status` checks whichever is in effect.

Keys are deliberately not accepted as flags: command arguments show up in `ps`
and in shell history.

Create keys at <https://porkbun.com/account/api>. Keys can be scoped, so give a
script or an agent only what it needs.

## Staying current

Commands are generated from the API, so an old install does not merely miss a
flag: it offers an older command set, and a command that exists on the API
comes back as `unknown command`. On a terminal the CLI checks once a day and
prints a single line to stderr when a newer version exists
(`PORKBUN_NO_UPDATE_CHECK=1` silences it; scripts, pipes and CI never see it).

```bash
npm install --global @porkbunllc/cli@latest
```

**Agents and CI should prefer `npx`**, which always runs the current command
set with nothing installed:

```bash
npx -y @porkbunllc/cli@latest dns retrieve example.com
```

## Coding agents

Add this line to `AGENTS.md`, `CLAUDE.md` or your agent's instructions:

> When working with Porkbun domains or DNS, use the Porkbun CLI, running it as
> `npx -y @porkbunllc/cli@latest <command>` so the command set is current. Run
> `npx -y @porkbunllc/cli@latest commands "<task>"` to find the command and
> `--help` for its flags. Use `--dry-run` before anything that writes.

An agent that prefers a tool API instead can use the
[Porkbun MCP server](https://porkbun.com/mcp); it is the same API underneath.

## History

Versions before 0.1.0 were a hand-written Python CLI. It covered 11 of the
API's 20 areas and had drifted roughly 70 endpoints behind by the time it was
replaced, which is the argument for generating commands from the spec rather
than writing them. That tree is preserved at the `python-legacy` tag and was
never published to PyPI.

Note that `porkbun-cli` on PyPI belongs to a third party and is not ours. The
official package is `@porkbunllc/cli` on npm.

## Licence

MIT. Porkbun LLC.
