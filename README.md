# Super Chainsaw

A private, browser-based image compressor and background remover. Images are processed on your device and never uploaded; background removal downloads its open model on first use.

![Super Chainsaw desktop studio preview showing the file queue, live before-and-after comparison, and cut controls](docs/media/studio-preview.svg)

**100% browser-based: your images never leave your device.** Only the background-removal model is fetched, once, when you choose that tool.

Need Discord-ready assets? Open the separate **[Discord tools workbench](discord/)** for upload budgets, avatars, emoji, banners, stickers, animated GIF/APNG prep, WebM dimension editing, trim/loop, captions, sticker overlays, audio fades, keyframes, visual effects, animated emoji export, live previews, per-file WebM trim overrides, image decoration with drag-to-crop, local settings profiles, per-file batch skip and upload overrides, source-audio preview, compressor-based audio leveling, and contact sheets. Processing stays in your browser.

## Supported images

- Static JPEG / JPG
- Static PNG
- Static WebP

GIF, SVG, animated PNG, and animated WebP are not supported. Animated images are rejected rather than silently flattened to one frame.

## Run locally

Requires Node.js 20.19+ or 22.12+ and npm.

```sh
npm install
npm run dev
```

Open the local URL printed by Vite. Create a production-ready static site with:

```sh
npm run build
npm run preview
```

The built site is written to `dist/` and can be deployed to any static web host (including GitHub Pages, Netlify, or Vercel). No application server or API is required. Vite uses relative asset URLs, so the build also works from a subpath. The production app is installable and caches its shell plus codecs as they are used; after one successful visit, compression can work offline. Background removal also works offline once its model has been downloaded and cached.

### Deploy to Cloudflare Pages

For a Git-connected Cloudflare Pages project, use:

- **Build command:** `npm run build`
- **Build output directory:** `dist`
- **Root directory:** `/` (the repository root)

For a manual Direct Upload deployment, first run `npm ci && npm run build`, then upload the **contents of `dist/`**. Do not upload the repository source, `src/`, or the `dist/` folder nested inside another folder. The deployed root should contain `index.html` and an `assets/` directory alongside it.

## Use

Compression uses purpose-built WebAssembly encoders: MozJPEG for JPEG, high-effort libwebp for WebP, libavif for AVIF, and OxiPNG level 4 for lossless PNG optimization. The selected codec is loaded only when needed and runs in a Web Worker when the browser supports it, keeping the interface responsive; a main-thread fallback is available.

1. Drop images, choose files, or select a folder.
2. Pick a quick preset—**Balanced**, **Web image**, **Email**, **Thumbnail**, **Social post**, **Compact photo**, **Messaging**, or **Discord**—or customize the settings. Presets set output format, quality, and size together. Discord converts to WebP and applies a 19 MiB per-image target (below 20 MB), reducing quality to 35% before automatically scaling dimensions down further if required.
3. Choose **Keep original**, **WebP**, **AVIF**, **JPEG**, or **PNG** as the output format. Adjust quality for JPEG/WebP/AVIF (PNG uses lossless OxiPNG). AVIF is compact and supports transparency, but some older apps cannot open it. When converting transparent images to JPEG, choose the matte color.
4. Optionally choose a long-edge resize limit; the default preserves original dimensions, aspect ratio is retained, and images are never upscaled. Set **Max file size** to have JPEG/WebP/AVIF quality search for the best tested result under your target, then scale dimensions down if necessary. Quality will not go below 35%; PNG stays lossless and uses resizing only to meet a target.
5. Compare originals with outputs side by side. Download individual images or package all successful outputs into one ZIP archive. Source files are never overwritten. Customize output filenames with `{name}`, `{ext}`, `{width}`, `{height}`, `{quality}`, and `{index}` tokens. Save named settings profiles in this browser or import/export them as JSON; only settings are stored locally, never image data. `Ctrl/⌘ + Enter` runs the current tool and `Ctrl/⌘ + O` opens the image picker.

### Remove backgrounds

Select images and choose **Remove backgrounds** to create transparent PNG copies. Use the **Edge cleanup** slider to trade fine, wispy detail for cleaner removal of faint background fringe. Model input preserves the source aspect ratio, and the output stays at the original pixel dimensions. Inference runs locally with ONNX Runtime Web and the U²-NetP model. Afterward, choose **Compress these PNGs** to optimize or resize the transparent cutouts. On first use, the model is downloaded from the Hugging Face `djwild/remove-bg` repository and cached in browser storage; only the model is fetched, never the selected images. An internet connection is needed for that first download. The browser's cache may be cleared by the user or browser. The model-based workflow is inspired by the browser implementation in [daxmeng/remove-bg](https://github.com/daxmeng/remove-bg); the Python [withoutbg](https://github.com/withoutbg/withoutbg-python) project provides a separate open-weights / API workflow.

JPEG and WebP use lossy encoding, so lowering quality can change fine detail. Raster re-encoding removes metadata such as EXIF; images with EXIF rotation may be normalized to the displayed orientation. PNG transparency is retained except when converting to JPEG, where it is composited over the selected matte. With **Keep original**, if re-encoding is not smaller the original bytes are used. An explicitly chosen conversion is honored even if its output is larger.

“Dead pixels” are not removable overhead: deleting pixels would damage the image. The optional resize setting scales down to a chosen long-edge limit while preserving aspect ratio; it never upscales. Large images may be limited by available browser memory.

## Checks

```sh
npm test
npm run build
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for development guidance. The source is licensed under GNU GPL version 3; see [LICENSE](LICENSE).
