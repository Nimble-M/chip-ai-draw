# Linux desktop

Chip AI Draw targets x86-64 Linux desktops. The native build produces a Debian package and a directory compressed as a tar archive.

## Install

Download the package for your desktop and the matching SHA-256 file. From the download directory run the commands below, adjusting the version as needed.

```sh
sha256sum -c --ignore-missing ChipAIDraw-Linux-x86_64-v0.7.0.sha256
sudo apt install ./ChipAIDraw-Linux-x86_64-v0.7.0.deb
chip-ai-draw
```

The shortcut appears in the Graphics menu. To remove the installed program, use `sudo apt remove chip-ai-draw`. Preserve your own drawings and profile before upgrading.

For a portable copy, extract `ChipAIDraw-Linux-x86_64-v0.7.0.tar.gz` and run `./chip-ai-draw/chip-ai-draw` as a regular user. The portable build requires a desktop with Chromium sandbox support via user namespaces. If the OS blocks it, use the Debian package. Keep sandbox protection enabled.

## Build locally

Use Node.js 22.18+ or 24, npm, GNU tar, dpkg-deb and a Linux x64 environment with GTK 3, NSS, ALSA and a graphical session.

```sh
npm ci
npm run dist:linux
node scripts/smoke-chip-desktop.mjs release/linux-unpacked/chip-ai-draw
```

Playwright launches its default test session for the unpacked app. To verify an installed package with Chromium sandboxing enabled, run `CHIP_DRAW_VERIFY_SANDBOX=1 node scripts/smoke-chip-desktop.mjs /opt/chip-ai-draw/chip-ai-draw` from the checkout. The desktop workflow checks the installed sandbox helper, runs this test and verifies package removal.

Outputs are written to `release/`. Desktop data defaults to `$XDG_CONFIG_HOME/Chip AI Draw` or `~/.config/Chip AI Draw`. Use `CHIP_DRAW_USER_DATA_DIR` for a separate test profile. The local module library normally lives at `~/.chip-ai-draw/mcp/circuit-libraries`.
