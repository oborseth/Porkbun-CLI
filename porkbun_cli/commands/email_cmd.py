"""Email hosting commands."""

import typer
from porkbun_cli.api import PorkbunClient, PorkbunAPIError
from porkbun_cli.config import ConfigManager
from porkbun_cli.utils import print_success, print_error, prompt_string

app = typer.Typer(help="Manage email hosting")


def get_client() -> PorkbunClient:
    config_manager = ConfigManager()
    try:
        apikey, secret = config_manager.get_credentials()
        config = config_manager.load()
        return PorkbunClient(apikey, secret, config.base_url)
    except ValueError as e:
        print_error(str(e))
        raise typer.Exit(1)


@app.command("set-password")
def set_password(
    email: str = typer.Argument(..., help="Email address (e.g. user@example.com)"),
    password: str = typer.Option(None, "--password", "-p", help="New password")
):
    """Set the password for a Porkbun-hosted email address."""
    client = get_client()

    if password is None:
        password = prompt_string("New password")

    try:
        client.set_email_password(email, password)
        print_success(f"Password updated for '{email}'")

    except PorkbunAPIError as e:
        print_error(f"API Error: {e}")
        raise typer.Exit(1)
