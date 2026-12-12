"""TRP2 adapter extending Harbor's installed Pi agent."""

import json
import os
import shlex

from harbor.agents.installed.pi import Pi

from benchmarks.model_pools import recovery_models_json, resolve_pool, router_environment


def pi_model_configuration_command():
    """Shell command that writes Pi models.json routing overrides for the recovery pool, or None."""
    name, pool = resolve_pool(os.environ.get("ROUTER_MODEL_POOL", "original"))
    config = recovery_models_json(pool)
    if name != "recovery" or not config["providers"]:
        return None
    directory = '"${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}"'
    return (f"set -e; mkdir -p {directory}; "
            f"printf '%s\\n' {shlex.quote(json.dumps(config))} > {directory}/models.json; "
            f"chmod 600 {directory}/models.json")


class RoutedPi(Pi):
    async def install(self, environment):
        await self.exec_as_agent(
            environment,
            command=(
                "set -e; "
                "ARCH=$(uname -m); "
                "echo Runtime architecture: $ARCH; "
                "tar -xzf /router/runtime/pi-runtime-$ARCH.tar.gz "
                "-C /usr/local; "
                "node --version; "
                "pi --version"
            ),
        )
        configuration = pi_model_configuration_command()
        if configuration:
            await self.exec_as_agent(environment, command=configuration)


    def build_cli_flags(self):
        flags = super().build_cli_flags()
        return (
            f"{flags} --extension "
            "/router/extensions/router.ts"
        ).strip()

    async def exec_as_agent(
        self, environment, *args, **kwargs
    ):
        kwargs["env"] = router_environment(kwargs.get("env") or {}, os.environ)

        return await super().exec_as_agent(
            environment, *args, **kwargs
        )
