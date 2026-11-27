# Store listings — Comment Finder for YouTube (v0.1.3)

## Chrome Web Store

**Name** (from manifest, 60/75 chars)
Comment Finder for YouTube – Search Video & Channel Comments

**Summary** (from manifest description, 95/132 chars)
Search YouTube comments by keyword on any video, Short or entire channel. Fast, free, no login.

**Category:** Tools (keep). **Language:** English.

**Description**

YouTube still has no way to search comments. Comment Finder adds it — and it's the only extension that can search every comment on an entire channel, not just the video you're watching.

Open any YouTube video, Short or channel page, type a word, and get every matching comment and reply in about a second.

WHAT YOU CAN DO
• Search all comments on a whole YouTube channel at once
• Search comments and replies on any video or Short
• Find that comment you read last week, a question about a product, a timestamp, or every mention of a name
• Click a result to jump straight to the comment; click timestamps to jump to that moment in the video
• Use it from the toolbar popup or keep it open in the side panel (Alt+Shift+C / Option+Shift+C)
• 100 results per page with infinite scroll

WHY IT'S FAST AND RELIABLE
Other comment search extensions scroll through and load every comment into the page first, which can take minutes on popular videos and breaks whenever YouTube changes its layout. Comment Finder asks YouTube's official Data API directly, so results come back instantly even on videos with hundreds of thousands of comments.

PRIVATE BY DESIGN
• No login, no YouTube account access
• No page scraping or injected scripts
• Minimal permissions; searches are kept only in your browser session
• Free and open source (MIT): https://github.com/qunash/comment-finder-for-youtube

WHO USES IT
Viewers looking for a comment they remember • creators finding feedback across their own channel • researchers and journalists checking where a name or phrase appears • shoppers searching reviews for a specific question

Found a bug or have an idea? Email contact@incredible.tools — and if Comment Finder saved you some scrolling, a review helps other people find it.

**Screenshots (1280×800, in this order, each with a short caption baked into the image)**
1. Channel page + side panel full of results — "Search every comment on a channel"
2. Popular video + popup results — "Find any comment in seconds"
3. Shorts + side panel — "Works on Shorts too"
4. Clicking a timestamp in a result — "Jump to the moment or the comment"
5. Light + dark theme side by side — "Popup or side panel, light or dark"

**Promo tiles:** small 440×280 (icon + "Search YouTube comments" + "videos · Shorts · channels"), marquee 1400×560.

**Links:** Homepage https://incredible.tools/youtube-comment-finder/ · Support https://incredible.tools/youtube-comment-finder/support/

---

## Microsoft Edge Add-ons

Upload `release/comment-finder-edge-0.1.3.zip` at https://partner.microsoft.com/dashboard/microsoftedge/ (free developer account).
**Name:** Comment Finder for YouTube · **Category:** Productivity
**Short description:** same as Chrome summary · **Description:** same as Chrome.
**Search terms (check the dashboard for the current limits):** youtube comments · comment search · search comments · youtube channel · youtube tools · find comments · youtube shorts
After it's live: add `chrome-extension://<edge id>` to the proxy's ALLOWED_EXTENSION_ORIGIN **before** publishing, or searches will fail with 403. (Edge shows the ID in the dashboard once the draft is created.)

## Firefox Add-ons (AMO)

Upload `release/comment-finder-firefox-0.1.3.zip` at https://addons.mozilla.org/developers/ and, when asked, `release/comment-finder-source-0.1.3.zip` as source code.
**Slug:** comment-finder-for-youtube (the review prompt links to this slug — if AMO assigns another, update FIREFOX_ADDON_SLUG in extension/src/shared.js)
**Name:** Comment Finder for YouTube
**Summary (250 max):** Search YouTube comments by keyword on any video, Short or entire channel. Uses the official YouTube API — fast on huge videos, no scraping, no login. Free and open source.
**Categories:** Search Tools, Social & Communication · **Tags:** youtube, search, comments
**Description:** same as Chrome, with "side panel" → "sidebar" and the shortcut Alt+Shift+C.
**Before publishing:** add `chrome-extension://comment-finder@incredible.tools` to ALLOWED_EXTENSION_ORIGIN.
**Notes for reviewer:** "Minified with Bun. Build: bun install; EXTENSION_TARGET=firefox EXTENSION_API_BASE_URL=https://comment-finder.incredible.tools bun run build:extension. The extension calls our Cloudflare Worker, which proxies YouTube Data API v3 commentThreads/videos/channels requests."
