<!-- Modified for Chip AI Draw (2026). See MODIFICATIONS.md. -->
# Chip AI Draw

[简体中文](docs/cn/README_CN.md) · [Examples](examples/chip/) · [Circuit guide](docs/en/circuit-workbench.md) · [MCP setup](packages/mcp-server/README.md)

Draw HBM and DRAM architectures, lay out through-silicon vias (TSVs) and microbumps, and wire digital circuits. Save the result as an editable `.drawio` file. You can adjust an array’s pitch after moving individual sites by hand.

**No model key is needed for manual or parametric drawing.** AI editing and an MCP server for external agents are optional.

![A half adder wired to an enabled sum register](public/registered-sum.png)

[Open the editable circuit](examples/chip/registered-sum.drawio) · [Explore a DRAM read path](examples/chip/dram-read-path.drawio) · [Inspect an HBM TSV layout](examples/chip/hbm-tsv.drawio)

## Get started

**Desktop.** Check [Releases](https://github.com/Nimble-M/chip-ai-draw/releases) for available downloads. The Windows x64 target is a portable `ChipAIDraw.exe`. Linux x86-64 builds provide a [Debian package and portable archive](docs/linux.md). Desktop builds include the editor and runtime. Upgrade by closing the editor, keeping your [data directory and backups](docs/storage.md) and installing the new package.

**From source.** Use Node.js 22.18+ in the 22.x line or Node.js 24, with npm. From the repository root, run

```sh
npm ci
npm run dev
```

Open [the English workspace](http://localhost:6002/en). The first run downloads the pinned draw.io editor and verifies its SHA-256 checksum. If you already have the matching `draw.war`, set `DRAWIO_WAR` to its path. See the [version and checksum](packages/mcp-server/src/drawio-version.json).

## Make a 3 × 4 TSV array

1. Open **Chip workbench → Arrays** and select **TSV array**.
2. Set **Rows** to `3` and **Columns** to `4`.
3. Click **Create editable array**. You should see 12 sites.
4. Choose **File → Export…**, select draw.io and export the file. Use **File → Open diagram…** to reopen it.
5. Select the array, change **Horizontal pitch** and click **Apply changes**.

Some circuit and library controls still have Chinese labels. The [circuit guide](docs/en/circuit-workbench.md) pairs key labels with English explanations.

To try a larger design, open the [HBM architecture](examples/chip/hbm-architecture.drawio) or [pad ring](examples/chip/pad-ring.drawio) from your checkout. The examples use illustrative data. Use dedicated EDA tools for design-rule checks and manufacturing sign-off.

## Copilot and conversations

- Open **Chat history** in the side panel to find an earlier conversation. A new chat shares your drawing when the panel is idle.
- While a reply streams, type your next message, interrupt and resend an edited prompt, or start a separate window with its own canvas. Switching chats asks before stopping an active response.
- Send `/compact` to reduce the history passed to the model. Full messages remain visible locally. After a context error, a retry using your own model may call it up to eight extra times to summarize long input. Check important numbers against the original.

## Work with a model or an agent

- **In the editor**, configure your own [model provider](docs/en/ai-providers.md). A remote provider can receive prompts and diagram content. Use only data you are authorized to share with it.
- **In an MCP client**, follow the [local installation guide](packages/mcp-server/README.md). The server runs over stdio and opens its own local preview. Exchange complete `.drawio` files with the desktop app. Save a separate copy when handing a drawing to another editor.
- **For reusable circuits**, try the [read-stage library](examples/chip/read-stage.chiplib.json) or [masked-write library](examples/chip/masked-write.chiplib.json). The desktop app and local MCP server share a module library by default when run under the same OS account.

## Development

Run the application tests from the repository root. The MCP server has its own lockfile and test suite.

```sh
npm test -- --run
npm --prefix packages/mcp-server ci
npm --prefix packages/mcp-server test
```

Use `npm run build` for a production web build. To build the Windows portable app, install dependencies in a native Windows x64 checkout and run `npm run dist:portable`. The output is `release/ChipAIDraw.exe`.

## License and origins

Chip AI Draw is an independent derivative of [Next AI Draw.io](https://github.com/DayuanJiang/next-ai-draw-io/tree/c9dc5f5cc62e7e5a327a62b39027d80033e1548c) by Dayuan Jiang and contributors. Original Chip AI Draw contributions are source-available under [MITNC-1.0](LICENSE). Upstream rights remain under [Apache-2.0](LICENSES/Apache-2.0.txt). See [NOTICE](NOTICE), [changes](MODIFICATIONS.md) and the [draw.io asset terms](https://github.com/jgraph/drawio/blob/v32.0.2/README.md#license).

See [Contributing](CONTRIBUTING.md) for development checks and [Security](SECURITY.md) for private reporting.
