<div align="center">

<p>

English · [العربية](README.ar.md)

</p>

# <img src="icons/icon128.png" width="24" align="absmiddle" alt=""> Zooom

Zoom webpages in exact 0.5%–50% steps—without your browser’s rigid preset jumps.

<img src="tools/media/demo.png" width="786" alt="Zooom demo">

<p>
  <img src="tools/media/screenshot-1.png" width="260" alt="Zooom main popup">
  <img src="tools/media/screenshot-2.png" width="260" alt="Zooom settings view">
  <img src="tools/media/screenshot-3.png" width="260" alt="Zooom custom OKLCH accent theme">
</p>

<p>

[How to install ↓](#install-no-coding-required)

</p>

</div>

Most browsers lock mouse-wheel and menu zooming to rigid preset jumps (like Chromium’s `100% → 110% → 125% → 150%`). Yet Chromium’s underlying zoom API accepts arbitrary percentages (`0.5%`–`50%` steps across `30%`–`500%`), so Zooom brings exact step control to Chromium-based browsers without breaking page layout or text sharpness.

---

## Features

- **Exact step size (`0.5%`–`50%`):** Adjust directly from the main popup via <kbd>−</kbd> / <kbd>+</kbd>, typing, <kbd>↑</kbd>/<kbd>↓</kbd> (`±1%`), or <kbd>Shift</kbd> + <kbd>↑</kbd>/<kbd>↓</kbd> (`±10%`). Scroll over the zoom percentage to zoom, or double-click it to reset.
- **Custom wheel shortcut:** Defaults to <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>Wheel</kbd> so native <kbd>Ctrl</kbd> + <kbd>Wheel</kbd> stays intact, or click the shortcut box in Settings to assign any modifier + wheel combo (<kbd>Ctrl</kbd>, <kbd>Shift</kbd>, <kbd>Alt</kbd>).
- **Consistent scroll feel at any zoom:** Keeps scroll sensitivity steady from `30%` to `500%` so one notched mouse tick moves one exact step—while handling smooth trackpads and embedded frames (`iframes`) cleanly.
- **Per-site shortcut pause:** One-click toggle to pause the wheel shortcut on design/canvas apps (Figma, Miro, Maps) across the page and its subframes—without disabling popup zoom—plus a Paused sites manager in Settings.
- **Per-domain or Per-tab scope:** Remembers zoom per domain by default—just like your browser—or switch to `Per-tab` to isolate zoom to the active tab.
- **Single-seed OKLCH Material 3 palette:** Make it yours—pick any preset swatch or eyedrop your browser toolbar color with live preview to derive a matching Light/Dark palette.

---

## Install (No Coding Required)

Works in any **Chromium-based browser**.

1. **Download:** Click [**Download Zooom.zip**](https://github.com/a-elmozy/zooom/releases/latest/download/Zooom.zip) to get the latest release directly.
2. **Extract:** Right-click `Zooom.zip` and choose **Extract All…** _(your browser cannot load an extension directly from inside a ZIP file)._
3. **Open Extensions:** Open your browser’s **Extensions** page (via the browser menu or by pasting `chrome://extensions` into the address bar) and turn on **Developer mode**.
4. **Load Zooom:** Click **Load unpacked** and select the main `Zooom` folder (not the folders inside it). Keep this folder somewhere safe like **Documents**—your browser needs it to stay on your computer.

---

## Design Decisions

- **Relying on the browser’s native zoom:** I prototyped a hybrid mode that eased visually with CSS `transform: scale()` during scrolling and settled onto native `tabs.setZoom()` after idle. In real testing, line re-wrapping and fixed headers snapping back to viewport edges created jarring visual jumps. Cutting it left a smaller, predictable, crisp zoom tool.
- **Calming Material 3 Expressive:** Replaced hairline borders with tonal containers and tight `2px` segmented lists, and swapped bouncy overshoot springs on frequently clicked controls for zero-overshoot motion to better suit a browser extension popup.

---

## Permissions & Privacy

Zooom collects **zero analytics**, makes **zero network requests**, and uses no external servers. All settings stay in `chrome.storage.sync`.

- `<all_urls>` + `scripting`: Used strictly to listen for your wheel shortcut across webpages (including subframes) and re-attach after installs or extension reloads without requiring manual tab refreshes.
- `storage`: Saves your step size, shortcut, accent color, zoom scope, and paused sites.

> [!NOTE]
> Chromium restricts extension zoom and the wheel shortcut on browser-internal pages and extension stores, and blocks the wheel shortcut inside the built-in PDF viewer (where popup <kbd>+</kbd> / <kbd>−</kbd> / <kbd>Reset</kbd> controls still work).

---

## License

[MIT](LICENSE)
