"""Domain management commands."""

from typing import Optional
import typer
from porkbun_cli.api import PorkbunClient, PorkbunAPIError
from porkbun_cli.config import ConfigManager
from porkbun_cli.utils import (
    print_success,
    print_error,
    print_info,
    print_warning,
    create_table,
    format_price,
    confirm,
    prompt_string,
    prompt_int,
    console
)

app = typer.Typer(help="Manage domains")


def get_client() -> PorkbunClient:
    """Get configured API client."""
    config_manager = ConfigManager()
    try:
        apikey, secret = config_manager.get_credentials()
        config = config_manager.load()
        return PorkbunClient(apikey, secret, config.base_url)
    except ValueError as e:
        print_error(str(e))
        raise typer.Exit(1)


@app.command("list")
def list_domains(
    start: Optional[int] = typer.Option(None, help="Starting position for pagination"),
    include_labels: bool = typer.Option(False, "--include-labels", help="Include domain labels")
):
    """List all domains in your account."""
    client = get_client()

    try:
        result = client.list_domains(start=start, include_labels=include_labels)

        if "domains" not in result or not result["domains"]:
            print_info("No domains found in your account")
            return

        domains = result["domains"]
        table = create_table("Your Domains", ["Domain", "Status", "Auto-Renew", "Expires"])

        for domain in domains:
            table.add_row(
                domain.get("domain", "N/A"),
                domain.get("status", "N/A"),
                "Yes" if domain.get("autoRenew") == 1 else "No",
                domain.get("expireDate", "N/A")
            )

        console.print(table)
        print_success(f"Found {len(domains)} domain(s)")

    except PorkbunAPIError as e:
        print_error(f"API Error: {e}")
        raise typer.Exit(1)


@app.command("check")
def check_domain(domain: str):
    """Check if a domain is available for registration."""
    client = get_client()

    try:
        result = client.check_domain(domain)
        response = result.get("response", {})

        available = response.get("avail") == "yes"

        if available:
            price = response.get("price", "")
            regular_price = response.get("regularPrice", "")
            promo = response.get("firstYearPromo", False)

            print_success(f"Domain '{domain}' is available!")
            if price:
                label = "First year (promo)" if promo else "Registration"
                print_info(f"{label}: ${price}")
            if regular_price and promo:
                print_info(f"Regular price: ${regular_price}")
        else:
            print_warning(f"Domain '{domain}' is not available")

    except PorkbunAPIError as e:
        print_error(f"API Error: {e}")
        raise typer.Exit(1)


@app.command("create")
def create_domain(
    domain: str,
    cost: Optional[int] = typer.Option(None, help="Expected cost in pennies (for confirmation)"),
    yes: bool = typer.Option(True, "--yes/--no-yes", "-y", help="Skip confirmation (default: yes)")
):
    """Register a new domain."""
    client = get_client()

    if cost is None:
        print_info("Tip: Check cost with 'porkbun domain check <domain>' first")
        cost = prompt_int("Expected cost in pennies (e.g., 899 for $8.99)")

    if not yes:
        if not confirm(
            f"Register domain '{domain}' for {format_price(cost)}?",
            default=False
        ):
            print_info("Registration cancelled")
            return

    try:
        result = client.create_domain(domain, cost)
        print_success(f"Domain '{domain}' registered successfully!")

        if "orderId" in result:
            print_info(f"Order ID: {result['orderId']}")
        if "balance" in result:
            print_info(f"Account balance: {format_price(result['balance'])}")

    except PorkbunAPIError as e:
        print_error(f"API Error: {e}")
        raise typer.Exit(1)


@app.command("renew")
def renew_domain(
    domain: str,
    cost: Optional[int] = typer.Option(None, help="Expected renewal cost in pennies"),
    yes: bool = typer.Option(True, "--yes/--no-yes", "-y", help="Skip confirmation (default: yes)")
):
    """Renew a domain registration."""
    client = get_client()

    if cost is None:
        print_info("Tip: Check renewal cost with 'porkbun pricing --search <tld>'")
        cost = prompt_int("Expected renewal cost in pennies (e.g., 899 for $8.99)")

    if not yes:
        if not confirm(f"Renew domain '{domain}' for {format_price(cost)}?", default=False):
            print_info("Renewal cancelled")
            return

    try:
        result = client.renew_domain(domain, cost)
        print_success(f"Domain '{domain}' renewed successfully!")

        if "expirationDate" in result:
            print_info(f"New expiration: {result['expirationDate']}")
        if "orderId" in result:
            print_info(f"Order ID: {result['orderId']}")
        if "balance" in result:
            print_info(f"Account balance: {format_price(result['balance'])}")

    except PorkbunAPIError as e:
        print_error(f"API Error: {e}")
        raise typer.Exit(1)


@app.command("transfer")
def transfer_domain(
    domain: str,
    auth_code: Optional[str] = typer.Option(None, "--auth-code", "-a", help="EPP/transfer authorization code"),
    cost: Optional[int] = typer.Option(None, help="Expected transfer cost in cents"),
    yes: bool = typer.Option(True, "--yes/--no-yes", "-y", help="Skip confirmation (default: yes)")
):
    """Initiate an inbound domain transfer."""
    client = get_client()

    if auth_code is None:
        auth_code = prompt_string("EPP/transfer authorization code")

    if cost is None:
        cost = prompt_int("Expected transfer cost in cents (e.g., 899 for $8.99)")

    if not yes:
        if not confirm(f"Transfer domain '{domain}' for {format_price(cost)}?", default=False):
            print_info("Transfer cancelled")
            return

    try:
        result = client.transfer_domain(domain, auth_code, cost)
        print_success(f"Transfer initiated for '{domain}'!")

        if "transferId" in result:
            print_info(f"Transfer ID: {result['transferId']}")
        if "orderId" in result:
            print_info(f"Order ID: {result['orderId']}")

    except PorkbunAPIError as e:
        print_error(f"API Error: {e}")
        raise typer.Exit(1)


@app.command("get-transfer")
def get_transfer(domain: str):
    """Get the status of a pending inbound domain transfer."""
    client = get_client()

    try:
        result = client.get_transfer_status(domain)
        transfer = result.get("transfer", {})

        if not transfer:
            print_info(f"No active transfer found for '{domain}'")
            return

        table = create_table(f"Transfer Status: {domain}", ["Field", "Value"])
        table.add_row("Domain", transfer.get("domain", "N/A"))
        table.add_row("Status", transfer.get("status", "N/A"))
        table.add_row("Description", transfer.get("statusDescription", "N/A"))
        table.add_row("Transfer Date", transfer.get("transferDate", "N/A"))
        table.add_row("Order ID", str(transfer.get("orderId", "N/A")))
        console.print(table)

    except PorkbunAPIError as e:
        print_error(f"API Error: {e}")
        raise typer.Exit(1)


@app.command("list-transfers")
def list_transfers():
    """List all active inbound domain transfers."""
    client = get_client()

    try:
        result = client.list_transfers()
        transfers = result.get("transfers", [])

        if not transfers:
            print_info("No active transfers found")
            return

        table = create_table("Active Transfers", ["Domain", "Status", "Description", "Transfer Date"])
        for t in transfers:
            table.add_row(
                t.get("domain", "N/A"),
                t.get("status", "N/A"),
                t.get("statusDescription", "N/A"),
                t.get("transferDate", "N/A"),
            )

        console.print(table)
        print_success(f"Found {len(transfers)} active transfer(s)")

    except PorkbunAPIError as e:
        print_error(f"API Error: {e}")
        raise typer.Exit(1)


@app.command("get-ns")
def get_nameservers(domain: str):
    """Get nameservers for a domain."""
    client = get_client()

    try:
        result = client.get_nameservers(domain)
        nameservers = result.get("ns", [])

        if not nameservers:
            print_info(f"No nameservers configured for '{domain}'")
            return

        print_success(f"Nameservers for '{domain}':")
        for i, ns in enumerate(nameservers, 1):
            print_info(f"{i}. {ns}")

    except PorkbunAPIError as e:
        print_error(f"API Error: {e}")
        raise typer.Exit(1)


@app.command("update-ns")
def update_nameservers(
    domain: str,
    nameservers: list[str] = typer.Argument(..., help="Nameserver hostnames")
):
    """Update nameservers for a domain."""
    client = get_client()

    try:
        result = client.update_nameservers(domain, nameservers)
        print_success(f"Nameservers updated for '{domain}'")

        if "ns" in result:
            print_info("New nameservers:")
            for i, ns in enumerate(result["ns"], 1):
                print_info(f"{i}. {ns}")

    except PorkbunAPIError as e:
        print_error(f"API Error: {e}")
        raise typer.Exit(1)


@app.command("auto-renew")
def auto_renew(
    domain: str,
    enable: bool = typer.Option(True, help="Enable (True) or disable (False) auto-renewal")
):
    """Enable or disable auto-renewal for a domain."""
    client = get_client()

    try:
        client.update_auto_renew(domain, enable)
        status = "enabled" if enable else "disabled"
        print_success(f"Auto-renewal {status} for '{domain}'")

    except PorkbunAPIError as e:
        print_error(f"API Error: {e}")
        raise typer.Exit(1)
