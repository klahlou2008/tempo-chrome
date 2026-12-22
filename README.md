# Tempo

A Chrome extension that finds downloads on a page and measures whether parallel requests can save time on your file.

[Download the project ZIP](https://github.com/klahlou2008/tempo-chrome/archive/refs/heads/main.zip) · [Privacy and permissions](PRIVACY.md) · [Report a problem](https://github.com/klahlou2008/tempo-chrome/issues)

![Tempo showing the website and file input, automatic mode, and Chrome downloads tab](docs/tempo.png)

## Try it in Chrome

1. Extract the ZIP to a folder you plan to keep. Open **Start.html** for a guided walkthrough.
2. Go to `chrome://extensions` in desktop Chrome 123 or later. Enable **Developer mode** and click **Load unpacked**.
3. Choose the **Tempo** subfolder containing `manifest.json`. Pin Tempo from the extensions menu.
4. Visit a download page and click Tempo. Try the [Python release archive](https://www.python.org/ftp/python/3.13.5/) and filter for `embed-amd64.zip`. Select **Check file** to inspect the server response before downloading.

No build step, API key or Tempo account is required. This is an unpacked extension. Review the code before installing and keep the folder in place. To uninstall, choose **Remove** on the extensions page.

## Three ways to start

| What you have | What to do |
| --- | --- |
| An open page | Click Tempo to scan the current tab. **Show button** highlights a control on the original page. You handle any sign-in or form there. |
| A website address or file URL | Paste it into **Website or file** and choose **Check link**. For dynamically loaded content, try **Scan in tab**. |
| A download already in Chrome | Open **Chrome downloads**. Pause or resume in Chrome, copy an HTTPS address, or check if a fresh Tempo transfer is possible. |

**Keep the Tempo tab open**, even when paused. Closing or reloading it loses the transfer. Chrome does not expose partially downloaded bytes to Tempo. A fresh transfer starts at zero and leaves the original alone. If a download is nearly finished, resuming in Chrome is usually the better choice.

Use the original site for one-time links, signed-in downloads and browser-generated files. Even checking a one-time URL could consume it. Common installer formats go through Chrome. Opening an installer requires a separate click and confirmation.

## When does it help?

Tempo asks for one byte. For files of at least 8 MiB, it checks the returned range, total size and version validator. It writes each part at its final position in the file you choose. It checks every response and stops if the version or expected range changes.

Automatic mode measures throughput with one request and then with four. It keeps up to four when the measured improvement is at least 12%. Otherwise the extra requests finish their current ranges and Tempo returns to one. You can also set a fixed limit of one, two or four. Short transfers may finish before the comparison ends.

### A controlled experiment

I compared Chrome's download manager and Tempo on the same 96 MiB file served locally on Windows. The test used Chrome 159, one run per case, and an isolated browser storage file in place of Tempo's save dialog. All four files matched the original SHA-256 digest.

| Simulated server policy | Chrome | Tempo |
| --- | ---: | ---: |
| Separate bandwidth cap per request | 24.2 s | 8.9 s |
| One shared bandwidth cap | 24.1 s | 24.4 s |

The location of the bottleneck matters. Parallel requests helped under a per-request cap. Under a shared cap, Chrome finished slightly sooner. These timings describe this test setup only. A separate public ZIP download from python.org matched the ordinary download byte for byte.

## Development

The project uses plain JavaScript, Manifest V3 and the File System Access API. The extension lives in `Tempo/`. The standalone page at `Tempo/index.html` has limited access to servers that allow cross-origin requests.

| File | Responsibility |
| --- | --- |
| `menu.js` and `finder.js` | Handle toolbar actions and discover candidate links and buttons |
| `browser.js` | Manage page results, Chrome downloads and permissions |
| `transfer.js` | Validate byte ranges, schedule workers, retry and measure throughput |
| `app.js` | Handle confirmation, file selection, progress and cancellation |

Run the tests from the project root with Node.js 22 or newer. No packages are required.

```sh
node tests/core.cjs --fast
node tests/large.cjs
node tests/core.cjs --bench
```

The first command starts a temporary loopback server and tests range handling, redirects, pause, retries and invalid responses. The second simulates a 10 GB stream and checks for gaps and overlaps without writing 10 GB to disk. The optional benchmark compares one request and automatic mode in Node. Its file size and client differ from the Chrome experiment above.

When reporting an issue, include the Chrome version, platform, mode and a public reproduction page. Remove signed URLs and other private details.
