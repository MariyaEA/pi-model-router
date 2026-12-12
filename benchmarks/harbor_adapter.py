"""TRP2 adapter extending Harbor's installed Pi agent."""

import os

from harbor.agents.installed.pi import Pi

from benchmarks.model_pools import router_environment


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
