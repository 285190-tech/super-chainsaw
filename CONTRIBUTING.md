# Contributing

## Development setup

Use Node.js 20.19+ or 22.12+ with npm. Install dependencies and start the Vite development server:

```sh
npm install
npm run dev
```

The app is a static site. Image decoding and encoding run in the browser; do not add an upload endpoint or send selected image data to a server.

## Checks

Run the tests and production build before submitting changes:

```sh
npm test
npm run build
```

Add tests for supported formats, animation detection, output naming, and encoding behavior. Keep the client bundle lean and avoid third-party network requests that compromise the local-only privacy model.
