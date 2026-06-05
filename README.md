# ListPick

Turn any repeated list on the web into a CSV in one click.

Open a product grid, job board, search results, or directory — ListPick detects the repeating items automatically, shows you a live preview, and downloads clean, structured CSV. No configuration, no account, no data leaves your browser.

## What it does

1. **Detects** repeated item patterns on the active tab using pure DOM analysis — no configuration needed.
2. **Previews** the inferred columns and a sample of rows in the side panel before you export.
3. **Highlights** the detected items on the page so you can confirm the right list was picked.
4. **Exports** as RFC-4180 CSV with formula-injection protection, named `listpick_{host}_{date}.csv`.
5. **Scroll-harvest** (optional): automatically scrolls the page to load lazy-loaded items before exporting — requires a one-time host-permission prompt.

Everything runs locally in your browser. Zero network calls, zero telemetry.

## Browser support

Chrome / Chromium MV3. Side panel requires Chrome 114+.

## Known v1 limits

- **Virtualised lists:** Sites using react-window, TanStack Virtual, or similar recycler patterns only mount a small window of DOM rows at a time. ListPick detects this signature and warns you — only on-screen rows can be captured. Workaround: use the site's own export feature if available.
- **Shadow DOM:** Records inside a closed shadow root are not accessible. Behaviour is the same as any normal DOM inspection tool.
- **Cross-origin iframes:** Content inside `<iframe src="...">` on a different origin is not accessible per browser security policy. Rows visible in the main frame are exported normally.
- **Scroll-harvest on SPAs:** Some single-page apps load content via intersection observer rather than scroll events. If the item count stops growing after a few scrolls, the harvest plateaus early. Manually scroll a bit and re-detect.

## Permissions

ListPick requests the minimum permissions needed:

| Permission | Why |
|---|---|
| `activeTab` | Read DOM of the tab you are currently viewing |
| `sidePanel` | Show the ListPick side panel |
| `storage` | Reserved — not currently used |
| `scripting` | Inject the content script |
| `optional_host_permissions: *://*/*` | Requested at runtime, only when scroll-harvest is enabled, so the content script can remain active across page scrolls that reload the frame |

No broad host permissions are requested up front. The optional host permission is prompted by Chrome's native UI at the moment you click "Load all items by scrolling" — it can be revoked at any time in `chrome://extensions`.

**No data is sent anywhere.** All detection, extraction, and CSV serialisation happen inside your browser. There is no analytics, no crash reporting, no remote logging.

## Development

```bash
pnpm install
pnpm dev       # hot-reload dev build → build/chrome-mv3-dev/
pnpm build     # production build → build/chrome-mv3-prod/
pnpm test      # unit tests (vitest)
```

Load the extension in Chrome:

1. Go to `chrome://extensions`
2. Enable **Developer mode** (top right)
3. Click **Load unpacked** and select `build/chrome-mv3-dev/`
4. Pin the ListPick icon to the toolbar
5. Navigate to any page with a list and click the icon to open the side panel

## License

MIT
