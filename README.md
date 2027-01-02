# Snagly

A minimal website for saving publicly accessible videos from YouTube, X (Twitter), Reddit, and Pinterest. Paste a link, select **View**, then choose a video format or MP3 audio. Use it for videos you have permission to save.

Live website: https://snagly.snowfm.workers.dev

The website serves static HTML, CSS and JavaScript. The companion downloader runs on your device and talks directly to the video platforms. Video files, temporary conversion files and the format cache stay on your device. Files are saved straight into your local Downloads folder without traveling through the website server.

## Run locally

Requires Node.js 22+, [yt-dlp](https://github.com/yt-dlp/yt-dlp) and [FFmpeg](https://ffmpeg.org/) on the device doing the downloading. On macOS:

```sh
brew install yt-dlp ffmpeg
npm ci
npm start
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000). The start command runs the website and the local downloader together. The start command builds the browser media bundle. In **How it works**, select **Check local helper** to test the connection and check for yt-dlp, FFmpeg and ffprobe.

## Hosting the website separately

Run `npm run build` after `npm ci`, then host the `public` directory as a static website, or run `npm run web` on the hosting server. The website has no video API, download storage or conversion dependencies. For the device doing the downloading, run:

```sh
WEB_ORIGIN=https://your-website.example npm run client
```

Replace the example URL with the actual website origin. The local downloader listens only on `127.0.0.1:3001` and accepts requests only from the configured website origin or the default local website. A browser may ask for permission to access the local network. The companion must be running on each device that uses the hosted website.

## Local editing

Choose **Compress** for a local video or **Create GIF** for videos, photos and animated GIFs. The editor runs in the browser. For full-length MP4 compression, Snagly can switch to FFmpeg on the same device for unsupported codecs or large outputs. A target is approximate. The browser estimates quality risk from bitrate and duration, and offers a comparison before saving compressed video. The helper saves directly to Downloads.

## Download behavior

- Up to four available video qualities and an MP3 audio option at 192 kbps, with estimated file sizes.
- Select **Reduce video file size** to calculate compressed size estimates from short local video samples. The selected quality shows a source size and estimated result when available. Estimates are cached for the current format lookup and final sizes may differ. Downloads apply local HEVC compression using libx265 at CRF 22, preserving dimensions and copying audio. The original is saved if compression produces a larger file or fails. The completion message reports actual savings. HEVC playback support is required. Compression is lossy, savings depend on the source, and long videos can take hours.
- Recent format lookups are reused locally for up to five minutes. Media data and conversions never go through the website host.
- Files are saved to the device's Downloads folder. Set `VIDEO_DOWNLOAD_DIR` for an alternative local folder. Existing files are kept and duplicate names get a numbered suffix.
- The local downloader accepts one video per link and allows three concurrent jobs. Local downloads support large files and long videos. Intermediate files are removed after each download.
- Private, sign-in-required, unavailable and DRM-protected videos are unsupported. Keep yt-dlp current (`brew upgrade yt-dlp`).
