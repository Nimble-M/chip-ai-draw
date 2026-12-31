"""Build an offline MCP installation archive with locked production dependencies."""
import hashlib
import json
import os
import shutil
import subprocess
import tarfile
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MCP = "chip-ai-draw-mcp.tgz"


def record(file, name):
    with file.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    return {"name": name, "bytes": file.stat().st_size, "sha256": digest}


def bundle_mcp(archive, output, work):
    """Preserve the tested dist and embed the production dependencies from its lockfile."""
    with tarfile.open(archive, "r:gz") as tgz:
        tgz.extractall(work, filter="data")
    package_dir = work / "package"
    package_file = package_dir / "package.json"
    package = json.loads(package_file.read_bytes())
    lock = ROOT / "packages/mcp-server/package-lock.json"
    locked_package = json.loads(lock.read_bytes())["packages"][""]
    for key in ("name", "version", "dependencies"):
        if package[key] != locked_package[key]:
            raise ValueError(f"MCP archive differs from the lockfile for {key}")
    shutil.copy2(lock, package_dir)
    shutil.copy2(ROOT / "packages/mcp-server/README.md", package_dir)
    package.pop("devDependencies", None)
    package["bundleDependencies"] = list(package["dependencies"])
    package_file.write_text(json.dumps(package, indent=2) + "\n", encoding="utf-8")
    npm = shutil.which("npm.cmd" if os.name == "nt" else "npm")
    if not npm:
        raise RuntimeError("Node.js and npm are required to prepare the MCP archive")
    subprocess.run([npm, "ci", "--omit=dev", "--ignore-scripts", "--prefer-offline",
                    "--no-audit", "--no-fund"], cwd=package_dir, check=True)
    # The reference client is a test fixture. Never bundle its SDK or a
    # model-specific client as a runtime dependency, including transitive ones.
    for manifest in (package_dir / "node_modules").rglob("package.json"):
        name = json.loads(manifest.read_bytes()).get("name", "")
        if name.startswith(("@modelcontextprotocol/", "@anthropic-ai/")):
            raise ValueError("Unexpected SDK in production dependencies")
    for directory in (package_dir / "dist", package_dir / "node_modules"):
        for file in directory.rglob("*"):
            if file.is_file() and file.suffix in {".ts", ".cts", ".mts", ".tsx", ".map"}:
                file.unlink()
    # These upstream development examples contain machine-specific paths.
    # Their separate license files stay with the bundled runtime.
    for package_name, readme_name in (("safer-buffer", "Readme.md"), ("wsl-utils", "readme.md")):
        dependency = package_dir / "node_modules" / package_name
        if (dependency / readme_name).is_file():
            if not any(p.name.lower().startswith("license") for p in dependency.iterdir()):
                raise ValueError("Missing dependency license for " + package_name)
            (dependency / readme_name).unlink()
    packed = subprocess.check_output([npm, "pack", "--ignore-scripts", "--silent", "--pack-destination",
                                      str(output)], cwd=package_dir, text=True).strip()
    (output / Path(packed).name).rename(output / MCP)
    return record(output / MCP, MCP)


def main():
    npm = shutil.which("npm.cmd" if os.name == "nt" else "npm")
    if not npm:
        raise RuntimeError("Node.js and npm are required")
    package = ROOT / "packages/mcp-server"
    output = ROOT / "release"
    output.mkdir(exist_ok=True)
    for task in ("build", "check-package"):
        subprocess.run([npm, "run", task], cwd=package, check=True)
    with tempfile.TemporaryDirectory(dir=output) as tmp:
        work = Path(tmp)
        raw = subprocess.check_output(
            [npm, "pack", "--ignore-scripts", "--silent", "--pack-destination", tmp],
            cwd=package, text=True,
        ).strip()
        archive = work / Path(raw).name
        result = bundle_mcp(archive, work, work / "unpacked")
        os.replace(work / MCP, output / MCP)
        (output / (MCP + ".sha256")).write_bytes(
            (result["sha256"] + "  " + MCP + "\n").encode()
        )
        print("Built", MCP, result["bytes"], "bytes")


if __name__ == "__main__":
    main()
