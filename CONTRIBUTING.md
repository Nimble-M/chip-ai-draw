# Contributing

Issues and pull requests are welcome in English or Chinese. Describe what you tried, what happened and the expected drawing. Include the app version, operating system and a minimal synthetic example. Review [SECURITY.md](SECURITY.md) before sharing material.

## Set up

Use Node.js 22.18+ on the 22.x line or Node.js 24, npm and Python 3.12+. Run the following commands from the repository root.

```sh
npm ci
npm --prefix packages/mcp-server ci
npm run dev
```

Open <http://localhost:6002/en> or <http://localhost:6002/zh>. The editor's first build downloads the version pinned in `packages/mcp-server/src/drawio-version.json`. Set `DRAWIO_WAR` to a local copy of the same archive for an offline build. The application also loads fonts at build time. Manual editing and the automated tests do not require a model account.

Installation leaves your Git hooks and configuration unchanged. You can commit to a branch and push to your fork without local publication files.

## Check a change

```sh
npm run check -- --error-on-warnings
npm run check:types
npm run test:ci
npm --prefix packages/mcp-server test
npm --prefix packages/mcp-server run build
npm --prefix packages/mcp-server run check-package
python3 -m unittest discover -s tests/release
npm run build
npx playwright install chromium
npx playwright test tests/e2e/copilot.spec.ts tests/e2e/workbench-documents.spec.ts
```

For the full Chromium suite, build both the application and MCP as above. Run `CI=true npx playwright test --workers=4 --retries=0` in a POSIX shell. The test server uses the production build on loopback. The desktop workflow also exercises an installed Debian package on an isolated Ubuntu runner.

Keep chip operations in `packages/chip-core`. Cover changes with an editable example or regression test. Verify that saving and reopening preserves other pages. Keep the MCP and desktop definitions in sync. Preserve existing attribution in modified files.

Build the desktop on the target platform. Use `npm run dist:portable` in a native Windows x64 checkout or follow [Linux packaging](docs/linux.md). These commands do not publish releases.

## Licensing

Review [NOTICE](NOTICE), [LICENSE](LICENSE) and [the upstream license](LICENSES/Apache-2.0.txt). Identify third-party sources and applicable permissions. Only submit changes you are authorized to contribute under the applicable terms.
