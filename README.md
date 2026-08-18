# dsh-workspace-pin

A [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) browser plugin that keeps your **workspace list sorted by recency**: whenever a session changes (new message, tool call, …), its workspace is automatically pinned to the top of the sidebar.

> DSH 网页客户端插件：自动把**最近发生变化的会话所在工作区**顶到侧边栏工作区列表最前。

## Features

- **Automatic pinning** — the workspace whose sessions changed most recently always floats to the top; the whole list stays ordered by recency (ties keep your current order).
- **Zero churn** — reorder passes are debounced (800 ms) and only issue moves while the display order actually diverges from the recency order. Idle = no RPC traffic.
- **Polite to manual drag** — after you drag workspaces around by hand (or any external order change without session activity), automatic reordering pauses for 30 seconds instead of snapping back.
- **On/off switch** — Settings → General → *工作区自动置顶 / Auto-pin recent workspaces*.
- **Durable order** — moves are written through the workspace registry (`workspaces.insertBefore`), so the pinned order survives reloads.

## Install

The package is a `dsh.bundle` — an npm package that declares a profile patch layer, so it installs through the built-in `dsh plugin` command (a thin pnpm forwarder that reconciles installed bundles into the profile).

From a git checkout (recommended until it reaches npm):

```bash
dsh plugin --profile web add github:Chang-Tong/dsh-workspace-pin
```

From a local clone:

```bash
dsh plugin --profile web add /path/to/dsh-workspace-pin
```

From npm (once published):

```bash
dsh plugin --profile web add dsh-workspace-pin
```

Then restart `dsh web`. The sidebar list will reorder automatically; disable it any time in **Settings → General**.

> Note: the plugin reorders the durable workspace registry order — the same order you see in the sidebar and the drag-and-drop target. Manual drags are respected for 30 s; the settings switch stops pinning entirely.

## How it works

The browser half (the `dsh.client` package) subscribes to the workspace and session list stores. For each workspace it computes recency as the newest `updatedAt` over its sessions (falling back to the workspace `createdAt` when a workspace has no sessions). When the display order diverges from the recency-descending order, it simulates the minimal `insertBefore` sequence and executes it through the `workspaces` service.

The node half is an empty apply — this is a pure browser-surface plugin, wired into the web profile by the bundle's `cordis.patch.yml` (inserts the `workspace-pin` row) and the package.json `dsh.client` declaration (registers the browser bundle with the web client roster).

## Development

```bash
pnpm install
pnpm build        # tsdown → lib/index.js (node half) + lib/client.js (browser bundle)
```

The client bundle is committed to the repo so git-based installs need no build step. It is plain JavaScript on purpose: it builds with no dependency on the rapidly evolving dsh type packages — everything it touches at runtime arrives through the loader's frozen module table (`react`) and the cordis services declared in `inject`.

## Compatibility

Built against the DeepSeek Harness `0.1.0-rc` line (`dsh plugin` command, `dsh.web` profile, cordis client-runner). It depends only on stable client services (`workspaces`, `sessions`, `timer`, `slots`, `locale`), the `settings.general.item` slot, and the `insertBefore` workspace verb.

## License

[MIT](./LICENSE)
