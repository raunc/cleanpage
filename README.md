# Cleanpage

Turns phone photos of sheet music into black notes on a clean white background, and combines them into one A4 PDF.

**App:** https://cleanpage.pages.dev. Open it on a phone, take a photo of each page, tap **Convert to PDF**, then share or download the PDF.

Everything runs on the phone. Photos and PDFs are never uploaded; the server only serves the app's own files.

## Using the app

- **Take photo** opens the phone's camera. **From gallery** picks existing photos, several at once.
- **Reorder:** hold a page, then drag it. **Remove:** tap ✕ on it. **Start over** removes all pages.
- **Preview:** tap a page to see it cleaned.
  - **Notes** makes the notes lighter or darker.
  - **Background cleanup** controls how much of the paper turns pure white.
  - Changes apply to that page only. **Use for all pages** makes them the default; **Reset** returns the page to the default.
- **Convert to PDF**, then **Share PDF** or **Download**.
  - In Firefox, which cannot share files, the PDF is downloaded instead.
  - In a Firefox home-screen app, the button says **Open PDF** and shows it in Firefox's PDF viewer.
- **Pages are kept on the phone**, so they survive reloads and the browser closing.
- **Install:** it can be installed from the browser menu (Chrome: ⋮ → Install app). After installing it works offline.
- **Updates:** after a new version is deployed, the app shows *A new version is available*. Tap **Reload** to switch.

## How the cleaning works

The same steps run in the browser (`web/src/pipeline.ts`) and in the bash script (`cli/puhasta.sh`):

1. **Grayscale.**
2. **Estimate the paper's brightness per region.** On a ⅛-size copy, a morphological close (a max filter, then a min filter, over a disk) removes the notes, and a blur smooths the result. Pure white areas are left out of the estimate.
3. **Even out the lighting** by dividing the photo by that estimate.
4. **Apply levels:** the black level and darker becomes black, the white level and lighter becomes white. The defaults are 45% and 92%.
5. **Remove the surroundings:** every non-white pixel connected to the image edge through other non-white pixels turns white. This removes the table, book edges and a facing page around the photographed sheet.

The TypeScript port matches ImageMagick closely: on the test photos 0.03–0.1% of pixels differ between ink and paper, nearly all of them in the speckled edge of a binder.

## Repository layout

| Path | What it is |
|---|---|
| `web/` | The phone app: Vite + TypeScript, no framework |
| `web/src/pipeline.ts` | Image cleaning on plain arrays, with no DOM, so it runs in a worker and in Node tests |
| `web/src/worker.ts` | Web Worker that cleans photos and builds the PDF (pdf-lib) off the main thread |
| `web/src/main.ts` | Page list, conversion, share and download |
| `web/src/preview.ts` | Preview screen with the level sliders |
| `web/src/store.ts` | Pages and levels kept in IndexedDB |
| `web/src/downloads.ts` | How the finished PDF is offered, including the Firefox workarounds |
| `web/e2e/` | End-to-end check in emulated phones (Playwright) |
| `web/test/` | Unit tests, including the comparison with ImageMagick |
| `cli/` | The original bash scripts (ImageMagick) |
| `testdata/` | Phone photos of a public domain edition of Hanon's exercises: `hanon_1.jpg` in a binder on a table, `hanon_2.jpg` a loose page with a shadow |
| `PLAN.md` | The original implementation plan |

## Development

You need Node.js 24 or newer. The comparison tests also need ImageMagick 6 (`convert`).

```sh
cd web
npm install
npm run dev        # development server
npm test           # unit tests; the ImageMagick comparison is skipped without ImageMagick
npm run build      # type-check and build into web/dist
npm run e2e        # end-to-end check of the build in Chromium, WebKit and Firefox
```

The end-to-end check needs Playwright's browsers: `npx playwright install chromium webkit firefox`. On Linux, WebKit also needs `libgtk-4-1`. Run one browser with `npm run e2e -- webkit`. Run the check against the live site with `E2E_URL=https://cleanpage.pages.dev npm run e2e`.

The app icons are rendered from SVG with `npx tsx scripts/icons.ts`.

## Deploying

The app is hosted on Cloudflare Pages, in the project `cleanpage`. Deploys are manual:

```sh
cd web
npx wrangler login   # once per computer
npm run deploy       # builds and uploads web/dist
```

Deploying doesn't depend on git: it uploads whatever is in the working folder.

## Command-line scripts

The bash scripts in `cli/` do the same cleaning with ImageMagick. `puhasta_pdf.sh` also needs `img2pdf`.

```sh
cli/puhasta.sh [-l BLACK,WHITE] photo.jpg ...                # writes photo_bw.jpg next to each photo
cli/puhasta_pdf.sh [-l BLACK,WHITE] [-o out.pdf] photo_*.jpg  # cleans the photos and combines them into one A4 PDF
```

For example, `-l 55,88` gives darker notes and a whiter background than the default `45,92`.

## Known quirks

- **Firefox for Android can't share files,** so there is no Share button in Firefox.
- **A Firefox home-screen shortcut sometimes has no icon.** Restarting Firefox and adding it again fixes it.
- **Chrome on Android sometimes says it installed the app, but no app appears.** The Play Store holds the install in its queue. Restarting Chrome and the Play Store lets it finish.

## License

MIT, see [LICENSE](LICENSE). The sheet music in the test photos is Hanon's *The Virtuoso Pianist*, exercises 1–30, from a public domain edition.
