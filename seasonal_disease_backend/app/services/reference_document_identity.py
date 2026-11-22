"""Pure URL identities. Never fetches URLs or resolves DNS."""
from urllib.parse import urlsplit, urlunsplit, unquote, parse_qsl, urlencode
import hashlib
import ipaddress
import re
from app.services.who_evidence_provider import _official_url

KINDS = {'RESEARCH_ARTICLE', 'SYSTEMATIC_REVIEW', 'GUIDELINE', 'TECHNICAL_REPORT', 'HEALTH_GUIDANCE'}

def document_url(provider, external_id, source_type, source_kind, url):
    """Pure structural identity validation; no approval/proof/medical claim."""
    if provider not in {'PUBMED', 'WHO'} or source_type != provider or source_kind not in KINDS:
        return None
    if not isinstance(external_id, str) or not external_id.strip() or external_id != external_id.strip():
        return None
    if not isinstance(url, str) or any(char.isspace() for char in url):
        return None
    try:
        parts = urlsplit(url)
        if parts.scheme != 'https' or parts.username or parts.password or parts.port not in (None, 443) or parts.query:
            return None
        if provider == 'PUBMED':
            if not external_id.isdigit() or parts.hostname != 'pubmed.ncbi.nlm.nih.gov' or parts.path.strip('/') != external_id:
                return None
        else:
            _official_url(url, required=True)
            if external_id.isdigit() and parts.path != f'/publications/b/{external_id}':
                return None
        return urlunsplit(('https', parts.netloc.lower(), parts.path, '', ''))
    except (ValueError, TypeError):
        return None
    except Exception:
        return None  # Provider URL helper rejects spoofed hosts without I/O.


def manual_url(value):
    if not isinstance(value, str):
        raise ValueError("URL không hợp lệ.")
    value = value.strip()
    if any(char.isspace() for char in value) or any(ord(char) < 32 or ord(char) == 127 for char in unquote(value)) or "\\" in unquote(value):
        raise ValueError("URL không hợp lệ.")
    try:
        parts = urlsplit(value)
        if parts.scheme != "https" or not parts.hostname or parts.username or parts.password or parts.port not in (None,443):
            raise ValueError()
        host = parts.hostname.encode("idna").decode("ascii").lower().rstrip('.')
        if host in {"localhost", "localhost.localdomain"} or host.endswith((".localhost", ".local", ".internal")) or "." not in host:
            raise ValueError()
        try:
            address = ipaddress.ip_address(host)
        except ValueError:
            if re.fullmatch(r'[0-9.]+',host):raise ValueError()
            address = None
        if address is not None and not address.is_global:
            raise ValueError()
        pairs = parse_qsl(parts.query, keep_blank_values=True)
        if any(re.search(r"token|password|secret|api.?key|credential", key, re.I) for key,_ in pairs):
            raise ValueError()
        return urlunsplit(("https", host, parts.path.rstrip("/") or "/", parts.query, ""))
    except (ValueError, UnicodeError):
        raise ValueError("Dùng URL HTTPS công khai, không chứa tài khoản hoặc thông tin bí mật.") from None


def manual_external_id(url):
    return hashlib.sha256(manual_url(url).encode()).hexdigest()
