# Antigravity Shared ACP

[中文](README.md) · Unofficial Magpie provider: `agy-shared`

Share one Antigravity CLI chat process per account in a Magpie plugin host. Each Swarm branch gets its own ACP session, stream and tool callbacks. Session continuation was tested on macOS arm64 with Magpie 0.1.8055 and agy 1.6.6.

```sh
magpie plugin add github:sonder-albert/magpie-agy-shared
magpie plugin login agy-shared
```

Select **Antigravity Shared ACP**. Explicitly link the single signed-in agy TUI account on this machine to reuse its local login directory, or choose Google sign-in for a separate account. Switch your agents and routes to `agy-shared/gemini-4-neon` or another `agy-shared/` model. Existing `agy-tui/` routes stay unchanged.

For visible child threads in Codex, explicitly ask Codex to use its built-in `spawn_agent` tool and collect the results in the parent. Each worker can use an `agy-shared/` model. Codex owns the thread tree and results. The plugin handles model requests. Tasks created inside agy do not automatically register as Codex threads.

## Limits

Shared ACP has no default cap on concurrent requests, sessions or tool waits. Explicit gateway limits, a positive AGY_TUI_MAX_PARKED, timeouts, system resources and upstream quotas still apply. Each session has a random loopback MCP capability and a conversation-specific hook policy. Keep original tool IDs and full history. The host retires after 60 seconds idle. A crash interrupts its active sessions. A new request starts a replacement. Login, quota reads, CLI probes and image generation may run other processes. Use the original TUI for video input.

If closing a session fails or opening one times out, the next request starts a new process. The previous process can briefly coexist with it while its other sessions finish. Signing out or replacing a login stops that account’s active and draining processes, including pending tool calls.

## Continuation and caching

Clients still send full history. A follow-up can reuse the native session and its MCP server when the login, caller scope, model and effort, tools, search setting, history and previous answer match. Only the new messages go to the live session. Only one concurrent fork can claim a given conversation. Edits, replaced history after compaction, missing scope and unsupported continuations cause a fresh replay. Sessions with staged documents are excluded.

The plugin holds up to 32 completed session handles per account in memory for one hour. Native history lives in agy's own store. Between requests a live session can receive MCP notifications and serve the generic tool catalog. It cannot execute tools until the next request. This keeps its tool descriptions available when a sibling becomes active.

After the chat process exits the plugin can use `session/resume` if that history still exists. agy includes the workspace path in its system instructions. An idle exit removes the temporary directory. On restart the plugin creates an empty one at the same path if available, or a new path if occupied. Set `AGY_TUI_CARRY=0` to disable continuation after a final answer.

The upstream service determines cache reads. A matching prefix does not guarantee a hit. For a token-weighted hit rate, divide the sum of Responses `cached_tokens` by the sum of `input_tokens`, which already includes cache reads. Native compaction rewrites the history prefix and its usage counts toward this total.

While the original MCP call is pending, the plugin appends images and tool text over 10,240 bytes to the same conversation through `session/prompt`. It splits long text at UTF-8 boundaries. Only after agy accepts the full result does MCP receive a short reference. Unsupported deliveries fall back to history replay. The tool wait queue matches prefixes using hashes and bounded text.

## Long conversations in shared ACP

This local revision keeps one `agy acp --process-per-session=false` process. For text over 180,000 UTF-8 bytes it stages a private conversation using the TUI history format, resumes it through `session/resume`, then sends only the final chunk to `session/prompt`. This requires a writable conversation store and an agy version with resume support. A failed resume returns an error. Model overflow is reported as `context_length_exceeded`. The client and agy retain their native compaction behavior. Very long histories can lose earlier details.

The bundled gateway middleware only handles direct `agy-shared/` Chat and Responses requests. It applies the provider's historical inline image budget before forwarding the body, keeping the newest three images within 4 MiB and substituting text for older ones. Current images and tool outputs are preserved. Local chat history stays intact.

## Live verification

For a live lifecycle test on macOS or Linux, set `AGY_PATH` to the absolute path of agy and `MAGPIE_E2E_HOME` to a disposable profile under the system temporary directory. Install this checkout and sign in only to `agy-shared` in that profile. Use the linked TUI account sign-in for `relink`. Run `python3 test/lifecycle.e2e.py agy-shared close new resume relink logout` from the package directory. It starts its own loopback gateway, pauses a real test child to trigger timeouts and checks the original tool result. **Consumes model quota and signs the test profile out.**

From the repository root, with a dedicated local Magpie gateway and a signed-in account (consumes model quota):

```sh
MAGPIE_E2E_URL=http://127.0.0.1:3425 node test/swarm.e2e.mjs 65
```

Additional live tests require `MAGPIE_E2E_URL` set to the dedicated loopback gateway. The `codex-*` tests also require the local Codex CLI and `MAGPIE_E2E_CATALOG` set to the Magpie-generated Codex model catalog JSON. Million-token runs use substantial quota.

```sh
node test/history-images.e2e.mjs codex 6 5
node test/context.e2e.mjs tool 5 240000
node test/context.e2e.mjs pictures 1 330000
node test/context.e2e.mjs window 1 1490000
node test/context.e2e.mjs compact 1 1435000
export MAGPIE_E2E_MODEL=agy-shared/gemini-4-neon
node test/codex-agents.e2e.mjs follow
node test/cache.e2e.mjs siblings 12000 3
node test/codex-window.e2e.mjs 987000 auto 18000 1000000 dense
```

`codex-agents` checks the worker models, overlap, independent answers and parent result in ephemeral Codex threads. The `follow` option sends another request to each existing child. It leaves no desktop chats. The `siblings` test starts branches in succession, then checks that each can still call its own tools concurrently. The `dense` mode alternates letters and digits to reach a million tokens within the Codex single-input limit. Usage reports above the model window remain in the log and are excluded from the peak window calculation.

Set `MAGPIE_E2E_MODEL` explicitly for cache tests. Padding sizes are character counts. Read the measured token counts from usage. The final command runs Codex app-server with user padding, automatic compaction, tool result padding and a minimum peak token count. It uses the catalog's compaction threshold.

```sh
export MAGPIE_E2E_MODEL=agy-shared/claude-sonnet-5-5
node test/cache.e2e.mjs turns 120000
node test/cache.e2e.mjs mixed 30000 5 220000
node test/cache.e2e.mjs fork 24000
node test/cache.e2e.mjs idle 24000
node test/cache.e2e.mjs compact 200000
export MAGPIE_E2E_MODEL=agy-shared/gemini-4-neon
MAGPIE_E2E_EFFORT=high node test/cache.e2e.mjs series 1040000
MAGPIE_E2E_EFFORT=high node test/cache.e2e.mjs native 1489000
node test/codex-window.e2e.mjs 352000 auto 47000 272000
```

For a direct ACP comparison, also set `MAGPIE_E2E_AGY` to the official CLI and `MAGPIE_E2E_ACCOUNT` to a signed-in test profile under the isolated test HOME. Run `node test/direct-cache.e2e.mjs high 150000` to send identical random text along both paths and verify each answer and usage report.

Each client tool call issues a random marker. The client submits results in reverse order and checks the streams and markers for cross-talk. Live 0.1.1 result: 65 requests in flight simultaneously, 65 overlapping tool waits and 65 correct markers. All 130 HTTP requests returned 200 in 26 seconds. One chat process, ~508 MiB peak sampled RSS. Actual throughput and memory depend on quota and workload.

Derived from [agy-tui 0.1.125](https://github.com/magpie-community/plugins/tree/933029d7928ea6220c826d290c2f62335a9a0db4/packages/agy-tui) and [upstream proposal #3129](https://github.com/magpie-community/plugins/pull/3129), under the [MIT license](LICENSE). Independently distributed, with shared ACP enabled by default.
