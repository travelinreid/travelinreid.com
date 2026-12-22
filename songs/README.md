# Songs section (local draft)

Built from the Notion database "Song lyrics & page content - travelinreid.com".

## Refreshing from Notion
1. In Notion: ••• → Export → Markdown & CSV, Include content: Everything, include subpages.
2. Put the .zip in `notion-export/` (git-ignored).
3. From the repo root: `python3 scripts/import_notion_songs.py`
4. Read `notion-export/import-report.md` for anything that didn't line up.

Only the text below the horizontal rule on each Notion page becomes the published commentary.

## What's here
- `content/songs/<slug>.md`: page copy, lyrics and commentary. Clips look like `[words](#original "@verse-1.l5 verse-1.l6")`.
- `timing/<slug>.original.vtt`, `timing/<slug>.cover.vtt`: the VTTs from Notion's Timing toggles. Lyric lines and cues are matched by cue ID (`verse-2.l3`, `chorus.2.l1`).
- `audio/`: copies of the recordings, git-ignored. Production audio goes to R2 later.
- `js/songs-data.js`: generated list of songs.

## Previewing
From the repo root: `python3 scripts/serve_local.py`, then open http://localhost:8000/songs/
(Plain `python3 -m http.server` can't seek inside audio files in Chrome.)
