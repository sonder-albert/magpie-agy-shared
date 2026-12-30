# Antigravity Shared ACP

[中文](README.md) · Unofficial Magpie provider: `agy-shared`

Share one Antigravity CLI chat process per account in a Magpie plugin host. Each Swarm branch gets its own ACP session, stream and tool callbacks. Tested on macOS arm64 with Magpie 0.1.7899 and agy 1.6.5.

```sh
magpie plugin add github:sonder-albert/magpie-agy-shared
magpie plugin login agy-shared
```

Select **Antigravity Shared ACP**. Explicitly link the single signed-in agy TUI account on this machine to reuse its local login directory, or choose Google sign-in for a separate account. Switch your agents and routes to `agy-shared/gemini-4-neon` or another `agy-shared/` model. Existing `agy-tui/` routes stay unchanged.

## Limits

Shared ACP has no default cap on concurrent requests, sessions or tool waits. Explicit gateway limits, a positive AGY_TUI_MAX_PARKED, timeouts, system resources and upstream quotas still apply. Each session has a random loopback MCP capability and a conversation-specific hook policy. Keep original tool IDs and full history. Sessions close after the final answer; later prompts replay history, which can increase input cost. The host retires after 60 seconds idle. A crash interrupts its active sessions; a new request starts a replacement. Login, quota reads, CLI probes and image generation may run other processes. Use the original TUI for video input.

## Live verification

From the repository root, with a dedicated local Magpie gateway and a signed-in account (consumes model quota):

```sh
MAGPIE_E2E_URL=http://127.0.0.1:3425 node test/swarm.e2e.mjs 65
```

Each client tool call issues a random marker. The client submits results in reverse order and checks the streams and markers for cross-talk. Live 0.1.1 result: 65 requests in flight simultaneously, 65 overlapping tool waits and 65 correct markers. All 130 HTTP requests returned 200 in 26 seconds. One chat process, ~508 MiB peak sampled RSS. Actual throughput and memory depend on quota and workload.

Derived from [agy-tui 0.1.125](https://github.com/magpie-community/plugins/tree/933029d7928ea6220c826d290c2f62335a9a0db4/packages/agy-tui) and [upstream proposal #3129](https://github.com/magpie-community/plugins/pull/3129), under the [MIT license](LICENSE). Independently distributed, with shared ACP enabled by default.
