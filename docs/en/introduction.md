<!-- Modified for Chip AI Draw (2026). See MODIFICATIONS.md. -->
# Chip AI Draw

Create editable HBM and DRAM diagrams, arrange through-silicon vias and microbumps, and wire digital circuits. Manual drawing needs no model key.

<!-- demo: tour -->

## Your first array

Open **Chip workbench → Arrays → TSV array**. Enter 3 rows and 4 columns and click **Create editable array**. Change the horizontal pitch and use **Apply changes**. Save a .drawio file, then reopen it to edit the parameters.

## Copilot

Select **Chat history** on the right to switch conversations. An idle chat can start another thread on the same drawing. During a reply, open an independent window for parallel work. Edit a prompt or use **Stop and send** to interrupt the current reply. Type `/compact` to shorten the next request while retaining the full local history.

A model provider may receive messages, drawings and attachments. A retry after a context error may use additional billed calls to condense an oversized prompt with your own model. Verify summaries against the source.

## Explore
- [Digital circuit workbench](./circuit-workbench.md)
- [Editable register example](../../examples/chip/registered-sum.drawio)
- [Connect an MCP client](./mcp-clients.md)
- [Configure a model](./ai-providers.md)
- [Editor controls](./editor.md)
- [Versions and undo](./versions.md)
