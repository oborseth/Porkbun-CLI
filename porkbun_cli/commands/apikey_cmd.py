"""API key management commands."""

import time
import webbrowser
from datetime import datetime, timezone
from typing import Optional

import typer

from porkbun_cli.api import PorkbunClient, PorkbunAPIError
from porkbun_cli.config import ConfigManager
from porkbun_cli.utils import console, print_success, print_error, print_info, print_warning, prompt_string

app = typer.Typer(help="Manage API keys")

# /apikey/retrieve is rate-limited to 120 requests per hour per IP (one every 30s).
# Polling every 5s is well within that for typical approval times (~1-2 min).
_POLL_INTERVAL = 5


@app.command("request")
def request_apikey(
    name: Optional[str] = typer.Option(None, "--name", "-n", help="Label for this API key"),
):
    """Request a new API key via browser authorization.

    Opens a Porkbun authorization URL in your browser. Once you approve it,
    the key is saved automatically to ~/.porkbun/config.json.
    """
    config_manager = ConfigManager()
    config = config_manager.load()
    client = PorkbunClient("", "", config.base_url)

    try:
        result = client.request_apikey(name=name)
    except PorkbunAPIError as e:
        print_error(f"API Error: {e}")
        raise typer.Exit(1)

    request_token = result.get("requestToken")
    auth_url = result.get("authUrl")
    expiration = result.get("expiration")

    if not request_token or not auth_url:
        print_error("Unexpected response from API — missing requestToken or authUrl.")
        raise typer.Exit(1)

    # Parse expiration deadline
    deadline: Optional[datetime] = None
    if expiration:
        try:
            deadline = datetime.fromisoformat(expiration.replace("Z", "+00:00"))
        except ValueError:
            pass

    console.print(f"\n  Open this URL to authorize your API key:\n")
    console.print(f"  [bold cyan]{auth_url}[/bold cyan]\n")

    opened = False
    try:
        opened = webbrowser.open(auth_url)
    except Exception:
        pass
    if opened:
        print_info("Opened in your browser automatically.")
    else:
        print_info("Copy the URL above into your browser, then log in and approve the request.")

    if deadline:
        print_info(f"This request expires at {deadline.strftime('%H:%M:%S %Z')}.")

    console.print()

    # Poll until approved, expired, or error
    outcome: Optional[dict] = None
    poll_error: Optional[str] = None

    with console.status("Waiting for approval...", spinner="dots"):
        while True:
            if deadline and datetime.now(timezone.utc) >= deadline:
                poll_error = "Authorization request expired."
                break

            time.sleep(_POLL_INTERVAL)

            try:
                poll = client.retrieve_apikey(request_token)
            except PorkbunAPIError as e:
                poll_error = f"API Error while polling: {e}"
                break

            status = poll.get("status")

            if status == "SUCCESS":
                outcome = poll
                break
            elif status == "PENDING":
                continue
            else:
                msg = poll.get("message", "Unknown error")
                poll_error = f"Authorization failed: {msg}"
                break

    if poll_error:
        print_error(poll_error)
        raise typer.Exit(1)

    apikey = outcome.get("apikey")
    # The retrieve endpoint returns the API key only; the secret key is not
    # included in this flow and must be copied from the Porkbun web dashboard.
    if not apikey:
        print_error("Approved, but no API key in response. Check the Porkbun dashboard.")
        raise typer.Exit(1)

    config.apikey = apikey
    config_manager.save(config)

    print_success("API key approved and saved!")
    print_info(f"API key: {apikey[:8]}...{apikey[-4:]}")

    print_info("Find your Secret API key at porkbun.com → Account → API Access.")
    secret = prompt_string("Secret API key", password=True)
    config.secretapikey = secret
    config_manager.save(config)
    print_success("Secret API key saved. You're all set!")
