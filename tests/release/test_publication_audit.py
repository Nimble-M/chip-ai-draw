import gzip
import hashlib
import io
import json
import os
from pathlib import Path
import shutil
import struct
import subprocess
import sys
import tarfile
import tempfile
import unittest
import zipfile

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts/release"))
from publication_audit import Audit, AuditError
from publication_containers import assemble


def zip_bytes(name, data):
    stream = io.BytesIO()
    with zipfile.ZipFile(stream, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr(name, data)
    return stream.getvalue()


def tar_xz(name, data):
    stream = io.BytesIO()
    with tarfile.open(fileobj=stream, mode="w:xz") as archive:
        info = tarfile.TarInfo(name)
        info.size = len(data)
        archive.addfile(info, io.BytesIO(data))
    return stream.getvalue()


def make_asar(name, data):
    header = json.dumps({"files": {name: {"offset": "0", "size": len(data)}}}).encode()
    pad = (-len(header)) % 4
    return struct.pack("<4I", 4, 8 + len(header) + pad, 4 + len(header) + pad, len(header)) + header + bytes(pad) + data


class PublicationGate(unittest.TestCase):
    def test_encoded_paths_secrets_and_safe_diagnostics(self):
        local = "/".join(("", "home", "fixture-user", "design"))
        unc = "\\" * 2 + "internal-host" + "\\" + "department"
        secret = hashlib.sha256(b"synthetic token").hexdigest()
        for value in (local.encode(), local.encode("utf-16le"), local.encode("utf-16be"),
                      local.replace("/", "%2f").encode(), unc.encode(), json.dumps(unc).encode(),
                      ("sk-" + secret).encode(), ("password = " + json.dumps(secret)).encode()):
            with self.subTest(), self.assertRaises(AuditError) as error:
                Audit().file("notes.md", value)
            self.assertNotIn("fixture-user", str(error.exception))
        with self.assertRaises(AuditError) as error:
            Audit([secret]).file(secret + ".txt", b"hello")
        self.assertNotIn(secret, str(error.exception))
        Audit().file("doc.txt", b"Use the release directory.")

    def test_nested_runtime_and_split_assets(self):
        private = "Example " + "deployment depot"
        nested = make_asar("main.js", gzip.compress(private.encode("utf-16le")))
        package = tar_xz("ChipAIDraw/payload.zip", zip_bytes("runtime.asar", nested))
        parts = [("portable.tar.xz.001", package[:31]), ("portable.tar.xz.002", package[31:])]
        gate = Audit([private])
        with self.assertRaisesRegex(AuditError, "private identifier"):
            assemble(parts, lambda v: v, gate.file, "public assets")
        with self.assertRaisesRegex(AuditError, "incomplete"):
            assemble(parts[1:], lambda v: v, gate.file, "public assets")
        with self.assertRaises(AuditError):
            gate.file("portable.tar.xz.001", parts[0][1])

    def test_uninspectable_inputs_and_private_configs_fail_closed(self):
        for name, data in [
            ("BUILD_MANIFEST.json", b'{"audience":"private"}'),
            ("runtime.asar", make_asar("a", b"abc") + b"x"),
            ("data.tgz", gzip.compress(b"hello") + b"extra"),
            ("archive.zip", zip_bytes("../.env", b"data")),
            ("notes.bin", b"version https://git-lfs.github.com/spec/v1\n"),
        ]:
            with self.subTest(name=name), self.assertRaises(AuditError):
                Audit().file(name, data)

    def test_contributor_installs_do_not_enable_publisher_hooks(self):
        for folder in (ROOT, ROOT / "packages/mcp-server"):
            package = json.loads((folder / "package.json").read_text(encoding="utf-8"))
            for entry in ("preinstall", "install", "postinstall", "prepare"):
                script = package["scripts"].get(entry, "").lower()
                for change in ("husky", "core.hookspath", "install-publication-hooks", "pre-push"):
                    self.assertNotIn(change, script)
            self.assertNotIn("husky", package.get("devDependencies", {}))

    def test_real_git_push_blocks_history_tag_and_allows_clean_root(self):
        with tempfile.TemporaryDirectory() as t:
            repo, remote = Path(t, "checkout"), Path(t, "remote.git")
            subprocess.run(["git", "init", "-q", "--bare", str(remote)], check=True)
            subprocess.run(["git", "init", "-q", "-b", "main", str(repo)], check=True)
            def git(*args, success=True):
                result = subprocess.run(["git", "-C", str(repo), *args], capture_output=True,
                                        env={**os.environ, "CHIP_DRAW_PRIVACY_RULES": "", "CHIP_DRAW_AUDIT_PYTHON": sys.executable})
                if success:
                    self.assertEqual(result.returncode, 0, result.stderr.decode(errors="replace"))
                return result
            git("config", "user.name", "Release Test")
            git("config", "user.email", "release@example.invalid")
            git("config", "core.hooksPath", ".maintainer-hooks")
            (repo / ".maintainer-hooks").mkdir()
            shutil.copy2(ROOT / ".maintainer-hooks/pre-push", repo / ".maintainer-hooks/pre-push")
            checkout_tools = repo / "scripts/release"
            checkout_tools.mkdir(parents=True)
            for name in ("publication_audit.py", "publication_containers.py", "publication-examples.json"):
                shutil.copy2(ROOT / "scripts/release" / name, checkout_tools)
            git("add", ".")
            git("commit", "-qm", "Clean root")
            missing = git("push", str(remote), "main", success=False)
            self.assertNotEqual(missing.returncode, 0)
            self.assertIn(b"private publication rules", missing.stderr)
            (repo / ".publication-private.json").write_text(json.dumps({"forbidden_literals": ["fixture-deployment-only"]}))
            git("push", str(remote), "main")
            clean = git("rev-parse", "HEAD").stdout.decode().strip()
            value = "/".join(("", "home", "synthetic-build", "app"))
            git("tag", "-a", "bad-notes", "-m", value)
            blocked = git("push", str(remote), "refs/tags/bad-notes", success=False)
            self.assertNotEqual(blocked.returncode, 0)
            self.assertNotIn(value.encode(), blocked.stderr)
            (repo / "readme").write_text(value)
            git("add", "readme")
            git("commit", "-qm", "Earlier revision")
            (repo / "readme").write_text("Portable app")
            git("commit", "-qam", "Clean tip")
            blocked = git("push", str(remote), "main", success=False)
            self.assertNotEqual(blocked.returncode, 0)
            self.assertIn(b"Publication blocked", blocked.stderr)
            self.assertEqual(git("ls-remote", str(remote), "main").stdout.decode().split()[0], clean)


if __name__ == "__main__":
    unittest.main()
