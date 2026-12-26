# Security

Use GitHub's **Security → Report a vulnerability** for private reports. If this option is unavailable, open a public issue asking for a private contact and omit all sensitive details. Include the affected version, platform, impact and a minimal reproduction using invented data in your private report.

## Data handling

- Use manual drawing without a model key. AI requests may include prompts, selected objects, the current diagram, files and previous messages. Retries with long input may send parts of that input to the same model separately.
- Keep API credentials in your local profile or environment. Use only trusted providers and MCP clients. The MCP process runs with the current user's file permissions and can read and write local drawings.
- Local profiles, drawing history, provider settings, logs and module libraries may contain private material. Do not attach them to issues. Inspect exports for hidden pages, labels and metadata first.
- Do not expose a development server publicly. Configure authentication, network access and quotas before self-hosting. Leave optional tracing disabled unless the destination is approved.

## Release checks

Check out the exact source commit with complete history. Run `python3 -B scripts/release/publication_audit.py --ref HEAD` for generic source checks. Review every artifact separately, including its license files and any nested packages. Private comparisons belong only on a trusted publisher machine. Never run a contributor's code with release credentials or private comparison data. No automated scan guarantees the absence of sensitive information.
