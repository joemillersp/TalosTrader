#!/usr/bin/env python3
"""Read-only, dependency-free privacy audit of the checkout and local Git history.

Usage: python scripts/audit-repository.py [--ref HEAD] [--include-unreachable]

Exit codes: 0 = no findings, 1 = findings, 2 = incomplete scan or Git error.
Only locations and finding categories are printed; matched values are redacted.
Ignored files, dependency/build directories, and runtime data are excluded from
the checkout scan. Reachable Git history includes every local ref, so deleting a
secret from the latest revision does not hide it from this audit. Historical
blobs in excluded directories still get a sensitive-artifact path check.

This is a heuristic, not proof that a repository is safe to publish. It cannot
recognize arbitrary names, addresses, encrypted credentials, or image content.
Author metadata uses a narrow allowlist: neutral contributor names and reserved
email addresses. An allowlisted identity is not evidence about who did the work.
Remote repositories and ignored local configuration are outside its scope.
Use --ref to restrict reachable history to one commit and its ancestors, for
example when CI has fetched unrelated branches. Checkout files are still scanned;
--include-unreachable remains an additional repository-wide object check.
"""

from __future__ import annotations

import argparse
from dataclasses import dataclass
from pathlib import Path, PurePosixPath
import re
import subprocess
import sys


EXCLUDED_DIRS = {
    ".git", ".vs", ".vscode", "node_modules", "bin", "obj", "dist",
    "build", "artifacts", "coverage", "__pycache__", ".cache",
    "app_data", ".talostrader", ".data",
}
ALLOWED_NAMES = {"anonymous", "talostrader contributors"}
ALLOWED_EMAILS = {"anonymous@example.invalid", "contributors@example.invalid"}
EXAMPLE_DOMAINS = {"example.com", "example.net", "example.org", "localhost"}
MAX_BYTES = 5 * 1024 * 1024

PATTERNS = {
    "private key": re.compile(r"-----BEGIN (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----"),
    "provider credential": re.compile(
        r"\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,}"
        r"|(?:AKIA|ASIA)[A-Z0-9]{16}|xox[baprs]-[A-Za-z0-9-]{20,}"
        r"|sk_live_[A-Za-z0-9]{20,}|sk-(?:proj-)?[A-Za-z0-9_-]{32,})\b"
    ),
    "bearer credential": re.compile(r"\bBearer\s+[A-Za-z0-9_.~+/-]{20,}=*", re.I),
    "personal filesystem path": re.compile(
        r"(?:[A-Za-z]:[\\/]+Users[\\/]+|/(?:Users|home)/)"
        r"(?!Public\b|Default\b|Shared\b|\$|\{|<)[^\\/\s\"'<>]+", re.I
    ),
    "brokerage account identifier": re.compile(r"\b[UDF][0-9]{6,12}\b"),
    "US social security number": re.compile(
        r"\b(?!000|666|9\d\d)\d{3}-(?!00)\d{2}-(?!0000)\d{4}\b"
    ),
}
EMAIL = re.compile(r"(?<![\w.+-])[A-Z0-9._%+-]+@([A-Z0-9.-]+\.[A-Z]{2,})(?![\w.-])", re.I)
ASSIGNMENT = re.compile(
    r"(?im)(?:[\"']?\b(?:api[_-]?key|client[_-]?secret|password|passwd|"
    r"access[_-]?token|refresh[_-]?token|secret[_-]?key|connectionstring)[\"']?)"
    r"\s*[:=]\s*(?:[\"']([^\"'\r\n]+)[\"']|([^\s,;#}\r\n]+))"
)
PLACEHOLDER = re.compile(
    r"^(?:\$\{|<|\[|your[_ -]|example|sample|placeholder|redacted|"
    r"change[_ -]?me|replace|dummy|test[_ -]|process\.env\b|"
    r"environment\.|configuration\[|config\[|null\b|none\b|true\b|false\b)", re.I
)


@dataclass(frozen=True, order=True)
class Finding:
    location: str
    line: int
    category: str


class AuditError(Exception):
    """A scan could not finish; its details must not expose private Git output."""


def is_example_email(domain: str) -> bool:
    domain = domain.lower().rstrip(".")
    return domain in EXAMPLE_DOMAINS or domain.endswith((".invalid", ".test", ".example"))


def scan_text(text: str, location: str) -> set[Finding]:
    findings: set[Finding] = set()

    def add(start: int, category: str) -> None:
        findings.add(Finding(location, text.count("\n", 0, start) + 1, category))

    for category, pattern in PATTERNS.items():
        for match in pattern.finditer(text):
            add(match.start(), category)
    for match in EMAIL.finditer(text):
        if not is_example_email(match.group(1)):
            add(match.start(), "email address")
    for match in ASSIGNMENT.finditer(text):
        value = (match.group(1) or match.group(2)).strip()
        if len(value) >= 8 and not PLACEHOLDER.match(value):
            # References to variables/functions are not literal credentials.
            quoted = match.group(1) is not None
            env_value = "\n" not in match.group() and re.match(
                r"^[ \t]*[A-Z][A-Z0-9_]+\s*=", text[text.rfind("\n", 0, match.start()) + 1:]
            )
            if quoted or env_value:
                add(match.start(), "credential assignment")
    return findings


def scan_bytes(data: bytes, location: str) -> set[Finding]:
    findings = scan_text(data.decode("utf-8", errors="replace"), location)
    if b"\x00" in data:
        # IDE artifacts can store identifying paths in UTF-16.
        for encoding in ("utf-16-le", "utf-16-be"):
            findings.update(scan_text(data.decode(encoding, errors="ignore"), location))
    return findings


def scan_identity(location: str, name: str, email: str) -> set[Finding]:
    findings = set()
    if name.strip().lower() not in ALLOWED_NAMES:
        findings.add(Finding(location, 0, "identifying contributor name"))
    if email.strip().lower() not in ALLOWED_EMAILS:
        findings.add(Finding(location, 0, "identifying contributor email"))
    return findings


def excluded(path: str) -> bool:
    return bool({part.lower() for part in PurePosixPath(path).parts} & EXCLUDED_DIRS)


def scan_path(path: str, location: str, historical: bool = False) -> set[Finding]:
    findings = scan_text(path, location)
    name = PurePosixPath(path).name.lower()
    example = any(word in name for word in (".example", ".sample", ".template"))
    sensitive = (
        (name == ".env" or name.startswith(".env.")) and not example
        or name in {"id_rsa", "id_dsa", "id_ecdsa", "id_ed25519", "secrets.json"}
        or name.endswith((".pfx", ".p12", ".key")) and not example
    )
    if sensitive:
        findings.add(Finding(location, 0, "sensitive file path"))
    if historical and excluded(path):
        findings.add(Finding(location, 0, "committed dependency, build, or runtime artifact"))
    return findings


def safe_location(location: str) -> str:
    # Filenames can themselves contain a secret or personal information.
    for pattern in (*PATTERNS.values(), EMAIL):
        location = pattern.sub("[redacted]", location)
    return location.replace("\n", "?").replace("\r", "?")[:240]


def git(repo: Path, *args: str) -> bytes:
    result = subprocess.run(
        ["git", "-C", str(repo), *args], capture_output=True, check=False
    )
    if result.returncode:
        raise AuditError("A Git read failed; repository output was suppressed for privacy.")
    return result.stdout


def scan_commit(data: bytes, oid: str) -> set[Finding]:
    header, _, message = data.decode("utf-8", errors="replace").partition("\n\n")
    findings = scan_text(message, f"commit {oid[:12]} message")
    for role in ("author", "committer"):
        match = re.search(rf"^{role} (.*) <([^<>]*)> \d+ [+-]\d+$", header, re.M)
        location = f"commit {oid[:12]} {role}"
        if not match:
            findings.add(Finding(location, 0, "unrecognized contributor metadata"))
        else:
            findings.update(scan_identity(location, match.group(1), match.group(2)))
    return findings


def audit(repo: Path, include_unreachable: bool, ref: str | None = None) -> tuple[set[Finding], int, int]:
    findings: set[Finding] = set()
    skipped_large = 0
    scanned = 0
    git(repo, "rev-parse", "--show-toplevel")
    # The default checks every local ref. A selected ref is resolved to a single
    # commit first, so user input can never become a rev-list option or range.
    scope = "--all"
    if ref is not None:
        if not ref:
            raise AuditError("An audit ref must identify a commit.")
        scope = git(repo, "rev-parse", "--verify", "--end-of-options", f"{ref}^{{commit}}").decode("ascii").strip()
    commits = git(repo, "rev-list", scope).decode("ascii").splitlines()
    blob_paths: dict[str, set[str]] = {}
    for oid in commits:
        findings.update(scan_commit(git(repo, "cat-file", "commit", oid), oid))
        for entry in git(repo, "ls-tree", "-r", "-z", oid).split(b"\x00"):
            if not entry:
                continue
            info, raw_path = entry.split(b"\t", 1)
            _mode, kind, blob = info.decode("ascii").split()
            if kind != "blob":
                continue
            path = raw_path.decode("utf-8", errors="replace")
            blob_paths.setdefault(blob, set()).add(path)
    for oid, paths in blob_paths.items():
        readable_paths = []
        for path in sorted(paths):
            location = f"blob {oid[:12]} {path}"
            findings.update(scan_path(path, location, historical=True))
            if not excluded(path):
                readable_paths.append(path)
        if not readable_paths:
            continue
        size = int(git(repo, "cat-file", "-s", oid))
        if size > MAX_BYTES:
            skipped_large += 1
            continue
        data = git(repo, "cat-file", "blob", oid)
        for path in readable_paths:
            findings.update(scan_bytes(data, f"blob {oid[:12]} {path}"))
        scanned += 1

    paths = set(git(repo, "ls-files", "-z", "--cached", "--others", "--exclude-standard").split(b"\x00"))
    for raw_path in sorted(paths):
        if not raw_path:
            continue
        path = raw_path.decode("utf-8", errors="replace")
        if excluded(path):
            continue
        location = f"worktree {path}"
        findings.update(scan_path(path, location))
        local = repo / path
        if local.is_symlink():
            # Never follow a repository symlink into an unrelated private file.
            findings.update(scan_text(str(local.readlink()), location))
            continue
        if not local.is_file():
            continue
        if local.stat().st_size > MAX_BYTES:
            skipped_large += 1
            continue
        findings.update(scan_bytes(local.read_bytes(), location))
        scanned += 1

    if include_unreachable:
        lines = git(repo, "fsck", "--full", "--unreachable", "--no-reflogs").decode("ascii").splitlines()
        for line in lines:
            parts = line.split()
            if len(parts) != 3 or parts[0] != "unreachable":
                continue
            kind, oid = parts[1:]
            if kind == "commit":
                findings.update(scan_commit(git(repo, "cat-file", kind, oid), oid))
            elif kind == "blob":
                if int(git(repo, "cat-file", "-s", oid)) > MAX_BYTES:
                    skipped_large += 1
                    continue
                findings.update(scan_bytes(git(repo, "cat-file", kind, oid), f"unreachable blob {oid[:12]}"))
                scanned += 1
    return findings, scanned, skipped_large


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--repo", type=Path, default=Path.cwd(), help="Repository root (default: current directory)")
    parser.add_argument("--ref", help="Audit this commit and its ancestors instead of every local ref; checkout files are still scanned")
    parser.add_argument("--include-unreachable", action="store_true", help="Also inspect locally unreachable Git objects")
    args = parser.parse_args(argv)
    try:
        root = Path(git(args.repo, "rev-parse", "--show-toplevel").decode().strip())
        findings, scanned, skipped_large = audit(root, args.include_unreachable, args.ref)
    except (OSError, ValueError, AuditError):
        print("Audit incomplete: a file or Git object could not be read. Details suppressed for privacy.", file=sys.stderr)
        return 2
    for finding in sorted(findings):
        line = f":{finding.line}" if finding.line else ""
        print(f"{safe_location(finding.location)}{line}: {finding.category} [value redacted]")
    print(f"Scanned {scanned} file/blob versions; {len(findings)} finding(s).")
    if skipped_large:
        print(f"Audit incomplete: {skipped_large} file/blob version(s) exceeded the {MAX_BYTES // (1024 * 1024)} MiB limit.")
        return 2
    return 1 if findings else 0


if __name__ == "__main__":
    raise SystemExit(main())
