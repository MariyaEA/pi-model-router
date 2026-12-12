"""Read the model pool shared with the Pi router."""
import json
import os
from pathlib import Path


def resolve_pool(name=None):
    if name is None:
        name = os.environ.get("ROUTER_MODEL_POOL", "original")
    pools = json.loads((Path(__file__).resolve().parents[1] / "src/model-pools.json").read_text())
    if name not in pools:
        raise ValueError(f"Unknown ROUTER_MODEL_POOL: {name}")
    return name, pools[name]


def recovery_models_json(pool):
    """Pi models.json overrides that apply each model's required OpenRouter routing (mirrors src/models.ts)."""
    providers = {}
    for model in pool.values():
        routing = model.get("openRouterRouting")
        if routing is not None:
            providers.setdefault(model["provider"], {"modelOverrides": {}})["modelOverrides"][model["id"]] = {
                "compat": {"openRouterRouting": routing}}
    return {"providers": providers}


def model_id(model):
    return f"{model['provider']}/{model['id']}"


def router_environment(environment, source):
    name, pool = resolve_pool(source.get("ROUTER_MODEL_POOL", "original"))
    _, original = resolve_pool("original")
    _, recovery = resolve_pool("recovery")
    providers = [*original.values(), *recovery.values()]
    env = dict(environment)
    for provider in providers:
        if provider not in pool.values():
            env.pop(provider["credential"], None)
            env.pop(provider["ttlVariable"], None)
    names = ["ROUTER_MODE", "ROUTER_PIN_MODEL", "ROUTER_PIN_EFFORT",
             "ROUTER_MIN_RESPONSE_MS", "ROUTER_ENGINE"]
    for model in pool.values():
        names.extend((model["credential"], model["ttlVariable"]))
    env.update({key: source[key] for key in names if key in source})
    env.update(ROUTER_MODEL_POOL=name, ROUTER_BENCHMARK="1", ROUTER_TRACE="/tmp/router-trace.jsonl")
    return env
