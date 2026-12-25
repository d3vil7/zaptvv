# ⚡ ZAPTV

> **Stop scrolling. Start zapping.**  
> 24/7 globally synchronized internet television & custom channel studio, inspired by [ytch.tv](https://ytch.tv/) and built to run **100% on Cloudflare Free Tier** (Workers + Static Assets + D1).

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Sunshow/zaptv)

---

## Highlights

- **Global Wall-Clock Synchronized Broadcast (`/`)**
  - **40 Curated Channels** (`CH 01 Science & Technology` through `CH 40 Mathematics`) pre-seeded with **188 long-form YouTube videos**.
  - **Deterministic Cycle Scheduler** (`FNV-1a` + `Mulberry32`): every viewer around the world tuning into a channel at the exact same second watches the exact same video at the exact same timestamp, 24/7/365, with **zero database writes** during playback.
  - **Zero-Cost Edge Caching**: Static UI assets are served directly by Cloudflare Workers Static Assets (0 Worker invocation cost), while `/lists/list.json` is edge-bucketed via Cache API (`30s` default).
- **Retro TV OSD & Dual-Page Glassmorphic Remote**
  - `#00ff22` P1-phosphor green `IBM Plex Mono` OSD (`CH 01 [CHANNEL NAME]`, blinking live indicator + video title, 20-step green volume bar).
  - Horizontal swipeable 2-page remote control:
    - **Page 1**: Power, Channel Guide, Minimize/Auto-Hide, Volume `+/-`, Mute, Settings, Channel `▲/▼`, **`CC` Subtitles Toggle + Live Language Menu**, Copy YouTube URL, Fullscreen.
    - **Page 2**: `0–9` direct channel keypad, Recall previous channel, Enter.
  - Canvas CRT static snow transition on channel surf + 7-bar SMPTE color bars automatic skip/recovery when an embed is restricted.
- **Multi-Language Subtitles & Auto-Translate (`CC` / `C` & `L` Keys)**
  - Instant subtitle toggle (`CC` button or `C` key) + floating live language & font-size popover (`L` key) that doesn't block the TV picture.
  - 12 preset languages (`原声默认 Original`, `简体中文`, `繁體中文`, `English`, `日本語`, `한국어`, `Español`, `Français`, `Deutsch`, `Русский`, `Português`, `العربية`) + dynamic detection of any extra native caption tracks on the video.
  - Automatic fallback to YouTube's built-in `captions` `translationLanguage` auto-translate when a video lacks a native track in your chosen language, plus 4 font-size levels (`S` / `M` / `L` / `XL`).
- **ZAPTV Studio (`/studio` & `/@<handle>`)**
  - Create your own `@handle` TV network with up to 40 custom channels stored in **Cloudflare D1 SQLite**.
  - Self-initializing schema: tables, all 40 official channels, and a ready-to-watch `/@demo` showcase network (`demo` / `demo1234`) auto-initialize on first request.
  - Populate channels with built-in curated creators, any YouTube `UC...` Channel ID (public Atom RSS, no API key required), single YouTube video URLs (oEmbed + browser IFrame duration detection), or live YouTube Data API v3 search + 6-hour Cron rotation (`0 */6 * * *`).

---

## Keyboard Shortcuts

| Key | Action |
| --- | --- |
| `↑` / `↓` | Channel Up / Down |
| `←` / `→` or `-` / `+` | Volume Down / Up |
| `0–9` + `Enter` | Direct Channel Tune |
| `Backspace` / `R` | Recall Previous Channel |
| `M` | Mute / Unmute |
| `C` | Toggle Subtitles (CC) On / Off |
| `L` | Open / Close Subtitle Language & Size Menu |
| `Space` | Open / Close Channel Guide |
| `I` | Open / Close Settings |
| `F` | Toggle Fullscreen |
| `Shift` | Minimize / Restore Remote Control |

---

## Quick Start (Local Development)

```bash
npm install
npm run db:migrate:local
npm run dev
```

- **Main 40-Channel TV**: `http://localhost:8787/`
- **Demo Custom Network**: `http://localhost:8787/@demo`
- **ZAPTV Studio**: `http://localhost:8787/studio` (demo login: `demo` / `demo1234`)

---

## Deploy to Cloudflare Free Tier

### Option A: One-Click / Cloudflare Git Integration (No CLI Needed)

1. Click the **Deploy to Cloudflare** button at the top of this README (or go to **Cloudflare Dashboard → Workers & Pages → Create → Import a repository** and select `Sunshow/zaptv`).
2. Bind a new D1 database named `zaptv-db` as `DB` when prompted.
3. Deploy! ZAPTV automatically initializes and seeds the D1 schema on its very first request.

### Option B: Wrangler CLI

```bash
# 1. Authenticate & create the free D1 database
npx wrangler login
npx wrangler d1 create zaptv-db
```

Paste the returned `database_id` into [`wrangler.jsonc`](./wrangler.jsonc) under `d1_databases[0].database_id`, then run:

```bash
# 2. Apply schema migration & deploy
npm run db:migrate:remote
npm run deploy
```

### Optional Configuration

- **Live YouTube Search & 6-Hour Cron Auto-Refresh** (uses ~12 subrequests per run, well within Cloudflare Free Tier's 50-subrequest limit and <1% of YouTube Data API's free 10,000 units/day quota):
  ```bash
  npx wrangler secret put YOUTUBE_API_KEY
  ```
- **Invite-Only Studio Registration**: Set `"INVITE_REQUIRED": "true"` in [`wrangler.jsonc`](./wrangler.jsonc).

---

## License

[MIT](./LICENSE)
