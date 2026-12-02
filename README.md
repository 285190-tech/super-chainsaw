# Super Chainsaw

A private, browser-based image compressor. It creates smaller **individual image files**—not ZIP archives—and never uploads your images.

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

The built site is written to `dist/` and can be deployed to any static web host (including GitHub Pages, Netlify, or Vercel). No application server or API is required.

## Use

Compression uses purpose-built WebAssembly encoders: MozJPEG for JPEG, high-effort libwebp for WebP, and OxiPNG level 4 for lossless PNG optimization. The selected codec is loaded only when needed and runs in a Web Worker when the browser supports it, keeping the interface responsive; a main-thread fallback is available.

1. Drop images, choose files, or select a folder.
2. Pick a quick preset—**Balanced**, **Web image**, **Email**, **Thumbnail**, or **Discord**—or customize the settings. Presets set output format, quality, and size together. Discord converts to WebP and applies a 19 MiB per-image target (below 20 MB), reducing quality to 35% before automatically scaling dimensions down further if required.
3. Choose **Keep original**, **WebP**, **JPEG**, or **PNG** as the output format. Adjust quality for JPEG/WebP (PNG uses lossless OxiPNG). When converting transparent images to JPEG, choose the matte color.
4. Optionally choose a long-edge resize limit; the default preserves original dimensions, aspect ratio is retained, and images are never upscaled. Set **Max file size** to have JPEG/WebP quality search for the best tested result under your target, then scale dimensions down if necessary. Quality will not go below 35%; PNG stays lossless and uses resizing only to meet a target.
5. Compare originals with outputs side by side, then download one image or start separate downloads for all results. Source files are never overwritten. “Download all” saves individual files (not an archive), and your browser may ask permission for multiple downloads.

JPEG and WebP use lossy encoding, so lowering quality can change fine detail. Raster re-encoding removes metadata such as EXIF; images with EXIF rotation may be normalized to the displayed orientation. PNG transparency is retained except when converting to JPEG, where it is composited over the selected matte. With **Keep original**, if re-encoding is not smaller the original bytes are used. An explicitly chosen conversion is honored even if its output is larger.

“Dead pixels” are not removable overhead: deleting pixels would damage the image. The optional resize setting scales down to a chosen long-edge limit while preserving aspect ratio; it never upscales. Large images may be limited by available browser memory.

## Checks

```sh
npm test
npm run build
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for development guidance. The source is licensed under GNU GPL version 3; see [LICENSE](LICENSE).
