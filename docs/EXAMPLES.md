# Examples

Every command below is real; run `porkbun commands "<task>"` when you need one
that isn't here. Results go to stdout as JSON, so `jq` works throughout.

## Setting up

```bash
porkbun login          # prints a link; approve it while signed in to Porkbun
porkbun auth status    # confirms the key works and names the account
```

The pair is stored in `~/.config/porkbun/config.json` at mode 0600 and never
printed. For CI, skip the browser entirely:

```bash
export PORKBUN_API_KEY=pk1_...
export PORKBUN_SECRET_API_KEY=sk1_...
```

Want to try everything first? A sandbox key pair is free and instant, needs no
account, and touches nothing real:

```bash
curl -s -X POST https://api.porkbun.com/api/json/v3/apikey/request \
  -H 'Content-Type: application/json' -d '{"sandbox": true}'
```

## Domains

```bash
porkbun domain list
porkbun domain check example.com
porkbun domain check-bulk --domains '["example.com","example.net"]'

# Register. Costs money, so it prompts unless you pass --force.
porkbun domain check example.com | jq -r '.response.price'
porkbun domain create example.com --cost 1181 --years 1

porkbun domain get-ns example.com
porkbun domain update-ns example.com --ns '["ns1.example.net","ns2.example.net"]'
```

## DNS

```bash
porkbun dns retrieve example.com
porkbun dns retrieve example.com | jq '.records[] | select(.type=="A")'

porkbun dns create example.com --type A --name www --content 192.0.2.1 --ttl 600
porkbun dns create example.com --type MX --content mail.example.com --prio 10

porkbun dns edit example.com 123456789 --content 192.0.2.2
porkbun dns delete example.com 123456789        # prompts: destructive

# Check before you commit: the API validates for real and changes nothing.
porkbun dns create example.com --type A --name www --content 192.0.2.1 --dry-run
```

### Dynamic DNS in a cron job

```bash
#!/usr/bin/env bash
set -euo pipefail
ip=$(porkbun util ping | jq -r .yourIp)
id=$(porkbun dns retrieve-by-name-type example.com A home | jq -r '.records[0].id')
porkbun dns edit example.com "$id" --content "$ip"
```

`porkbun util ping` reports the address our load balancer actually sees, which
is the one to publish.

## SSL

```bash
porkbun ssl retrieve example.com | jq -r .certificatechain > fullchain.pem
porkbun ssl retrieve example.com | jq -r .privatekey      > privkey.pem
```

## Email and forwarding

```bash
porkbun email get-forwards example.com
porkbun email add-forward example.com --subdomain hello --forward you@example.net
porkbun email delete-forward example.com 12345        # prompts

porkbun domain add-url-forward example.com --location https://example.net --type temporary
```

## Account

```bash
porkbun account get-balance
porkbun account list-invoices --limit 5
porkbun pricing get | jq '.pricing.com'
```

## Scripting notes

- stdout is only ever the result; notes and errors go to stderr, so
  `porkbun ... 2>/dev/null | jq` is safe.
- `--table` prints the same result laid out for a person instead of as JSON.
  Handy for `dns retrieve`, `domain list` and anything else that returns rows.
- A failure exits non-zero and prints the API's `code`, `message` and
  `next_action.hint` to stderr.
- `--dry-run` before anything that writes. Where the API supports it the server
  validates for real and returns `wouldSucceed`; elsewhere the request is
  printed and not sent.
- Commands that spend money or delete things prompt, defaulting to no, and
  refuse outright when there is no terminal. Pass `--force` in CI once you mean it.
- `porkbun schema "dns create"` prints the method, path, arguments and body
  fields as JSON, which is the quickest way to script against a command.
