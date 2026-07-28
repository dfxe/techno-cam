# TECHNO·1 — FM pocket cam

Part of **Demo Day, Friday**.

<img width="790" height="950" alt="image" src="https://github.com/user-attachments/assets/e627cc5a-4905-4aa7-959f-5716cc29c9fb" />


A browser-based FM synth + step sequencer dressed up as an instant-camera.
Tap the shutter to start, click-and-drag across the steps to paint a pattern,
and drag the screws around the lens to tweak the FM voice. BPM is set with
the dial on the grip.

Built with plain HTML/CSS/JS, [Tone.js](https://tonejs.github.io/) for the
audio engine, and [three.js](https://threejs.org/) for the background
visuals. Bundled by [Bun](https://bun.sh/).

Live: <https://dfxe.github.io/techno-cam/>

## Run it locally

Requires [Bun](https://bun.sh/).

```sh
bun install
bun run dev
```

Bun serves `index.html` with hot reload. Open the URL it prints (usually
<http://localhost:3000>).

## Build

```sh
bun run build
```

Outputs a minified static bundle to `dist/`, ready to host anywhere.

## Deploy

Pushing to `main` triggers `.github/workflows/deploy.yml`, which builds with
Bun and publishes `dist/` to GitHub Pages.
