"""Account management commands."""

from typing import Optional
import typer
from porkbun_cli.api import PorkbunClient, PorkbunAPIError
from porkbun_cli.config import ConfigManager
from porkbun_cli.utils import print_success, print_error, print_info

app = typer.Typer(help="Manage your Porkbun account")


def get_client() -> PorkbunClient:
    config_manager = ConfigManager()
    try:
        apikey, secret = config_manager.get_credentials()
        config = config_manager.load()
        return PorkbunClient(apikey, secret, config.base_url)
    except ValueError as e:
        print_error(str(e))
        raise typer.Exit(1)


@app.command("invite")
def create_invite(
    email: Optional[str] = typer.Option(None, "--email", "-e", help="Pre-fill the registrant's email"),
    return_url: Optional[str] = typer.Option(None, "--return-url", help="HTTPS URL to redirect after registration")
):
    """Create an account registration invite link."""
    client = get_client()

    try:
        result = client.create_account_invite(email=email, return_url=return_url)
        print_success("Invite created!")
        print_info(f"Invite URL: {result.get('inviteUrl', 'N/A')}")
        print_info(f"Expires: {result.get('expires', 'N/A')}")

    except PorkbunAPIError as e:
        print_error(f"API Error: {e}")
        raise typer.Exit(1)


@app.command("invite-status")
def invite_status(
    token: str = typer.Argument(..., help="Invite token to check")
):
    """Check the status of an account registration invite."""
    client = get_client()

    try:
        result = client.get_invite_status(token)
        status = result.get("inviteStatus", "UNKNOWN")
        print_info(f"Invite status: {status}")

        if result.get("newAccountId"):
            print_success(f"Account created (ID: {result['newAccountId']})")

    except PorkbunAPIError as e:
        print_error(f"API Error: {e}")
        raise typer.Exit(1)
