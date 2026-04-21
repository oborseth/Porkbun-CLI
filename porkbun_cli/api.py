"""Porkbun API client."""

from typing import Any, Optional
import requests
from requests.exceptions import RequestException


class PorkbunAPIError(Exception):
    """Exception raised for Porkbun API errors."""

    pass


class PorkbunClient:
    """Client for interacting with the Porkbun API."""

    def __init__(
        self,
        apikey: str,
        secretapikey: str,
        base_url: str = "https://api.porkbun.com/api/json/v3"
    ):
        self.apikey = apikey
        self.secretapikey = secretapikey
        self.base_url = base_url.rstrip("/")
        self.session = requests.Session()

    def _build_payload(self, **kwargs) -> dict[str, Any]:
        payload = {
            "apikey": self.apikey,
            "secretapikey": self.secretapikey,
        }
        payload.update({k: v for k, v in kwargs.items() if v is not None})
        return payload

    def _request(
        self,
        endpoint: str,
        method: str = "POST",
        payload: Optional[dict] = None,
        require_auth: bool = True
    ) -> dict[str, Any]:
        url = f"{self.base_url}/{endpoint.lstrip('/')}"
        headers: dict[str, str] = {}
        json_payload: Optional[dict] = None

        if method.upper() == "GET":
            # GET endpoints use header-based auth
            if require_auth:
                headers = {
                    "X-API-Key": self.apikey,
                    "X-Secret-API-Key": self.secretapikey,
                }
            if payload:
                # Pass any extra data as query params for GET
                json_payload = payload
        else:
            if require_auth and payload is None:
                json_payload = self._build_payload()
            elif require_auth and payload is not None:
                json_payload = self._build_payload(**payload)
            else:
                json_payload = payload

        try:
            response = self.session.request(
                method, url, json=json_payload, headers=headers, timeout=30
            )

            try:
                data = response.json()
            except ValueError:
                response.raise_for_status()
                raise PorkbunAPIError("Invalid JSON response from API")

            if not response.ok:
                error_msg = data.get("message", str(response.reason))
                raise PorkbunAPIError(f"HTTP {response.status_code}: {error_msg}")

            if data.get("status") == "ERROR":
                raise PorkbunAPIError(data.get("message", "Unknown error"))

            return data

        except RequestException as e:
            raise PorkbunAPIError(f"Request failed: {str(e)}")
        except PorkbunAPIError:
            raise
        except Exception as e:
            raise PorkbunAPIError(f"Unexpected error: {str(e)}")

    # System Operations
    def request_apikey(self, name: Optional[str] = None) -> dict[str, Any]:
        """Initiate an API key authorization request.

        Returns a requestToken and authUrl. The user must visit authUrl to approve.
        """
        payload: dict[str, Any] = {}
        if name:
            payload["name"] = name
        return self._request("apikey/request", payload=payload or None, require_auth=False)

    def retrieve_apikey(self, request_token: str) -> dict[str, Any]:
        """Poll for API key approval. Status will be PENDING, SUCCESS, or ERROR."""
        return self._request(
            "apikey/retrieve",
            payload={"requestToken": request_token},
            require_auth=False,
        )

    def ping(self) -> dict[str, Any]:
        """Test API connectivity and get IP address."""
        return self._request("ping")

    def get_ip(self) -> dict[str, Any]:
        """Get caller IP address without authentication."""
        return self._request("ip", require_auth=False)

    def get_pricing(self, tlds: Optional[list[str]] = None) -> dict[str, Any]:
        """Get pricing for all TLDs, or a specific subset."""
        payload = {"tlds": tlds} if tlds else None
        return self._request("pricing/get", payload=payload, require_auth=False)

    # Domain Operations
    def list_domains(
        self, start: Optional[int] = None, include_labels: bool = False
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {}
        if start is not None:
            payload["start"] = start
        if include_labels:
            payload["includeLabels"] = "yes"
        return self._request("domain/listAll", payload=payload)

    def check_domain(self, domain: str) -> dict[str, Any]:
        """Check domain availability and pricing."""
        return self._request(f"domain/checkDomain/{domain}")

    def create_domain(self, domain: str, cost: int, agree_to_terms: bool = True) -> dict[str, Any]:
        """Register a new domain.

        Args:
            domain: Domain name to register
            cost: Cost in pennies (for confirmation)
            agree_to_terms: Must be True to proceed
        """
        payload = {"cost": cost, "agreeToTerms": "yes" if agree_to_terms else "no"}
        return self._request(f"domain/create/{domain}", payload=payload)

    def renew_domain(self, domain: str, cost: int) -> dict[str, Any]:
        """Renew a domain registration.

        Args:
            domain: Domain name to renew
            cost: Expected cost in pennies (for confirmation)
        """
        return self._request(f"domain/renew/{domain}", payload={"cost": cost})

    def transfer_domain(self, domain: str, auth_code: str, cost: int) -> dict[str, Any]:
        """Initiate an inbound domain transfer.

        Args:
            domain: Domain name to transfer
            auth_code: EPP/transfer authorization code
            cost: Expected cost in cents (for confirmation)
        """
        return self._request(
            f"domain/transfer/{domain}",
            payload={"authCode": auth_code, "cost": cost}
        )

    def get_transfer_status(self, domain: str) -> dict[str, Any]:
        """Get the status of a pending inbound transfer."""
        return self._request(f"domain/getTransfer/{domain}", method="GET")

    def list_transfers(self) -> dict[str, Any]:
        """List all active inbound domain transfers."""
        return self._request("domain/listTransfers", method="GET")

    def get_nameservers(self, domain: str) -> dict[str, Any]:
        """Get nameservers for a domain."""
        return self._request(f"domain/getNs/{domain}")

    def update_nameservers(self, domain: str, nameservers: list[str]) -> dict[str, Any]:
        """Update nameservers for a domain."""
        return self._request(f"domain/updateNs/{domain}", payload={"ns": nameservers})

    def update_auto_renew(self, domain: str, status: bool) -> dict[str, Any]:
        """Update auto-renewal status for a domain."""
        return self._request(
            f"domain/updateAutoRenew/{domain}",
            payload={"status": "on" if status else "off"}
        )

    # URL Forwarding
    def list_url_forwards(self, domain: str) -> dict[str, Any]:
        """List URL forwards for a domain."""
        return self._request(f"domain/getUrlForwarding/{domain}")

    def add_url_forward(
        self,
        domain: str,
        subdomain: Optional[str],
        location: str,
        forward_type: str = "temporary",
        include_path: bool = False,
        wildcard: bool = False
    ) -> dict[str, Any]:
        """Add URL forward for a domain."""
        payload = {
            "subdomain": subdomain or "",
            "location": location,
            "type": forward_type,
            "includePath": "yes" if include_path else "no",
            "wildcard": "yes" if wildcard else "no"
        }
        return self._request(f"domain/addUrlForward/{domain}", payload=payload)

    def delete_url_forward(self, domain: str, record_id: str) -> dict[str, Any]:
        """Delete URL forward."""
        return self._request(f"domain/deleteUrlForward/{domain}/{record_id}")

    # Glue Records
    def list_glue_records(self, domain: str) -> dict[str, Any]:
        """List glue records for a domain."""
        return self._request(f"domain/getGlue/{domain}")

    def create_glue_record(
        self, domain: str, subdomain: str, ips: list[str]
    ) -> dict[str, Any]:
        """Create glue record."""
        return self._request(
            f"domain/createGlue/{domain}/{subdomain}",
            payload={"ips": ips}
        )

    def update_glue_record(
        self, domain: str, subdomain: str, ips: list[str]
    ) -> dict[str, Any]:
        """Update glue record."""
        return self._request(
            f"domain/updateGlue/{domain}/{subdomain}",
            payload={"ips": ips}
        )

    def delete_glue_record(self, domain: str, subdomain: str) -> dict[str, Any]:
        """Delete glue record."""
        return self._request(f"domain/deleteGlue/{domain}/{subdomain}")

    # DNS Records
    def list_dns_records(self, domain: str) -> dict[str, Any]:
        """List all DNS records for a domain."""
        return self._request(f"dns/retrieve/{domain}")

    def get_dns_record(self, domain: str, record_id: str) -> dict[str, Any]:
        """Get specific DNS record by ID."""
        return self._request(f"dns/retrieve/{domain}/{record_id}")

    def get_dns_records_by_type(
        self, domain: str, record_type: str, subdomain: str = ""
    ) -> dict[str, Any]:
        """Get DNS records by type and subdomain."""
        return self._request(f"dns/retrieveByNameType/{domain}/{record_type}/{subdomain}")

    def create_dns_record(
        self,
        domain: str,
        record_type: str,
        content: str,
        name: Optional[str] = None,
        ttl: Optional[int] = None,
        prio: Optional[int] = None,
        notes: Optional[str] = None
    ) -> dict[str, Any]:
        """Create DNS record."""
        payload = {
            "type": record_type,
            "content": content,
            "name": name or "",
            "ttl": ttl,
            "prio": prio,
            "notes": notes
        }
        return self._request(f"dns/create/{domain}", payload=payload)

    def edit_dns_record(
        self,
        domain: str,
        record_id: str,
        record_type: str,
        content: str,
        name: Optional[str] = None,
        ttl: Optional[int] = None,
        prio: Optional[int] = None,
        notes: Optional[str] = None
    ) -> dict[str, Any]:
        """Edit DNS record by ID."""
        payload = {
            "type": record_type,
            "content": content,
            "name": name or "",
            "ttl": ttl,
            "prio": prio,
            "notes": notes
        }
        return self._request(f"dns/edit/{domain}/{record_id}", payload=payload)

    def edit_dns_records_by_type(
        self,
        domain: str,
        record_type: str,
        subdomain: str,
        content: str,
        ttl: Optional[int] = None,
        prio: Optional[int] = None,
        notes: Optional[str] = None
    ) -> dict[str, Any]:
        """Edit DNS records by type and subdomain."""
        payload = {
            "content": content,
            "ttl": ttl,
            "prio": prio,
            "notes": notes
        }
        return self._request(
            f"dns/editByNameType/{domain}/{record_type}/{subdomain}",
            payload=payload
        )

    def delete_dns_record(self, domain: str, record_id: str) -> dict[str, Any]:
        """Delete DNS record by ID."""
        return self._request(f"dns/delete/{domain}/{record_id}")

    def delete_dns_records_by_type(
        self, domain: str, record_type: str, subdomain: str = ""
    ) -> dict[str, Any]:
        """Delete DNS records by type and subdomain."""
        return self._request(f"dns/deleteByNameType/{domain}/{record_type}/{subdomain}")

    # DNSSEC
    def list_dnssec_records(self, domain: str) -> dict[str, Any]:
        """List DNSSEC records for a domain."""
        return self._request(f"dns/getDnssecRecords/{domain}")

    def create_dnssec_record(
        self,
        domain: str,
        key_tag: int,
        algorithm: int,
        digest_type: int,
        digest: str,
        max_sig_life: Optional[int] = None,
        key_data_flags: Optional[int] = None,
        key_data_protocol: Optional[int] = None,
        key_data_algo: Optional[int] = None,
        key_data_pub_key: Optional[str] = None,
    ) -> dict[str, Any]:
        """Create DNSSEC record."""
        payload: dict[str, Any] = {
            "keyTag": key_tag,
            "alg": algorithm,
            "digestType": digest_type,
            "digest": digest,
            "maxSigLife": max_sig_life,
            "keyDataFlags": key_data_flags,
            "keyDataProtocol": key_data_protocol,
            "keyDataAlgo": key_data_algo,
            "keyDataPubKey": key_data_pub_key,
        }
        return self._request(f"dns/createDnssecRecord/{domain}", payload=payload)

    def delete_dnssec_record(self, domain: str, key_tag: int) -> dict[str, Any]:
        """Delete DNSSEC record by key tag."""
        return self._request(f"dns/deleteDnssecRecord/{domain}/{key_tag}")

    # SSL
    def get_ssl_bundle(self, domain: str) -> dict[str, Any]:
        """Get SSL certificate bundle for a domain."""
        return self._request(f"ssl/retrieve/{domain}")

    # Email Hosting
    def set_email_password(self, email_address: str, password: str) -> dict[str, Any]:
        """Set email hosting password for an email address."""
        return self._request(
            "email/setPassword",
            payload={"emailAddress": email_address, "password": password}
        )

    # Marketplace
    def list_marketplace_domains(
        self, start: int = 0, limit: int = 1000
    ) -> dict[str, Any]:
        """List domains listed on the Porkbun marketplace."""
        return self._request("marketplace/getAll", payload={"start": start, "limit": limit})

    # Account
    def create_account_invite(
        self, email: Optional[str] = None, return_url: Optional[str] = None
    ) -> dict[str, Any]:
        """Create an account registration invite link."""
        payload: dict[str, Any] = {}
        if email:
            payload["email"] = email
        if return_url:
            payload["returnUrl"] = return_url
        return self._request("account/invite", payload=payload)

    def get_invite_status(self, token: str) -> dict[str, Any]:
        """Check the status of an account registration invite."""
        return self._request(f"account/inviteStatus?token={token}", method="GET")
