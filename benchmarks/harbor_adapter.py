"""TRP2 adapter extending Harbor's installed Pi agent."""

import os

from harbor.agents.installed.pi import Pi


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
        env = dict(kwargs.get("env") or {})

        for name in (
            "GEMINI_API_KEY",
            "GROQ_API_KEY",
            "ROUTER_MODE",
            "ROUTER_PIN_MODEL",
            "ROUTER_PIN_EFFORT",
            "ROUTER_MIN_RESPONSE_MS",
            "ROUTER_ENGINE",
        ):
            if name in os.environ:
                env[name] = os.environ[name]

        env["ROUTER_BENCHMARK"] = "1"
        env["ROUTER_TRACE"] = "/tmp/router-trace.jsonl"

        kwargs["env"] = env

        return await super().exec_as_agent(
            environment, *args, **kwargs
        )
