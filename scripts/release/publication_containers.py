"""Container readers for the Electron portable executable, ASAR and split archives."""
from __future__ import annotations
import json
import os
from pathlib import Path
import re
import shutil
import struct
import subprocess
import tempfile
import zlib
import lzma
import bz2

MAX_MEMBER = 256 << 20
NSIS = b"\xef\xbe\xad\xdeNullsoftInst"
VOLUME = re.compile(r"(?i)^(?:(.+\.tar\.xz)\.(\d{3})|(.+\.exe)\.part(\d{2})|(gui)\.(\d{2}))$")


class AuditError(ValueError):
    pass


def volume(name):
    m = VOLUME.fullmatch(name)
    if m:
        base, number = next((a, b) for a, b in zip(m.groups()[::2], m.groups()[1::2]) if a)
        return ("ChipAIDraw.exe" if base.lower() == "gui" else base), int(number)
    return None


def assemble(entries, read, child, where):
    groups = {}
    for name, source in entries:
        part = volume(name)
        if part:
            base, number = part
            groups.setdefault(base, []).append((number, source))
    for base, parts in groups.items():
        if sorted(i for i, _ in parts) != list(range(1, len(parts) + 1)):
            raise AuditError(f"{where}: incomplete or duplicate download volume")
        data = bytearray()
        for _, source in sorted(parts):
            block = read(source)
            if len(data) + len(block) > MAX_MEMBER:
                raise AuditError(f"{where}: reconstructed file exceeds inspection limit")
            data.extend(block)
        child(base, bytes(data))


def seven_zip():
    options = [os.environ.get("CHIP_DRAW_7ZIP"), shutil.which("7zz"), shutil.which("7z"),
               Path.home() / ".local/bin/7z"]
    if os.name == "nt" and os.environ.get("ProgramFiles"):
        options.append(Path(os.environ["ProgramFiles"]) / "7-Zip/7z.exe")
    for path in options:
        if path and Path(path).is_file():
            return str(Path(path).resolve())
    raise AuditError("Install 7-Zip or set CHIP_DRAW_7ZIP to inspect the NSIS portable executable")


def decompress(data, inspect, where):
    limit = 850 << 20
    if data.startswith(b"\x1f\x8b"):
        # gzip permits arbitrary metadata in its extra, filename and comment.
        if len(data) < 10 or data[3] & 0xe0:
            raise AuditError(f"{where}: invalid gzip header")
        pos = 10
        if data[3] & 4:
            length = struct.unpack_from("<H", data, pos)[0]
            inspect(data[pos+2:pos+2+length], where)
            pos += 2 + length
        for flag in (8,16):
            if data[3] & flag:
                end = data.index(0, pos)
                inspect(data[pos:end], where)
                pos = end + 1
        decoder = zlib.decompressobj(31)
    elif data.startswith(b"\xfd7zXZ\x00"):
        decoder = lzma.LZMADecompressor(format=lzma.FORMAT_XZ, memlimit=1 << 30)
    else:
        decoder = bz2.BZ2Decompressor()
    decoded = decoder.decompress(data, limit + 1)
    if len(decoded) > limit or not decoder.eof or decoder.unused_data:
        raise AuditError(f"{where}: incomplete, oversized or trailing compressed data")
    return decoded


def nsis(data, child, check_name, inspect, where):
    # Inspect names before extraction. Extract only the NSIS format, in a fresh
    # private directory, and require every listed file to have been inspected.
    marker = data.index(NSIS)
    size, payload_size, block = struct.unpack_from("<III", data, marker + len(NSIS))
    if size > MAX_MEMBER or payload_size != len(data) - marker + 4:
        raise AuditError(f"{where}: unsupported NSIS header")
    inspect(data[:marker], where)
    start = marker + 28
    header = data[start:start+(block & 0x7fffffff)]
    if block & 0x80000000:
        decoder = zlib.decompressobj(-15)
        header = decoder.decompress(header, size + 1)
        if not decoder.eof or decoder.unused_data:
            raise AuditError(f"{where}: unsupported NSIS header compression")
    if len(header) != size:
        raise AuditError(f"{where}: incomplete NSIS header")
    inspect(header, where)
    with tempfile.TemporaryDirectory() as tmp:
        base = Path(tmp)
        exe = base / "portable.exe"
        exe.write_bytes(data)
        tool = seven_zip()
        common = [tool, "-tNsis", "-sccUTF-8", "-bd"]
        result = subprocess.run([*common, "l", "-slt", str(exe)], capture_output=True, timeout=120)
        if result.returncode:
            raise AuditError(f"{where}: unreadable NSIS installer")
        header, sep, listing = result.stdout.decode("utf-8").replace("\r\n", "\n").partition("\n----------\n")
        size = re.search(r"(?m)^Physical Size = (\d+)$", header)
        if not sep or not size or int(size[1]) != len(data):
            raise AuditError(f"{where}: unknown installer data or trailing overlay")
        expected = {}
        for record in listing.strip().split("\n\n"):
            fields = dict(line.split(" = ", 1) for line in record.splitlines() if " = " in line)
            name = fields["Path"].replace("\\", "/")
            check_name(name, where)
            if (fields.get("Encrypted") == "+" or "Symbolic Link" in fields or "Hard Link" in fields
                    or name.casefold() in expected or int(fields.get("Size") or 0) > MAX_MEMBER):
                raise AuditError(f"{where}: unsafe installer member")
            if fields.get("Folder") != "+" and "D" not in fields.get("Attributes", "").split():
                expected[name.casefold()] = name
        output = base / "contents"
        output.mkdir()
        result = subprocess.run([*common, "x", "-y", "-o" + str(output), str(exe)],
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=300)
        if result.returncode:
            raise AuditError(f"{where}: NSIS extraction failed")
        found = set()
        for f in output.rglob("*"):
            if f.is_symlink() or not f.resolve().is_relative_to(output):
                raise AuditError(f"{where}: link in installer")
            if f.is_dir():
                continue
            name = f.relative_to(output).as_posix()
            if not f.is_file() or name.casefold() not in expected or f.stat().st_size > MAX_MEMBER:
                raise AuditError(f"{where}: unexpected extracted member")
            found.add(name.casefold())
            child(name, f.read_bytes())
        if not found or found != set(expected):
            raise AuditError(f"{where}: incomplete installer extraction")


def asar(data, child, check_name, where):
    first, header_size, pickle_size, json_size = struct.unpack_from("<4I", data)
    start = 8 + header_size
    if first != 4 or pickle_size + 4 != header_size or json_size > header_size - 8 or start > len(data):
        raise AuditError(f"{where}: invalid ASAR header")
    def unique(pairs):
        obj = dict(pairs)
        if len(obj) != len(pairs):
            raise AuditError(f"{where}: duplicate ASAR entry")
        return obj
    header = json.loads(data[16:16+json_size], object_pairs_hook=unique)
    pending = [("", header["files"])]
    spans = []
    while pending:
        parent, files = pending.pop()
        for part, entry in files.items():
            if not part or "/" in part or "\\" in part:
                raise AuditError(f"{where}: invalid ASAR component")
            name = parent + part
            check_name(name, where)
            if "link" in entry or entry.get("unpacked"):
                raise AuditError(f"{where}: unsupported ASAR link or external member")
            if "files" in entry:
                pending.append((name + "/", entry["files"]))
                continue
            offset, size = int(entry["offset"]), int(entry["size"])
            if min(offset, size) < 0 or size > MAX_MEMBER or start + offset + size > len(data):
                raise AuditError(f"{where}: invalid ASAR payload")
            spans.append((offset, offset + size))
            child(name, data[start+offset:start+offset+size])
    end = 0
    for left, right in sorted(spans):
        if left != end:
            raise AuditError(f"{where}: unaccounted ASAR bytes")
        end = right
    if start + end != len(data):
        raise AuditError(f"{where}: trailing ASAR data")
