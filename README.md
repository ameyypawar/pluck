# ListPick

Turn any repeated list on the web into a CSV in one click.

Open a product grid, job board, search results, or directory — ListPick detects the repeating items automatically and exports their fields as clean, structured CSV. No configuration, no account, no data leaves your browser.

## What it does

- Detects repeated item patterns on the active tab using pure DOM analysis
- Infers columns from the detected items (links, images, text fields)
- Exports as RFC-4180 CSV with a filename that includes the host and date
- Works entirely offline — zero network calls, zero telemetry

## Status

v1 is in active development. The core detection and export engine is complete; the extension UI is coming next.

## Development

```bash
pnpm install
pnpm dev       # hot-reload dev build → build/chrome-mv3-dev/
pnpm build     # production build → build/chrome-mv3-prod/
pnpm test      # unit tests
```

Load the extension: `chrome://extensions` → Developer mode → Load unpacked → pick `build/chrome-mv3-dev/`.

## License

MIT
