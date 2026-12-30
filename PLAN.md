# Plan: sheet-music cleaner as a phone web app

Take photos of sheet music on a phone, tap Convert, get one cleaned A4 PDF.

## Decisions

- Cleaning runs in the phone browser: a TypeScript port of `puhasta.sh`, run in a Web Worker. No server.
- Hosting: Cloudflare Pages at https://cleanpage.pages.dev, deployed manually with `npm run deploy` in `web/`.
- Capture: the phone's own camera app, opened with `<input type="file" accept="image/*" capture="environment">`, plus a gallery picker.
- PDF pages are always A4.
- Target devices: Samsung A54 (Chrome) first, but it must also work on other Android phones and on iPhone (Safari 16.4+).
- First version features: reorder and delete pages, a preview with a black/white level slider, installable and offline (PWA), sharing through the phone's share sheet.
- Repo layout: bash scripts in `cli/`, web app in `web/`.

## Technologies

| Concern | Choice |
|---|---|
| Build | Vite + TypeScript |
| UI | Plain TypeScript (Preact if the UI grows) |
| Image processing | Own TypeScript pipeline in a Web Worker, OffscreenCanvas for JPEG encoding |
| PDF | `pdf-lib` |
| Reordering pages | `SortableJS` |
| Storage | IndexedDB through `idb-keyval` |
| Install and offline | `vite-plugin-pwa` |
| Sharing | Web Share API, falling back to a download |
| Tests | Vitest, comparing the port against ImageMagick output from `testdata/` |
| Hosting | Cloudflare Pages |

## Architecture

```
┌──────────────── Main thread (UI) ────────────────┐
│  Pages screen   →  Preview screen  →  Convert    │
│  [Take photo]      cleaned view       pdf-lib    │
│  thumbnails        B/W level slider   share/save │
│  drag, delete                                    │
└───────┬───────────────────────┬──────────────────┘
        │ store/load photos     │ postMessage(photo, levels)
   ┌────▼──────┐        ┌───────▼─────────────────────┐
   │ IndexedDB │        │ Web Worker: pipeline.ts     │
   │ originals │        │ decode → gray → background  │
   │ settings  │        │ → divide → level → edge     │
   └───────────┘        │ fill → JPEG                 │
                        └─────────────────────────────┘
```

### Pipeline (same steps as `puhasta.sh`)

1. Decode with `createImageBitmap` (applies EXIF rotation), scale the long side down to about 3500 px (300 dpi at A4), convert to grayscale.
2. Estimate paper brightness: ⅛-scale copy with pure white excluded, morphological close with a disk, blur, scale back up.
3. Divide the image by that estimate, then apply levels (default black 45%, white 92%).
4. Turn white every non-white pixel connected to the image edge through other non-white pixels.
5. Encode as JPEG and place it on an A4 page, fitted inside.

`pipeline.ts` works on plain grayscale arrays with no DOM access, so the same code runs in the worker and in Node tests.

### Reliability

- Process one photo at a time and scale photos down first, to stay inside Safari's memory limits on iPhone.
- Store original photos in IndexedDB, so pages survive the browser reloading the tab while the camera app is open.
- The background estimate depends only on the photo, so cache it per photo. Moving the slider then reruns only levels and the edge fill, on a preview about 1000 px wide. The full-resolution version is made only when you tap Convert.
- Levels are one global setting, with an optional override per page.
- Not covered: straightening pages photographed at an angle (perspective correction). This could be added later with OpenCV.js.

## Phases

1. Port the pipeline to TypeScript, plus a Node test that compares it with ImageMagick on the photos in `testdata/`.
2. Minimal app: take photos, list them, convert, download the PDF. Test on a phone through a Cloudflare preview deploy.
3. Robustness: Web Worker, scaling photos down, IndexedDB storage.
4. Reorder and delete pages, then the preview with the level slider.
5. Sharing through the share sheet, then installable offline version (PWA).
6. ~~Connect Cloudflare Pages to the repo for production deploys, and write a README.~~ Dropped: few changes are expected, so manual deploys are enough. The README was written anyway.
