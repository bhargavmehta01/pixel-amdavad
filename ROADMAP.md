# Roadmap & Community Feature Ideas — Aapdu Amdavad

A living backlog of ideas collected from user chats and community feedback for [Aapdu Amdavad · આપણું અમદાવાદ](https://amdavad.mehtaghar.com/).

## Guiding Principles

- **\$0.00 infrastructure & compute:** Local Apple Silicon rendering, free-tier Cloudflare Workers/D1/edge cache, and open GitHub tile shards.
- **Open data only:** Built on [OpenStreetMap](https://www.openstreetmap.org/copyright), [Overture Maps](https://overturemaps.org/), and [Google Open Buildings Temporal v1](https://developers.google.com/earth-engine/datasets/catalog/GOOGLE_Research_open-buildings-temporal_v1) (Sentinel-2 derived, CC BY 4.0) — zero scraped Google Maps imagery or proprietary street views.
- **Privacy-first by default:** Personal timelines, photo EXIF metadata, and financial imports stay strictly in the browser whenever possible instead of uploading private user data to a server.
- **Playful Amdavadi craft:** Bilingual EN/GU, isometric pixel-art clarity, and shareable local culture.

---

## Feature Ideas

| # | Feature | Priority | Infra Cost | Privacy Risk | Builds On |
|---|---------|----------|------------|--------------|-----------|
| 1 | Printable Personalized Keepsake Maps & Date Posters (+ Ghibli/Storybook Style) | **High (Top Pick)** | \$0.00 | None (client-side) | `fun.js` `exportPostcard()`, `?picks=`, `memories.js` |
| 2 | Local-First "My City Footprint" (Phone Photo EXIF Map) | **High** | \$0.00 | None (zero upload) | `viewer.js` overlays, feeds into #1 |
| 3 | Photo-Rich Public Memories & Instagram Integration | Medium | \$0.00 (R2 free tier) | Moderate (moderation) | `memories.js`, Worker `/api/memories`, Workers AI |
| 4 | 3D Underbridge / Flyover / Service-Road Clarity & NavIC | Medium–Long | \$0.00 | Low (device GNSS) | OSM `layer`/`bridge`/`tunnel` tags, Android wrapper |
| 5 | Ephemeral Isometric Live Location ("Snap Map" Meetups) | Medium–Low | \$0.00 (DO free tier) | Moderate (time-boxed) | Cloudflare Durable Objects WebSockets |
| 6 | Personal "City Life Log" (Social + Local Transaction Import) | Exploratory | \$0.00 (local-only) | High if cloud-synced | Local CSV/JSON parsers + #2 timeline UI |

---

### 1. Printable Personalized Keepsake Maps & Date/Memory Posters (+ Optional Ghibli/Storybook Style)
- **Priority:** High — **Top Pick**
- **Concept:** Turn a user's saved spots or personal memories into a framed, print-ready poster (e.g., *"Our Ahmedabad Dates"*, *"College Hangouts"*, *"Manek Chowk to IIMA"*). Users choose pins, title, subtitle/date range, optional connecting route line, personal captions, and visual theme (vintage cream postcard, museum print, or a soft Ghibli-inspired / storybook color grade or locally generated illustration vignette), then export a crisp 300 DPI PNG/PDF (`A4`, `A3`, or `18×24"`).
- **Why it's compelling:** Uniquely emotional, giftable, and shareable outside the browser — nobody buys a print of a plain Google Maps screenshot, whereas a hand-illustrated isometric map of your favorite Ahmedabad spots feels like wall art.
- **Technical & cost/privacy feasibility:** 100% client-side canvas composition and export (**\$0.00** server cost, zero data leaves the browser). Optional Ghibli-style color grading can run purely via Canvas LUTs/filters instantaneously, with local MLX/diffusion styling as a future opt-in experiment.
- **How it builds on our current stack:** Extends `exportPostcard()` in [web/public/fun.js](web/public/fun.js), Saved/Shared collections (`?picks=`) in [web/public/viewer.js](web/public/viewer.js), and memory pins in [web/public/memories.js](web/public/memories.js).

### 2. Local-First "My City Footprint" (Phone Photo EXIF Map — Zero Server Upload)
- **Priority:** High — **Pairs naturally with #1**
- **Concept:** Let users drag-and-drop phone photos (or a Google Takeout / Apple Photos location export) directly onto the map to visualize *"where I've been and when across Ahmedabad."* Parses GPS coordinates and timestamps locally, plots pins on an interactive timeline scrubber, shows local-only photo thumbnails in a drawer, and lets users send selected moments straight into the Printable Poster builder (#1).
- **Why it's compelling:** Delivers the personalized "life in the city" magic without asking users to trust a hobby site with their private photo library.
- **Technical & cost/privacy feasibility:** Pure client-side JS EXIF parser (e.g., `exifr`) + in-memory/IndexedDB object URLs. Zero uploads, **\$0.00** storage, zero GDPR/privacy exposure.
- **How it builds on our current stack:** Uses existing `ll2px()` projection and OpenSeadragon overlay hooks in [web/public/viewer.js](web/public/viewer.js).

### 3. Photo-Rich Public Memories & Instagram Integration
- **Priority:** Medium
- **Concept:** Enrich public map memories so users can see real photos pinned to streets, cafés, pols, and monuments alongside the isometric illustration.
- **Why it's compelling:** Community photos make the map feel alive and grounded in present-day Ahmedabad.
- **Technical & cost/privacy feasibility:**
  - *Instagram constraint:* Meta deprecated the Instagram Basic Display API in December 2024, and the Instagram Graph API requires Business/Creator accounts plus Meta App Review — making automatic OAuth photo sync high friction for casual users.
  - *Practical alternatives:*
    1. **Public Instagram post URL cards** attached to memories (lightweight link/embed preview, zero OAuth required).
    2. **Direct photo uploads** compressed client-side to WebP and stored on Cloudflare R2 (10 GB free tier, \$0 egress) with existing Workers AI moderation in [worker/src/index.js](worker/src/index.js) extended for image safety checks.
- **How it builds on our current stack:** Extends the D1 `memories` table (`worker/schema.sql`), [web/public/memories.js](web/public/memories.js), and Workers AI moderation.

### 4. 3D Underbridge / Flyover / Service-Road Clarity & NavIC Navigation
- **Priority:** Medium–Long Term / Experimental
- **Concept:** While replacing Google Maps end-to-end (live congestion traffic, constantly changing turn restrictions, lane guidance, and voice turn-by-turn routing) is massive operational scope, a focused **3D Junction & Flyover/Underbridge Visualizer** for Ahmedabad's most confusing interchanges (SG Highway flyovers, Riverfront underpasses, Nehrunagar, Shivranjani, Helmet Circle) is uniquely valuable — visually separating elevated decks, ground service roads, and underpasses.
- **Why it's compelling:** Directly solves the real-world frustration of *"am I supposed to take the underbridge, stay on the service road, or go up the flyover?"*
- **Technical & cost/privacy feasibility:**
  - Geometry can pull directly from OSM `layer`, `bridge`, `tunnel`, and `highway=service` tags combined with our isometric elevation model.
  - **NavIC note:** On modern Indian Android phones with supported Snapdragon/MediaTek chipsets, the browser's standard Geolocation API (`navigator.geolocation`) automatically uses whatever fused GNSS constellation the OS provides — including ISRO's **NavIC/IRNSS** — without any extra API. Reading raw NavIC lock status or forcing constellation telemetry (`GnssStatus.CONSTELLATION_IRNSS`) requires a thin native Android companion / TWA wrapper.
- **How it builds on our current stack:** Reuses our OSM extraction pipeline (`pipeline/extract_osm.py`), projection (`pipeline/proj.py`), and Canvas/overlay stack.

### 5. Ephemeral Isometric Live Location Sharing ("Snap Map" Meetups)
- **Priority:** Medium–Low
- **Concept:** Opt-in, short-lived meetup links (e.g., 1–2 hour expiry for *"Meet at Manek Chowk"* or *"Riverfront evening walk"*) where friends temporarily see each other's avatars moving across the isometric map before the room auto-deletes.
- **Why it's compelling:** Brings the fun social feel of Snap Map into an isometric illustrated Ahmedabad without becoming a permanent surveillance/tracking platform.
- **Technical & cost/privacy feasibility:** Lightweight Cloudflare Durable Objects WebSockets with automatic room TTL expiration; stays well within free/low-cost limits for small groups.
- **How it builds on our current stack:** Runs directly inside the existing Cloudflare Worker (`worker/`).

### 6. Personal "City Life Log" (Photos + Social + Optional Local Transaction Import)
- **Priority:** Exploratory / Privacy-Sensitive
- **Concept:** A unified personal view of *"what I did, where, and when in Ahmedabad"* combining memories, photos, social check-ins, and optionally spending/visit history.
- **Why it's compelling:** Turns the map into a nostalgic personal diary/wrapped experience for the city.
- **Technical & cost/privacy feasibility:** Live bank/credit-card APIs (Plaid, India Account Aggregator) introduce heavy security, regulatory, KYC, and user-trust burdens that don't fit a zero-budget open community map. A safe MVP is **100% local-only browser import** of user-exported merchant CSVs, Google Timeline JSON, or photo EXIF (#2) — parsed strictly in memory and never uploaded.
- **How it builds on our current stack:** Extends the local timeline UI from #2.

---

## How to Contribute

New contributors can jump in right away at any skill level:

1. **Improve Ahmedabad on OpenStreetMap** — Add or correct missing building footprints, pols, shop names, Gujarati names, service roads, `bridge=yes`, `tunnel=yes`, and `layer=*` tags around flyovers and underbridges. Every update flows into our atlas rebuilds.
2. **Curate Heritage, Food & Local Stories** — Submit PRs adding local spots, food trails, historical notes, or Gujarati translations to [pipeline/amdavad_catalog.py](pipeline/amdavad_catalog.py) and [web/public/trails_data.json](web/public/trails_data.json).
3. **Frontend & Feature PRs** — Great starter projects: the Printable Keepsake Poster builder (#1), the client-side EXIF Photo Footprint map (#2), or mobile UI polish in [web/public/](web/public/).
4. **QA & Bug Reports** — Check landmark pins, bus routes, railway stations, and rendered tiles on [amdavad.mehtaghar.com](https://amdavad.mehtaghar.com/), or drop a report directly via the map's **Report** button.
