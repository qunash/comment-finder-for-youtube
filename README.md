<h1 align="center">
  <sub><img src="extension/assets/icon-active-128.png" alt="Comment Finder" width="32" height="32"></sub>
  &nbsp;Comment Finder for YouTube
</h1>



<h3 align="center" style="margin: 0; margin-top: 0;">
Search comments on YouTube videos, Shorts and across channels.
</h3>

<br>
<p align="center">
  <a href="https://chromewebstore.google.com/detail/comment-finder-for-youtub/ecidemeccmgcmgaadfdaoajoalnbpgkl">
    <img src="promo_assets/get-it-on-chrome.png" height="67" alt="Get it on Chrome" valign="middle">
  </a>
</p>

<br>

<div align="center" style="display:flex;flex-wrap:wrap;align-items:center;gap:16px;">
  <img src="promo_assets/popup.png" alt="Popup showing comment search results with light and dark themes" height="320" />&nbsp;&nbsp;&nbsp;
  <img src="promo_assets/searching-on-shorts.png" alt="Side panel searching comments on a YouTube Short" height="320" />
</div>

<br>

## Features

- Search in comments and replies on currently open YouTube video, Shorts or channel page
- Can be used from the toolbar popup or the side panel
- 100 results per search + infinite scroll pagination
- Clickable comment links and timestamps
- Toolbar icon changes color dynamically and shows whether the current page is searchable (red) or not (gray)
- UI automatically updates on tab changes and YouTube navigation, and restores previous search state on popup/side panel reopen
- Uses the official YouTube Data API v3 to search comments, no page scraping or injection
- Minimal permissions

## Installing from source

Requires [Bun](https://bun.com/) 1.1+, a [Cloudflare](https://dash.cloudflare.com/sign-up) account with [Workers](https://developers.cloudflare.com/workers/), and a [Google API key](https://console.cloud.google.com/apis/credentials) restricted to [YouTube Data API v3](https://console.cloud.google.com/apis/library/youtube.googleapis.com).

```bash
bun install

# 1. Build the extension against your Worker origin.
#    http://127.0.0.1:8787 is the default address of `wrangler dev` (step 3).
EXTENSION_API_BASE_URL=http://127.0.0.1:8787 bun run build:extension

# 2. Load extension/dist as unpacked in chrome://extensions, copy its ID
cp proxy/.dev.vars.example proxy/.dev.vars
#   set YOUTUBE_API_KEY and ALLOWED_EXTENSION_ORIGIN=chrome-extension://<that ID>

# 3. Run the proxy
bun run dev:proxy
```

### Edge and Firefox builds

```bash
# Chrome (default) → extension/dist, Edge → extension/dist-edge, Firefox → extension/dist-firefox
EXTENSION_TARGET=edge    EXTENSION_API_BASE_URL=https://comment-finder.incredible.tools bun run build:extension
EXTENSION_TARGET=firefox EXTENSION_API_BASE_URL=https://comment-finder.incredible.tools bun run build:extension
```

- Edge uses the Chromium build with a shorter name; add its `chrome-extension://<edge id>` to `ALLOWED_EXTENSION_ORIGIN`.
- Firefox swaps the side panel for `sidebar_action`, uses background scripts, and sets the gecko id `comment-finder@incredible.tools`. The extension sends that id as `X-Extension-Id`, so add `chrome-extension://comment-finder@incredible.tools` to `ALLOWED_EXTENSION_ORIGIN`.
- AMO asks for source code because the bundle is minified: upload the source zip and point reviewers to this section (Bun 1.1+, `bun install`, then the Firefox command above).

<h1></h1>
<a href="https://x.com/hahahahohohe"><img src="https://shieldcn.dev/badge/Follow%20me-000?logo=x&logoColor=white" alt="Follow me on X" height="32" valign="middle"></a><a href="https://buymeacoffee.com/anzorq"><img src="https://shieldcn.dev/badge/Buy%20me%20a%20coffee-FFDD00?logo=buymeacoffee&logoColor=black" alt="Buy me a coffee" height="30" valign="middle"></a>
