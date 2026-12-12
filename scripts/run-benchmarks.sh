#!/usr/bin/env bash

set -euo pipefail

cd "$(dirname "$0")/.."

ROOT="$PWD"

export PYTHONPATH="$ROOT:${PYTHONPATH:-}"
export ROUTER_ENGINE=rules

: "${GEMINI_API_KEY:?GEMINI_API_KEY is missing}"
: "${GROQ_API_KEY:?GROQ_API_KEY is missing}"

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
        --jobs-dir artifacts/integration \
        -n 1
}

run_config() {
    local config="$1"
    local model="$2"

    select_mode "$config" "$model"

    harbor run \
        "${COMMON[@]}" \
        -m "$model" \
        -d swe-rebench/swe-rebench-leaderboard \
        -i swe-rebench/nesquena__hermes-webui-330_interface \
        -i swe-rebench/pyinfra-dev__pyinfra-1679_interface \
        -i swe-rebench/copier-org__copier-2646 \
        -i swe-rebench/olofk__fusesoc-776_interface \
        -i swe-rebench/sigma67__ytmusicapi-909_interface \
        --job-name "$config" \
        --jobs-dir artifacts/heldout \
        -n "${CONCURRENCY:-1}"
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
