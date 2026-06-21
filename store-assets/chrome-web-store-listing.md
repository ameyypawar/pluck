# Pluck — Chrome Web Store submission text

Copy-paste fields for the CWS Developer Dashboard. Matches manifest v0.1.0 exactly
(permissions: activeTab, scripting, downloads, storage, sidePanel; host_permissions: []
empty; optional_host_permissions: *://*/*; content_scripts match: <all_urls>; no remote code).

---

## Single purpose
Pluck has one purpose: to detect the repeated "listed items" on the web page the user
is currently viewing (such as product grids, search results, job listings, or directory
entries) and let the user export them to a CSV file. All detection and extraction run
locally in the browser — Pluck makes no network requests, has no accounts, and transmits
no data.

---

## Permission justifications

### activeTab
Pluck reads the contents of the tab the user is actively viewing only when the user
invokes it (by clicking the Pluck toolbar icon and then "Detect"). activeTab lets Pluck
access that one page, on that explicit user action, to find and extract its list —
without standing access to other tabs or to background browsing.

### scripting
Pluck uses the scripting API to run its list-detection and extraction logic in the
context of the current page when the user invokes it. This is needed to read the page's
rendered DOM, highlight the detected list in the page, and collect the rows and columns
for export. All scripts are bundled in the extension package; no remote code is loaded.

### downloads
Pluck uses the downloads permission to save the extracted list to the user's computer as
a .csv file when the user clicks "Export." This is the extension's only output. It writes
only the CSV the user requested and downloads nothing else.

### storage
Pluck uses chrome.storage to keep the user's local preferences and the in-progress
extraction state (for example the chosen list, the selected columns, and scroll-harvest
progress) on the user's own device. Nothing in storage is sent anywhere; it is local to
the browser.

### sidePanel
Pluck's entire interface is a Chrome side panel where the user previews the detected list,
chooses columns, and exports the CSV. The sidePanel permission is required to open and
display that panel.

### Host permission (content-script match <all_urls> + optional_host_permissions *://*/*)
Pluck's purpose is to extract lists from whatever page the user decides to use it on, so
it must be able to run on any website at the user's request. The content script is declared
for all sites so Pluck is ready the moment the user invokes it, but it stays idle and reads
nothing until the user explicitly clicks "Detect"; it then reads only the page the user is
actively viewing, only to detect and extract the visible list. No broad host permission is
requested up front — host_permissions is empty. The optional host permission (*://*/*) is
requested through Chrome's own runtime prompt only when the user turns on the optional
"Load all items by scrolling" feature, which needs the content script to stay active while
the page loads more items during scrolling; it can be revoked at any time in
chrome://extensions. Pluck never reads pages in the background and never transmits page
content anywhere.

---

## Remote code
No. All code Pluck runs is included in the extension package. Pluck loads and executes no
remotely-hosted code and uses no eval; its content security policy is
`script-src 'self'; object-src 'none'`.

---

## Data usage / Privacy practices

Data collected: **None.** Pluck does not collect, store off-device, sell, or transmit any
user data. The page content it reads is processed entirely on the user's device, and the
resulting CSV is saved directly to the user's computer.

Data-type checkboxes (PII, health, financial, authentication info, personal communications,
location, web history, user activity, website content): **check none.** Pluck transmits
none of these — it reads website content locally but never sends it off the device, so it
does not "collect" data in the Chrome Web Store sense.

Certifications (all three are TRUE — check them):
- [x] I do not sell or transfer user data to third parties, apart from the approved use cases.
- [x] I do not use or transfer user data for purposes that are unrelated to my item's single purpose.
- [x] I do not use or transfer user data to determine creditworthiness or for lending purposes.

---

## Privacy policy (host this and paste the URL into the dashboard)
Pluck is a browser extension that detects repeated lists on the web page you are viewing
and exports them to a CSV file on your device. Pluck does not collect, store, sell, or
transmit any personal data or browsing data. All detection and extraction happen locally
in your browser; no data is sent to the developer or to any third party, and Pluck makes
no network requests of its own. The only data Pluck handles is the content of the page you
explicitly ask it to extract, which is written directly to a CSV file you download.
Preferences and in-progress extraction state are stored locally via Chrome's storage and
never leave your device. Contact: <your contact email>.

---

## Store listing copy

Name: Pluck — Export any list on the web as CSV

Short description (132 char max):
Auto-detect any list of items on a page — products, jobs, results — and export to CSV.
Deterministic, 100% local, no tracking.

Detailed description:
Pluck turns any page of repeated items into a clean CSV. Open the side panel on a product
grid, search results, a job board, or a directory, click Detect, and Pluck finds the
repeated rows and the fields inside them (title, price, image, link, and more), shows you
a preview, and exports a CSV — all in one click.

- Works on any list-style page: e-commerce grids, search results, job listings, directories.
- Deterministic detection — no AI, no credits, no per-use billing.
- 100% local — Pluck makes no network requests, has no accounts, and never sends your data
  anywhere. The CSV is written straight to your device.
- Free and open source (MIT): https://github.com/ameyypawar/pluck

Note: This is an early build posted for testing. Some pages with virtualized/infinite-scroll
lists currently capture only the items rendered on screen.
