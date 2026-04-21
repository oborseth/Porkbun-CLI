"""Marketplace commands."""

from typing import Optional
import typer
from porkbun_cli.api import PorkbunClient, PorkbunAPIError
from porkbun_cli.config import ConfigManager
from porkbun_cli.utils import print_success, print_error, print_info, create_table, console

app = typer.Typer(help="Browse the Porkbun domain marketplace")


def get_client() -> PorkbunClient:
    config_manager = ConfigManager()
    try:
        apikey, secret = config_manager.get_credentials()
        config = config_manager.load()
        return PorkbunClient(apikey, secret, config.base_url)
    except ValueError as e:
        print_error(str(e))
        raise typer.Exit(1)


@app.command("list")
def list_marketplace(
    start: int = typer.Option(0, help="Starting position for pagination"),
    limit: int = typer.Option(1000, help="Number of results (max 5000)"),
    search: Optional[str] = typer.Option(None, "--search", "-s", help="Filter by domain name")
):
    """List domains available on the Porkbun marketplace."""
    client = get_client()

    try:
        result = client.list_marketplace_domains(start=start, limit=min(limit, 5000))
        domains = result.get("domains", [])

        if search:
            domains = [d for d in domains if search.lower() in d.get("domain", "").lower()]

        if not domains:
            msg = f"No marketplace domains found matching '{search}'" if search else "No marketplace domains found"
            print_info(msg)
            return

        table = create_table("Marketplace Domains", ["Domain", "TLD", "Price", "Listed"])
        for d in domains:
            price = d.get("price", 0)
            table.add_row(
                d.get("domain", "N/A"),
                d.get("tld", "N/A"),
                f"${price / 100:.2f}" if price else "N/A",
                d.get("create_date", "N/A"),
            )

        console.print(table)
        print_success(f"Found {len(domains)} marketplace domain(s)")

    except PorkbunAPIError as e:
        print_error(f"API Error: {e}")
        raise typer.Exit(1)
