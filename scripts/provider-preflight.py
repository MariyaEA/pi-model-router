"""Inspect local benchmark prerequisites without making provider requests."""
import argparse
import gzip
import os
from pathlib import Path
import shutil
import subprocess
import tarfile
import json
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from benchmarks.model_pools import resolve_pool


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--require-credentials", action="store_true")
    args = parser.parse_args()
    try:
        name, pool = resolve_pool()
    except ValueError as error:
        parser.error(str(error))
    print(f"Model pool: {name}")
    failures = []
    for command, expected in [
        ([str(ROOT / "node_modules/.bin/pi"), "--version"], "1.8.0"),
        (["harbor", "--version"], "0.28.0"),
    ]:
        if not shutil.which(command[0]):
            failures.append(f"Missing executable: {command[0]}")
            continue
        result = subprocess.run(command, capture_output=True, text=True, check=False)
        version = result.stdout.strip()
        print(f"{Path(command[0]).name}: {version}")
        if result.returncode or version != expected:
            failures.append(f"Expected {expected} from {command[0]}")
    catalog = subprocess.run(["node", "--input-type=module", "-e", """
        import { getModel } from '@earendil-works/pi-ai/compat';
        for (const {provider, id, baseUrl} of JSON.parse(process.argv[1])) {
            const model = getModel(provider, id);
            if (!model || !model.reasoning ||
                (baseUrl && (model.baseUrl !== baseUrl ||
                    !['input', 'output', 'cacheRead', 'cacheWrite'].every(key => model.cost[key] === 0)))) {
                process.exitCode = 1;
            }
            else console.log(provider + '/' + id + ' registered locally; registry rates ' +
                JSON.stringify(model.cost));
        }
    """, json.dumps(list(pool.values()))], cwd=ROOT, capture_output=True, text=True, check=False)
    print(catalog.stdout.strip())
    if catalog.returncode:
        failures.append("Selected Pi catalog models, reasoning support, endpoints or recovery zero tariffs failed validation")
    if not shutil.which("docker"):
        failures.append("Missing Docker CLI")
    for architecture, machine in [("aarch64", 183), ("x86_64", 62)]:
        archive = ROOT / ".local-runtime" / f"pi-runtime-{architecture}.tar.gz"
        try:
            with tarfile.open(archive, "r:gz") as stream:
                node = stream.extractfile("bin/node")
                header = node.read(20) if node else b""
                if (header[:6] != b"\x7fELF\x02\x01" or int.from_bytes(header[18:20], "little") != machine
                        or "bin/pi" not in stream.getnames()):
                    failures.append(f"Invalid Node architecture or missing Pi launcher: {archive.name}")
                else:
                    print(f"{archive.name}: Linux ELF architecture matches")
            with gzip.open(archive, "rb") as stream:
                while stream.read(1024 * 1024):
                    pass
        except (OSError, EOFError, KeyError, tarfile.TarError) as error:
            failures.append(f"{archive.name}: {error}")
    for name in (model["credential"] for model in pool.values()):
        present = bool(os.environ.get(name, "").strip())
        print(f"{name}: {'present' if present else 'absent'}")
        if args.require_credentials and not present:
            failures.append(f"Required credential absent: {name}")
    print("Network, credential validity, quota and remote model availability were not probed.")
    for failure in failures:
        print(f"STOP: {failure}")
    return bool(failures)


if __name__ == "__main__":
    raise SystemExit(main())
