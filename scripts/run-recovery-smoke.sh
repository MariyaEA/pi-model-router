#!/usr/bin/env bash

set -euo pipefail

cd "$(dirname "$0")/.."

ROOT="$PWD"

export PYTHONPATH="$ROOT:${PYTHONPATH:-}"
export ROUTER_ENGINE=rules

: "${NVIDIA_API_KEY:?NVIDIA_API_KEY is missing}"
: "${OPENROUTER_API_KEY:?OPENROUTER_API_KEY is missing}"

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
    --mounts "$MOUNTS"
    --artifact /tmp/router-trace.jsonl
    --allow-agent-host integrate.api.nvidia.com
    --allow-agent-host openrouter.ai
    --max-retries 0
    --skip-credential-checks
)

run_smoke() {
    local config="$1"
    local model="$2"

    if [ "$config" = "Best" ]; then
        export ROUTER_ENABLED=true
    else
        export ROUTER_ENABLED=false
    fi

    harbor run \
        "${COMMON[@]}" \
        -p benchmarks/smoke \
        -m "$model" \
        --job-name "recovery-$config-$RUN_ID" \
        --jobs-dir artifacts/recovery-integration \
        -n 1
}


RUN_ID="$(date +%Y%m%d-%H%M%S)"

run_smoke A openrouter/nvidia/nemotron-3-ultra-550b-a55b:free
run_smoke B nvidia/z-ai/glm-5.3-flash
run_smoke Best openrouter/nvidia/nemotron-3-ultra-550b-a55b:free
