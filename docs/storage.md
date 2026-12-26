# Local data, recovery and cleanup

## What survives closing the editor

Use **File → Save .drawio** for a document you can move, back up and reopen elsewhere. A downloaded file is a snapshot. Save again after editing. The editor keeps separate working copies, chat history and diagram versions in IndexedDB on the current origin. Chats are retained until deleted or browser storage is cleared or evicted. Removing a chat leaves the shared drawing in place.

Unsent text is buffered in the tab and saved to IndexedDB after 250 ms of inactivity, on a chat switch and when the page is hidden. Returning to a saved chat restores its own draft. To restore a draft from a closed new chat, open **Chat history** with an empty input and choose its preview. Sending, clearing or explicitly discarding a draft removes it. Files attached to a draft must be selected again. Drafts can contain sensitive text. Avoid using a shared browser profile.

A failed write, a crash before the transaction completes, private browsing or clearing site data can lose local changes. If storage is unavailable, export the drawing and copy the prompt before closing. Keep a separate backup of important files. Different browser profiles, hostnames and ports have separate storage. Desktop attempts to return to the port used for the last saved chat.

## Desktop paths

| Contents | Windows portable | Linux |
| --- | --- | --- |
| Persistent profile | `Chip AI Draw Data` beside the executable, with `%APPDATA%\Chip AI Draw` as a fallback | `$XDG_CONFIG_HOME/Chip AI Draw`, normally `~/.config/Chip AI Draw` |
| HTTP cache | `%LOCALAPPDATA%\Chip AI Draw\Cache\<profile-id>\http` | `$XDG_CACHE_HOME/chip-ai-draw/<profile-id>/http`, normally under `~/.cache` |
| Startup logs | `logs/startup.log` inside the profile | Same |
| Shared circuit library | `~/.chip-ai-draw/mcp/circuit-libraries` | Same |

Set `CHIP_DRAW_USER_DATA_DIR` before launch to choose a profile. This also isolates the cache under the browser profile's `cache` directory. On Windows network shares, Chromium uses a local browser profile under `%LOCALAPPDATA%\Chip AI Draw\BrowserProfiles\<profile-id>`. The initial import preserves the files on the share. Back up both locations with the app closed. To relocate a shared circuit library, configure `CHIP_DRAW_LIBRARY_DIR` for the desktop and MCP processes.

Settings and model files may contain credentials. Keep the profile private. Settings, proxy configuration and the chat port are written to unique sibling files, flushed and renamed. Chromium receives a 128 MiB HTTP cache budget. Other browser storage has its own limits. A non-writable cache root falls back to the profile. Startup logging keeps the active file and one previous file, rotating at 1 MiB each. Server output is excluded from this log.

Close the app before clearing its HTTP cache. Keep IndexedDB, Local Storage, model files and the circuit library. Chromium may also create internal caches in the profile. The Windows launcher extracts the runtime temporarily. It keeps the persistent profile outside the extraction directory.

## Development

Build outputs stay in the checkout under `.next`, `electron-app`, `electron-standalone`, `dist-electron` and `release`. npm and Electron manage their own download caches. Desktop verification creates an isolated test profile and removes it on exit. Screenshots and reports stay in `release/desktop-verification`. Run `--beside-exe` only on a fresh test copy when inspecting the persistent portable profile. Never distribute a profile with a build.

See [Electron application paths](https://www.electronjs.org/docs/latest/api/app), the [XDG Base Directory Specification](https://specifications.freedesktop.org/basedir/latest/) and [VS Code Hot Exit](https://code.visualstudio.com/docs/editing/codebasics#_hot-exit) for related storage and recovery conventions.
