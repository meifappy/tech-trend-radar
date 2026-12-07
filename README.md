# Tech Trend Radar

A daily start page for technology leaders: 23 stable technology megatrends on one radar, with factual news
from top-tier sources added every morning, and a spoken Morning Briefing. Static site, plain HTML5, no framework, no runtime dependencies.

## Layout

```
src/index.html            page shell (markup and icons)
src/styles/*.css          styles, in cascade order: tokens, base, layout, radar, panel, dock and briefing, responsive, preferences
src/app/*.js              app code, in load order (helpers → data → radar → panel → start); one closure, no globals
                          (13b-morning.js: the Morning Briefing page and its player)
scripts/build.mjs         joins src/ into public/index.html (static site) and dist/artifact.html (Claude artifact)
scripts/merge_inbox.py    merges the scan deltas in data/inbox/ into data/export/ (validated JSON only)
scripts/sync_export.py    copies a fresh full database export into data/export/ (fallback when a scan cannot push)
scripts/make_audio.py     records the newest Morning Briefing as public/briefing/<date>.mp3 (neural voice, chapter marks)
scripts/build_data.py     turns data/export/ into public/radar-data.json and public/archive/<YYYY-MM>.json
data/inbox/               one small delta file per scan run, pushed by the scheduled scan
data/audio/               length and chapter marks of each recording
data/export/              the full database as JSON (merged deltas, or a full export)
tests/smoke.mjs           opens the built site at desktop and phone size and fails on errors
tests/briefing.mjs        Morning Briefing: chapters, play, jump, pause, speed, no overflow
tests/features.mjs        Edge-style 125/150 % scaling, wheel and touchpad, drag, Top, Hot, My focus, momentum
docs/UX-REQUIREMENTS.md   user-flow audit, functional and non-functional requirements
docs/SOURCING.md          how each scan discovers, verifies, scores and selects stories
docs/RANKING.md           heat, Hot, Top, momentum and My focus
docs/BRIEFING.md          how the Morning Briefing is written, stored, recorded and played
public/                   what Cloudflare serves: index.html, radar-data.json, archive/, _headers
wrangler.jsonc            Cloudflare config (serves ./public)
```

The page stays a single self-contained file because it must run inside a SharePoint or Teams iframe and as a
Claude artifact. The source is split into small files only for editing; the build puts them back together.

## Working on it

```
node scripts/build.mjs           # after any change in src/
node scripts/build.mjs --check   # CI: fails if public/index.html is out of date
python3 -m http.server -d public 8000   # preview at http://localhost:8000
node tests/smoke.mjs             # needs: npm i --no-save playwright && npx playwright install chromium
node tests/features.mjs
node tests/briefing.mjs
```

Conventions: CSS values come from the tokens in `src/styles/01-tokens.css` (colours, the seven type sizes,
motion curves). Grey means information, white semibold with › or ↗ means clickable, a small orange dot means unread (it stays until you open the story),
a white "Hot read" or "Hot listen" label marks the few must-read items (docs/RANKING.md). Each JS file starts with a one-line summary of
what it owns.

## How updates flow

1. One scheduled Claude task runs every morning (05:05 Europe/Berlin). It adds only new stories to the database
   (a delta), scores each one, flags rare must-reads as `hot`, marks repeats as `dup`, and writes the day's
   **Morning Briefing** (`briefings/<date>`, see `docs/BRIEFING.md`). The live Claude artifact shows both at once.
2. It attaches this repository to its session (`add_repo`), clones it and pushes one small file,
   `data/inbox/<scan-id>.json`, with exactly what it wrote. It runs no code from this repository.
3. The `publish-data` GitHub Action merges the inbox into `data/export/` (`scripts/merge_inbox.py`), records the
   briefing as an MP3 (`scripts/make_audio.py`: a hosted Gemini or Azure voice when its key is set as a repository
   secret, otherwise the Edge voices via the open-source edge-tts library, then the open-source Piper voice; see `docs/BRIEFING.md`; chapter marks in `data/audio/`), runs `scripts/build_data.py` and commits `data/export/`, `data/audio/`,
   `public/radar-data.json`, `public/archive/` and `public/briefing/`. Nothing is ever deleted except recordings
   older than 14 editions (their text stays).
4. Cloudflare redeploys on every push to `main` within a minute or two. No build command is needed.

Self-healing: `meta/status.json` keeps `syncedThrough`, the time up to which database stories are known to be in
this repository. Every run first pushes up to 40 stories the repository still lacks (oldest first), so a failed
push is repaired the next morning. If the recording fails, the site data is still published and the page reads
the briefing with the device's own voice. If no scan arrives for 40 hours, the page says so under its title.

Podcast feed (optional): set the repository variable `SITE_URL` (Settings, Secrets and variables, Actions,
Variables) to the site's address, for example `https://radar.example.com`. The Action then writes
`public/briefing/feed.xml`, and the briefing page links it.

## First visit

A small card offers an optional 15-second tour (`src/app/16b-tour.js`): six spotlights with an arrow and one line
each, moving on by itself; tap for the next step, Skip or Esc to end. It is offered once and can be replayed from How it
works.

## Motion

Camera flights, the radar beam and pop-ins follow the system's reduced-motion setting (on Windows, "Animation
effects"). With reduced motion the beam and pop-ins stay still but the camera still glides between views (shorter), so
nothing jumps; the play button at the top turns full motion on for that browser. Scrolling zooms around the pointer as on web maps (a mouse notch glides one step,
touchpad scrolling and pinching zoom in proportion), a sideways swipe or a drag pans.

Trend ratings hold for a quarter (`validUntil` on each trend); news changes every morning. How stories and trends
are ranked is in `docs/RANKING.md`.

## Cloudflare

Workers & Pages → the project connected to this repository. Build command: empty. Deploy command:
`npx wrangler deploy` (reads `wrangler.jsonc`). For a Pages project: framework None, build command empty,
output directory `public`.

## Embedding in SharePoint

Allow the site's domain under Site settings → HTML Field Security, then add an Embed web part:
`<iframe src="https://YOUR-SITE/" width="100%" height="820" style="border:0"></iframe>`.
`public/_headers` already allows framing from SharePoint and Teams.
