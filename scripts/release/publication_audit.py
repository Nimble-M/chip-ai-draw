"""Inspect Git objects and the actual bytes destined for a public release."""
from __future__ import annotations

import argparse
import base64
from functools import lru_cache
import hashlib
import io
import json
import lzma
import os
from pathlib import Path, PurePosixPath, PureWindowsPath
import re
import struct
import stat
import subprocess
import sys
import tarfile
import tempfile
from urllib.parse import quote
import zipfile
import zlib


from publication_containers import AuditError, MAX_MEMBER, NSIS, asar, assemble, decompress, nsis, volume


MAX_EXPANDED = 4 * 1024**3
LOCAL_RULES = ".publication-private.json"
HOME = re.compile(rb"(?i)(?:/(?:home|users)/|[a-z]:[/\\]+users[/\\]+)([\w.@ -]{1,80})[/\\]")
NETWORK_SHARE = re.compile(rb"(?<![\\\w:/])([\\]{2,8})([a-zA-Z0-9][\w.-]{0,100})([\\]{1,4})([\w.$-]{1,100})(?=[\\/\s\"'\x00]|$)")
KEY = re.compile(rb"-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----\s+[A-Za-z0-9+/=\r\n]{64,}")
TOKEN = re.compile(rb"(?<![\w-])(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[\w]{35,}|"
                   rb"sk-(?:proj-|svcacct-)?[\w-]{25,}|AKIA[A-Z0-9]{16}|"
                   rb"glpat-[\w-]{20,}|xox[baprs]-[\w-]{20,})")
INLINE_SECRET = re.compile(rb"""(?i)["']?(?:access_token|github_token|api[_-]?key|client_secret|password)["']?\s*[:=]\s*["']([A-Za-z0-9_+/=-]{24,})["']""")
PRIVATE_FILES = {LOCAL_RULES, ".git", ".publish.local.json", ".netrc", "_netrc",
                 ".git-credentials", ".gitconfig", ".pypirc", ".npmrc", ".ssh", ".gnupg",
                 ".artifacts", ".ds_store", "thumbs.db", "id_rsa", "id_ed25519", "id_ecdsa"}
PRIVATE_FILES.update({".local", "credentials.json", "release_token.txt", "release_token.txt.txt"})
# Reviewed verbatim non-secret constants used in the editor's settings and examples.
PUBLIC_CONSTANTS = {
    b"GOOGLE_GENERATIVE_AI_API_KEY", b"next-ai-draw-io-ai-api-key", b"your-google-api-key-here",
    b"your-openai-api-key-here", b"your-openrouter-api-key-here", b"your-github-personal-access-token-here",
}


@lru_cache(maxsize=1)
def public_examples():
    # Each exception is bound to exact bytes of a public dependency AND exact
    # matched text. It cannot exempt another match or a changed file.
    return json.loads(Path(__file__).with_name("publication-examples.json").read_text(encoding="utf-8"))


def git(repo, *args):
    return ["git", "--no-replace-objects", "-c", "safe.directory=" + repo.as_posix(), "-C", str(repo), *args]


def private_values(repo, token_file=None, *, required=False):
    paths = [repo / LOCAL_RULES]
    if os.environ.get("CHIP_DRAW_PRIVACY_RULES"):
        paths.append(Path(os.environ["CHIP_DRAW_PRIVACY_RULES"]))
    values = []
    for directory in (Path.home(), repo):
        if len(directory.parts) > 2:
            values.extend((str(directory), directory.as_posix()))
    configured = False
    for path in paths:
        if path == repo / LOCAL_RULES and not path.exists():
            continue
        try:
            rules = json.loads(path.read_text(encoding="utf-8-sig"))["forbidden_literals"]
            if not isinstance(rules, list) or not all(isinstance(s, str) and len(s.encode("utf-8")) >= 4 for s in rules):
                raise ValueError
        except (OSError, ValueError, KeyError, TypeError):
            raise AuditError("Cannot read the private publication rules") from None
        values.extend(rules)
        configured |= bool(rules)
    if required and not configured:
        raise AuditError("A nonempty machine-private publication rules file is required")
    if token_file:
        token = Path(token_file).read_text(encoding="utf-8-sig").strip()
        if len(token) < 12:
            raise AuditError("Invalid local publishing credential")
        values.append(token)
    return values


class Audit:
    def __init__(self, values=()):
        variants = set()
        for value in values:
            for form in {value, value.replace("\\", "/"), value.replace("/", "\\"), json.dumps(value, ensure_ascii=True)[1:-1],
                         json.dumps(value, ensure_ascii=False)[1:-1], quote(value, safe=""), base64.b64encode(value.encode()).decode()}:
                for encoding in ("utf-8", "utf-16le", "utf-16be"):
                    variants.add(form.encode(encoding).lower())
        self.private = tuple(variants)
        self.scanned = set()
        self.expanded = 0

    def content(self, data, where, digest=""):
        lower = data.lower()
        if any(term in lower for term in self.private):
            raise AuditError(f"{where}: private identifier or publishing credential")
        # Windows resources and JSON-escaped paths can contain the same path in other encodings.
        pins = public_examples().get(digest, {}).get("matches", ())
        def reviewed(match):
            return bool(pins) and hashlib.sha256(match[0]).hexdigest() in pins
        # Decode actual wide strings in their original alignment. Dropping all
        # NULs would join unrelated C strings into invented paths.
        samples = [data]
        if b"\x00" in data:
            signatures = ("/home/", "/users/", "\\users\\", "\\\\", "begin ", "sk-", "ghp_", "github_pat_",
                          "akia", "glpat-", "xox", "access_token", "github_token", "api_key", "apikey",
                          "api-key", "client_secret", "password")
            for encoding in ("utf-16le", "utf-16be"):
                positions = set()
                for signature in signatures:
                    needle = signature.encode(encoding)
                    at = lower.find(needle)
                    while at >= 0:
                        positions.add(at)
                        at = lower.find(needle, at + len(needle))
                for at in positions:
                    left = max(at % 2, at - 192)
                    samples.append(data[left:at+1024].decode(encoding, "replace").encode())
        if b"%2f" in lower or b"%5c" in lower:
            samples.append(re.sub(rb"%(2f|5c)", lambda m: bytes.fromhex(m[1].decode()), data, flags=re.I))
        for sample in samples:
            folded = lower if sample is data else sample.lower()
            if any(s in folded for s in (b"/home/", b"/users/", b"\\users\\")):
                for match in HOME.finditer(sample):
                    # A path component of a public HTTP URL is not a local file path.
                    before = sample[max(0, match.start()-200):match.start()]
                    if not (re.search(rb"https?://[a-zA-Z0-9.-]+$", before) or reviewed(match)):
                        raise AuditError(f"{where}: absolute user-profile path")
            if b"\\\\" in sample:
                for match in NETWORK_SHARE.finditer(sample):
                    lead, host, separator, share = (s.lower() for s in match.groups())
                    if len(lead) != len(separator) * 2:
                        continue  # e.g. two TeX macros or two escaped separators inside a path
                    byte_escapes = all(re.fullmatch(rb"(?:x[\da-f]{2}|u[\da-f]{4})-?", s) for s in (host, share))
                    if not (byte_escapes or reviewed(match) or host.endswith(b".invalid")
                            or host in {b"server", b"host", b"machine"} and share in {b"share", b"mountpoint"}):
                        raise AuditError(f"{where}: network share address")
            if b"PRIVATE KEY-----" in sample and KEY.search(sample):
                raise AuditError(f"{where}: credential or private key")
            if any(s in sample for s in (b"gh", b"sk-", b"AKIA", b"glpat-", b"xox")) and TOKEN.search(sample):
                raise AuditError(f"{where}: credential or private key")
            secret_names = (b"access_token", b"github_token", b"apikey", b"api_key", b"api-key", b"client_secret", b"password")
            if any(s in folded for s in secret_names) and any(len(set(m[1])) >= 12 and m[1] not in PUBLIC_CONSTANTS for m in INLINE_SECRET.finditer(sample)):
                raise AuditError(f"{where}: credential assigned a literal value")

    def name(self, name, parent):
        # Check first, so the diagnostic itself never prints the matching private path.
        self.content(name.encode("utf-8", "surrogateescape"), parent + " (entry name)")
        parts = name.replace("\\", "/").lower().split("/")
        for part in parts:
            if (part in PRIVATE_FILES or part.startswith(".publish-token") or part.endswith((".pfx", ".p12"))
                    or part.endswith((".key", ".kdbx")) or (part == ".env" or part.startswith(".env.")) and part not in (".env.example", ".env.sample")):
                raise AuditError(f"{parent}: private configuration or key file")
        if name.startswith(("/", "\\")) or ".." in parts or any(":" in part for part in parts):
            raise AuditError(f"{parent}: absolute or escaping member name")

    def file(self, name, data, parent="artifact", depth=0):
        self.name(name, parent)
        where = parent + "/" + name
        leaf = PurePosixPath(name.replace("\\", "/")).name.lower()
        if volume(leaf) or re.search(r"(?i)(?:\.part\d+|\.\d{2,})$", leaf):
            raise AuditError(f"{where}: a volume requires its complete sibling set")
        if leaf == "build_manifest.json":
            document=json.loads(data.decode("utf-8-sig"))
            if not isinstance(document,dict) or document.get("audience") != "public":
                raise AuditError(f"{where}: non-public manifest")
        if depth > 12 or len(data) > MAX_MEMBER:
            raise AuditError(f"{where}: inspection limit exceeded")
        # Keep the extension: two names for one blob can require different inspections.
        key = (hashlib.sha256(data).digest(), tuple(PurePosixPath(leaf).suffixes[-2:]))
        if key in self.scanned:
            return
        self.expanded += len(data)
        if self.expanded > MAX_EXPANDED:
            raise AuditError("Inspection size limit exceeded")
        if data.startswith(b"version https://git-lfs.github.com/spec/v1"):
            raise AuditError(f"{where}: Git LFS content was not supplied for inspection")
        compressed = data.startswith((b"\x1f\x8b", b"\xfd7zXZ\x00", b"BZh"))
        zipped = data.startswith((b"PK\x03\x04", b"PK\x05\x06"))
        packed_exe = data.startswith(b"MZ") and NSIS in data[:2 << 20]
        if compressed or packed_exe or zipped:
            lower = data.lower()
            if any(term in lower for term in self.private):
                raise AuditError(f"{where}: private identifier or publishing credential")
        else:
            self.content(data, where, key[0].hex())
        child = lambda n, b: self.file(n, b, where, depth + 1)
        if packed_exe:
            nsis(data, child, self.name, self.content, where)
        elif leaf.endswith(".asar"):
            asar(data, child, self.name, where)
        elif leaf in {"chipaidraw.exe"} or leaf.endswith("-win-x64-portable.exe"):
            raise AuditError(f"{where}: unrecognized portable executable")
        elif zipped or leaf.endswith((".zip", ".whl", ".docx", ".xlsx", ".pptx", ".jar")):
            if not zipped:
                raise AuditError(f"{where}: unrecognised ZIP or prepended data")
            end = data.rfind(b"PK\x05\x06", max(0, len(data) - 65557))
            if end < 0 or end + 22 + struct.unpack_from("<H", data, end + 20)[0] != len(data):
                raise AuditError(f"{where}: unexpected ZIP trailer")
            with zipfile.ZipFile(io.BytesIO(data)) as archive:
                self.content(archive.comment, where)
                seen_names = set()
                pieces = {}
                for member in archive.infolist():
                    self.name(member.filename, where)
                    if member.filename.casefold() in seen_names or stat.S_ISLNK(member.external_attr >> 16):
                        raise AuditError(f"{where}: duplicate or linked ZIP member")
                    seen_names.add(member.filename.casefold())
                    self.content(member.comment + member.extra, where)
                    local = member.header_offset
                    name_size, extra_size = struct.unpack_from("<HH", data, local + 26)
                    self.content(data[local+30:local+30+name_size+extra_size], where)
                    extra = member.extra
                    while extra:
                        if len(extra) < 4:
                            raise AuditError(f"{where}: invalid ZIP metadata")
                        field, size = struct.unpack_from("<HH", extra)
                        if len(extra) < size + 4 or field in {0x000D, 0x5855, 0x7855, 0x7875}:
                            raise AuditError(f"{where}: unverified ZIP ownership or extended attributes")
                        extra = extra[4 + size:]
                    if member.file_size > MAX_MEMBER or member.flag_bits & 1:
                        raise AuditError(f"{where}: oversized or encrypted ZIP member")
                    if not member.is_dir():
                        path = PurePosixPath(member.filename)
                        if volume(path.name):
                            pieces.setdefault(str(path.parent), []).append((path.name, member))
                        else:
                            child(member.filename, archive.read(member))
                for parent, entries in pieces.items():
                    assemble(entries, archive.read, lambda n, b: child(parent + "/" + n, b), where)
        elif compressed:
            unpacked = decompress(data, self.content, where)
            if leaf.endswith((".tgz", ".tar.gz", ".tar.xz", ".tar.bz2")) or unpacked[257:262] == b"ustar":
                self.tar(unpacked, child, where)
            else:
                child(leaf.rsplit(".", 1)[0] if "." in leaf else "stream", unpacked)
        elif data[257:262] == b"ustar" or leaf.endswith((".tar", ".tar.xz", ".tar.gz", ".tar.bz2", ".tgz")):
            self.tar(data, child, where)
        elif data.startswith(b"\x89PNG\r\n\x1a\n"):
            self.png(data, where)
        elif (leaf.endswith((".7z", ".rar", ".gz", ".xz", ".bz2", ".gpg", ".enc", ".bundle", ".pack"))
              or data.startswith((b"# v2 git bundle", b"# v3 git bundle", b"7z\xbc\xaf\x27\x1c", b"Rar!\x1a\x07"))
              or data.startswith((b"PACK\0\0\0\2", b"PACK\0\0\0\3"))):
            raise AuditError(f"{where}: unsupported archive or encrypted file")
        self.scanned.add(key)

    def png(self, data, where):
        pos = 8
        while pos + 12 <= len(data):
            length, kind = struct.unpack_from(">I4s", data, pos)
            if pos + length + 12 > len(data):
                raise AuditError(f"{where}: truncated PNG chunk")
            chunk = data[pos + 8:pos + 8 + length]
            pos += length + 12
            if kind == b"zTXt":
                compressed = chunk.split(b"\0", 1)[1][1:]
            elif kind == b"iTXt" and (payload := chunk.split(b"\0", 1)[1]).startswith(b"\1\0"):
                compressed = payload[2:].split(b"\0", 2)[2]
            else:
                continue
            decoder = zlib.decompressobj()
            decoded = decoder.decompress(compressed, MAX_MEMBER)
            if not decoder.eof:
                raise AuditError(f"{where}: invalid or oversized PNG metadata")
            self.content(decoded, where)

    def tar(self, data, child, where):
        pieces = {}
        seen = set()
        last = 0
        with tarfile.open(fileobj=io.BytesIO(data), mode="r:") as archive:
            for member in archive:
                self.name(member.name, where)
                if member.name in seen:
                    raise AuditError(f"{where}: duplicate TAR member")
                seen.add(member.name)
                self.content(json.dumps(member.pax_headers).encode(), where)
                if (member.uid or member.gid or member.uname not in ("", "root")
                        or member.gname not in ("", "root")
                        or set(member.pax_headers) - {"path", "mtime", "size", "comment"}):
                    raise AuditError(f"{where}: local TAR ownership or extended attributes")
                if "comment" in member.pax_headers and not re.fullmatch(r"[0-9a-f]{40}|[0-9a-f]{64}", member.pax_headers["comment"]):
                    raise AuditError(f"{where}: unexpected TAR metadata")
                last = member.offset_data + ((member.size + 511) // 512) * 512
                if member.isdir():
                    continue
                if not member.isfile() or member.size > MAX_MEMBER:
                    raise AuditError(f"{where}: unsupported TAR member")
                path = PurePosixPath(member.name)
                if volume(path.name):
                    pieces.setdefault(str(path.parent), []).append((path.name, member))
                else:
                    child(member.name, archive.extractfile(member).read())
            for parent, entries in pieces.items():
                assemble(entries, lambda m: archive.extractfile(m).read(),
                         lambda n, b: child(parent + "/" + n, b), where)
        if not seen or len(data) < last + 512 or data[last:].strip(b"\0"):
            raise AuditError(f"{where}: unaccounted TAR payload or missing terminator")

    def history(self, repo, roots):
        if not roots:
            return
        pending = []
        for ref in roots:
            oid = subprocess.check_output(git(repo, "rev-parse", "--verify", "--end-of-options", ref + "^{object}")).strip()
            pending.append((oid, ""))
        if subprocess.check_output(git(repo, "rev-parse", "--is-shallow-repository")).strip() == b"true":
            raise AuditError("A full Git history is required")
        seen = set()
        with subprocess.Popen(git(repo, "cat-file", "--batch"), stdin=subprocess.PIPE, stdout=subprocess.PIPE) as process:
            try:
                while pending:
                    oid, name = pending.pop()
                    item = (oid, name)
                    if item in seen:
                        continue
                    seen.add(item)
                    process.stdin.write(oid + b"\n")
                    process.stdin.flush()
                    header = process.stdout.readline().split()
                    if len(header) != 3 or int(header[2]) > MAX_MEMBER:
                        raise AuditError("Missing or oversized Git object")
                    raw = process.stdout.read(int(header[2]))
                    if process.stdout.read(1) != b"\n":
                        raise AuditError("Truncated Git object")
                    where = "git:" + oid[:12].decode()
                    kind = header[1]
                    if kind == b"blob":
                        self.file(name or "blob", raw, where)
                    elif kind == b"tree":
                        pieces = []
                        pos = 0
                        while pos < len(raw):
                            end = raw.index(0, pos)
                            mode, component = raw[pos:end].split(b" ", 1)
                            entry = component.decode("utf-8", "surrogateescape")
                            self.name(entry, where)
                            if mode not in {b"40000", b"100644", b"100755", b"120000"}:
                                raise AuditError(f"{where}: unsupported Git tree entry")
                            pos = end + 1 + len(oid) // 2
                            target = raw[end + 1:pos].hex().encode()
                            if volume(entry) and mode in {b"100644", b"100755"}:
                                pieces.append((entry, target))
                            else:
                                pending.append((target, entry))
                        def read_piece(oid):
                            size = int(subprocess.check_output(git(repo, "cat-file", "-s", oid)))
                            if size > MAX_MEMBER:
                                raise AuditError("Git volume exceeds inspection limit")
                            return subprocess.check_output(git(repo, "cat-file", "blob", oid))
                        assemble(pieces, read_piece, lambda n, b: self.file(n, b, where), where)
                    else:
                        self.content(raw, where)
                        identities = re.findall(rb"(?m)^(?:author|committer|tagger) .*? <([^>]+)> ", raw.partition(b"\n\n")[0])
                        for address in identities:
                            domain = address.rpartition(b"@")[2].lower()
                            if b"." not in domain or domain.endswith((b".local", b".lan", b".localhost")):
                                raise AuditError(f"{where}: machine-local Git identity")
                        for line in raw.partition(b"\n\n")[0].splitlines():
                            if line.startswith((b"tree ", b"parent ", b"object ")):
                                pending.append((line.split()[1], ""))
            finally:
                process.stdin.close()


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", type=Path, default=Path.cwd())
    parser.add_argument("--require-private-rules", action="store_true", help="Require machine-private comparison rules")
    parser.add_argument("--rules-root", type=Path, help="Checkout with private comparison rules")
    parser.add_argument("--ref", action="append", default=[])
    parser.add_argument("--all-refs", action="store_true", help="All local branch and tag histories")
    parser.add_argument("--credential-file", type=Path, help="Local publishing credential for exact comparison")
    parser.add_argument("--notes-stdin", action="store_true", help="Inspect the exact release notes from stdin")
    parser.add_argument("--pre-push", action="store_true", help="Read the actual outgoing refs from Git")
    parser.add_argument("files", nargs="*", type=Path)
    args = parser.parse_args(argv)
    try:
        repo = args.repo.resolve()
        audit = Audit(private_values((args.rules_root or repo).resolve(), args.credential_file, required=args.require_private_rules))
        refs = list(args.ref)
        if args.all_refs:
            refs += subprocess.check_output(git(repo, "for-each-ref", "--format=%(refname)")).decode().splitlines()
        if args.pre_push:
            for line in sys.stdin:
                _, oid, destination, remote = line.split()
                if not all(re.fullmatch(r"(?:[0-9a-f]{40}|[0-9a-f]{64})", value) for value in (oid, remote)):
                    raise AuditError("Invalid pre-push ref record")
                audit.name(destination, "outgoing ref")
                if oid.strip("0"):
                    refs.append(oid)
        if not (args.pre_push or refs or args.files or args.notes_stdin):
            parser.error("Specify Git refs or release files to inspect")
        for ref in refs:
            audit.name(ref, "Git ref")
        audit.history(repo, refs)
        if args.notes_stdin:
            audit.file("release-notes.md", sys.stdin.buffer.read(MAX_MEMBER + 1))
        pieces = {}
        for path in args.files:
            if path.stat().st_size > MAX_MEMBER:
                raise AuditError("Release file exceeds the inspection limit")
            audit.name(path.name, "attachment")
            if volume(path.name):
                pieces.setdefault(path.resolve().parent, []).append((path.name, path))
            else:
                audit.file(path.name, path.read_bytes())
        for entries in pieces.values():
            assemble(entries, Path.read_bytes, audit.file, "attachments")
        print(f"Publication audit passed ({len(refs)} refs, {len(args.files)} attachments).")
    except AuditError as exc:
        print(f"Publication blocked: {exc}", file=sys.stderr)
        return 1
    except (OSError, ValueError, EOFError, KeyError, TypeError, struct.error, RuntimeError, IndexError, zipfile.BadZipFile, tarfile.TarError,
            zlib.error, lzma.LZMAError, subprocess.SubprocessError):
        print("Publication blocked: an input could not be fully inspected.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
