<!-- Modified for Chip AI Draw (2026). See MODIFICATIONS.md. -->
# Chip AI Draw MCP

Chip AI Draw exposes its editable chip arrays, digital circuits and architecture tools over MCP stdio. The server opens its own local browser canvas, using the draw.io engine included in the package. The desktop editor and the MCP preview can exchange editable .drawio files.

For a chip-focused assistant, especially a local model, set `CHIP_MCP_PROFILE=workbench` in the server environment to advertise chip tools and file handoff. Omit the variable for the full drawing tool set.

A client using JSON stdio configuration can select the focused server as follows.

```json
{"mcpServers":{"chip-workbench":{"command":"chip-ai-draw-mcp","env":{"CHIP_MCP_PROFILE":"workbench"}}}}
```

## Install a local package

The desktop workbench, built-in Copilot and local stdio MCP share the current OS user’s module library at `~/.chip-ai-draw/mcp/circuit-libraries`. Set `CHIP_DRAW_LIBRARY_DIR` on both processes to use a custom folder. Call `circuit_library` with `action: "list"` to discover collections, then `action: "merge"` with `source_collection_ids` and a destination `collection_id`. Supply `collection_name` to create a new destination. All source versions are copied atomically and identical entries are deduplicated.

Use Node.js 22 or later with npm. If you downloaded the offline bundle, run the following command from its directory. This bundle includes the locked runtime dependencies.

    npm install -g ./chip-ai-draw-mcp.tgz --offline --no-audit --no-fund

From a source checkout, build the package before installing it.

    npm ci
    npm --prefix packages/mcp-server ci
    npm run dist:mcp

This requires Python 3.12+ as `python3`. On Windows you can run `py -3 scripts/release/mcp.py` instead. Look in `release/` for the archive and SHA-256 checksum.

## Connect a client

The published server implements MCP over stdio with a local JSON-RPC adapter. It supports the initialization handshake through revision `2025-11-25`, tool discovery and calls, prompts, ping and cancellation. Each request occupies one line of at most 64 MiB. No model account or hosted MCP relay is required. Your client controls where it sends tool results.

The TypeScript reference client is used only for development interoperability tests. It is excluded from the offline installation archive.

For Codex, add the installed server to the client.

    codex mcp add chip-ai-draw -- chip-ai-draw-mcp

For Cursor or another compatible client, add a stdio entry to the MCP configuration.

    {
      "mcpServers": {
        "chip-ai-draw": {
          "command": "chip-ai-draw-mcp"
        }
      }
    }

VS Code uses the top-level "servers" object and accepts "type": "stdio" on the entry.

On Windows or when the client cannot see the npm bin directory, launch Node with the absolute path to the package's dist/index.js. Obtain the global npm package directory with npm root -g.

    {
      "mcpServers": {
        "chip-ai-draw": {
          "command": "C:/Path/To/node.exe",
          "args": ["C:/Path/To/node_modules/@nimble-minion/chip-ai-draw-mcp/dist/index.js"]
        }
      }
    }

Restart or reload the MCP client after configuring the server. It can call the tools as soon as the server connects. Use start_session to open the preview, then load_diagram with an absolute file path to continue a desktop drawing. Select the intended session and page before editing. Call export_diagram to save an editable .drawio or render a PNG or SVG.

The repository includes optional skills for software help and chip drawing. The MCP tools work without installing either skill. Call get_drawing_guide with topic "chips" to read the same chip workflow used by the desktop assistant.

## Chip tools

| Tool | Operation |
| --- | --- |
| inspect_circuit | Read devices, module boundaries, stable pin IDs, wire endpoints and page revision. Use catalog=true for allowed parameter ranges. |
| edit_circuit | Apply an ordered atomic batch of device, module, wire, layout and duplication operations. Pass the inspected expected_revision when editing existing content. |
| inspect_chip_diagram | Read IDs, parameters, page revision and checks. Supply array_id and site_keys to read specific points. |
| create_chip_array, update_chip_array | Use a workbench preset or custom parameters to create an array. Patch parameters or site assignments by ID. |
| create_chip_architecture, edit_chip_architecture | Use an HBM, DRAM Bank or SoC + DRAM preset or custom inputs. Edit blocks, containers, buses and routes. |
| get_diagram, edit_diagram | Read or patch general draw.io cells |
| list_pages, add_page, rename_page, delete_page | Manage the current document's pages |
| list_saved_diagrams, restore_version | Reopen an autosaved drawing or recover an earlier version |

Autosaves and drawing instructions are stored in ~/.chip-ai-draw/mcp by default. Set DRAWIO_DATA_DIR to another directory or to off to disable autosaving. Add local drawing rules in instructions.md in that directory.

The distribution includes LICENSE, NOTICE, and MODIFICATIONS.md. The bundled draw.io engine and its assets carry their own notices under dist/drawio.

For example, pass `{"operations":[{"op":"insert_module","template":"enabled-register","bits":8}]}` to `edit_circuit`. Inspect the returned instance ID before wiring it. Wires accept pin IDs or a device ID and stable pin key. Nine editable templates include DRAM/HBM digital paths. New pin labels and module frames default to hidden. Use `showPinNames`, `frame` and `numbered` to set these explicitly. Automatic orthogonal paths are saved into the file and rerouted after device moves. [Circuit workflow and batch example](../../docs/cn/circuit-workbench.md)

## Programmable circuit libraries

Use `get_chip_catalog` before drawing. It can search installed module versions, native logic devices, built-in circuit modules, parametric arrays and architectures. Returned entries include input/output pin keys, widths and a callable example.

`circuit_library` imports or exports a `.chiplib.json` using an absolute `path`, or accepts a JSON string as `library`. Capture a selection with `action:"capture"`, `ids`, `module_id`, `name` and `version`. Use `edit_circuit` with `op:"insert_library"`, the module id and version, the desired `bits` and an alias to connect it in the same batch. Inspect the returned instance ID to verify the actual connectivity. Definitions persist under the MCP data directory; existing drawings retain their own editable instances. A browser workbench imports the same file in its circuit library.

Multi-page chip writes require a page selector. Whole-document draw.io export uses no selector. Write a new path, or pass `overwrite:true` to replace an existing drawing that has not changed since load. Single-page exports use a separate destination from a multi-page drawing.

Use `circuit_library(action="list")` to discover collection IDs, version membership and counts. Select a target with `collection_id`, or use `create`, `rename`, `add_module` and `remove` to manage it. Named version-2 files keep their collection identity across hosts. `export_selection` accepts editor IDs and an optional new file path. It works for an editable drawing fragment as well as a native circuit. Exact versions are available in `get_chip_catalog` and `place_circuit_module`.

[File format and workflow](../../docs/cn/circuit-library.md) · [Example library](../../examples/chip/read-stage.chiplib.json)
