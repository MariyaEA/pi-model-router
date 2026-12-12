#!/usr/bin/env bash

set -euo pipefail

cd "$(dirname "$0")/.."

ROOT="$PWD"

export PYTHONPATH="$ROOT:${PYTHONPATH:-}"
export ROUTER_ENGINE=rules
case "${1:-}" in
    smoke) test "${ROUTER_ALLOW_LIVE_SMOKE:-}" = 1 || { echo "Live smoke is not authorized"; exit 1; } ;;
    A|B|Best|all) test "${ROUTER_ALLOW_OFFICIAL:-}" = 1 || { echo "Official held-out run is not authorized"; exit 1; } ;;
    *) echo "Usage: $0 smoke|A|B|Best|all"; exit 1 ;;
esac

: "${ROUTER_RUN_ID:?Set a new run identifier}"
case "$ROUTER_RUN_ID" in
    *[!a-zA-Z0-9_-]*) echo "Invalid run identifier"; exit 1 ;;
esac
python3 -B - <<'PYTHON'
import json
import runpy
from pathlib import Path
audit = runpy.run_path("scripts/audit-results.py")
manifest = json.loads(Path("benchmarks/heldout.json").read_text())
if tuple(manifest["tasks"]) != audit["TASKS"] or tuple(manifest["configurations"]) != audit["CONFIGS"]:
    raise SystemExit("STOP: held-out manifest differs from the frozen task IDs or arms")
PYTHON
JOBS_DIR="artifacts/reruns/$ROUTER_RUN_ID"
if [ -e "$JOBS_DIR" ]; then
    echo "Run directory already exists"
    exit 1
fi

: "${GEMINI_API_KEY:?GEMINI_API_KEY is missing}"
: "${GROQ_API_KEY:?GROQ_API_KEY is missing}"
mkdir -p artifacts/reruns
mkdir "$JOBS_DIR"
python3 -B - "$JOBS_DIR/provenance.json" <<'PY'
import hashlib
import json
from pathlib import Path
import subprocess
import sys

files = sorted([*Path("src").rglob("*.ts"), Path("extensions/router.ts"),
                Path("scripts/run-benchmarks.sh"), Path("benchmarks/harbor_adapter.py"),
                Path("benchmarks/heldout.json"), Path("package-lock.json")])
Path(sys.argv[1]).write_text(json.dumps({
    "git_head": subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip(),
    "source_sha256": {str(path): hashlib.sha256(path.read_bytes()).hexdigest() for path in files},
    "pi": "1.8.0", "harbor": "0.28.0",
}, indent=2) + "\n")
PY

MOUNTS="$(python3 -c '
import json, os
print(json.dumps([
    {
        "type": "bind",
        "source": os.getcwd() + "/src",
        "target": "/router/src",
        "read_only": True
    },
    {
        "type": "bind",
        "source": os.getcwd() + "/extensions",
        "target": "/router/extensions",
        "read_only": True
    },
    {
        "type": "bind",
        "source": os.getcwd() + "/package.json",
        "target": "/router/package.json",
        "read_only": True
    },
    {
        "type": "bind",
        "source": os.getcwd() + "/.local-runtime",
        "target": "/router/runtime",
        "read_only": True
    }
]))
')"

COMMON=(
    -a benchmarks.harbor_adapter:RoutedPi
    --ak version=1.8.0
    --ak reasoning_effort=medium
    --mounts "$MOUNTS"
    --artifact /tmp/router-trace.jsonl
    --allow-agent-host generativelanguage.googleapis.com
    --allow-agent-host api.groq.com
    --max-retries 0
    --skip-credential-checks
)

select_mode() {
    if [ "$1" = "Best" ]; then
        export ROUTER_MODE=routed
        unset ROUTER_PIN_MODEL ROUTER_PIN_EFFORT
    else
        export ROUTER_MODE=pinned
        export ROUTER_PIN_MODEL="$2"
        export ROUTER_PIN_EFFORT=medium
    fi
}

run_smoke() {
    local config="$1"
    local model="$2"

    select_mode "$config" "$model"

    harbor run \
        "${COMMON[@]}" \
        -p benchmarks/smoke \
        -m "$model" \
        --job-name "smoke-$config" \
        --jobs-dir "$JOBS_DIR" \
        -n 1
    python3 -B scripts/check-harbor-arm.py "$JOBS_DIR/smoke-$config" 1
}

run_config() {
    local config="$1"
    local model="$2"

    select_mode "$config" "$model"

    local filters=()
    while IFS= read -r task; do
        filters+=(-i "swe-rebench/$task")
    done < <(python3 -c 'import json; print("\n".join(json.load(open("benchmarks/heldout.json"))["tasks"]))')
    test "${#filters[@]}" -eq 10

    harbor run \
        "${COMMON[@]}" \
        -m "$model" \
        -d swe-rebench/swe-rebench-leaderboard \
        "${filters[@]}" \
        --job-name "$config" \
        --jobs-dir "$JOBS_DIR" \
        -n "${CONCURRENCY:-1}"
    python3 -B scripts/check-harbor-arm.py "$JOBS_DIR/$config" 5
}

case "${1:-}" in
    smoke)
        run_smoke A google/gemini-3.5-flash
        run_smoke B groq/openai/gpt-oss-20b
        run_smoke Best google/gemini-3.5-flash
        ;;
    A)
        run_config A google/gemini-3.5-flash
        ;;
    B)
        run_config B groq/openai/gpt-oss-20b
        ;;
    Best)
        run_config Best google/gemini-3.5-flash
        ;;
    all)
        run_config A google/gemini-3.5-flash
        run_config B groq/openai/gpt-oss-20b
        run_config Best google/gemini-3.5-flash
        ;;
    *)
        echo "Usage: $0 smoke|A|B|Best|all"
        exit 1
        ;;
esac
