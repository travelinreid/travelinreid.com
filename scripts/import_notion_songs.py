#!/usr/bin/env python3
"""Rebuild songs/ from a Notion export of "Song lyrics & page content - travelinreid.com".

In Notion: ••• → Export → Markdown & CSV, Include content: Everything, include subpages.
Drop the .zip in notion-export/ (git-ignored), then from the repo root run:

    python3 scripts/import_notion_songs.py

It writes, for every song page in the export:
  songs/content/songs/<slug>.md       page copy, lyrics, and the commentary below the rule
  songs/timing/<slug>.original.vtt    from the Timing toggles
  songs/timing/<slug>.cover.vtt
  songs/timing/<slug>.cover-2.vtt     bonus cover, when there is one
  songs/audio/<slug>.<version>.<ext>  copied from the music folders (git-ignored; .wav becomes .mp3 with ffmpeg)
  songs/images/<slug>/                photos placed below the rule
plus songs/js/songs-data.js, songs/content/songs-index.md and notion-export/import-report.md.

Only the text below the horizontal rule on each Notion page becomes commentary;
everything above it is working notes.
"""
import argparse
import glob
import io
import os
import re
import shutil
import sys
import zipfile
from datetime import datetime

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SONGS = os.path.join(ROOT, "songs")
HOME = os.path.expanduser("~")
DEFAULT_ORIGINALS = os.path.join(HOME, "claude-projects/music-production/travelinreid tunes")
DEFAULT_COVERS = os.path.join(HOME, "Library/CloudStorage/Dropbox/new covers")


# ── helpers ────────────────────────────────────────────────────────────────
def norm(s):
    s = s.lower().replace("’", "'").replace("‘", "'").replace("“", '"').replace("”", '"')
    return re.sub(r"\s+", " ", s).strip()


def bare(s):
    return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9 ]", "", norm(s))).strip()


def slugify(s):
    return re.sub(r"[^a-z0-9]+", "-", norm(s).replace("'", "")).strip("-")


def label_case(s):
    s = s.strip().lower()
    return s[:1].upper() + s[1:]


def is_label(line):
    t = line.strip()
    return bool(t) and len(t) <= 40 and re.fullmatch(r"[A-Z0-9 ()’',.&+/-]+", t) is not None and re.search(r"[A-Z]", t)


# ── reading the export ─────────────────────────────────────────────────────
def open_export(path):
    """(list of (name, text) for .md files, {name: bytes} for everything else), unwrapping nested zips."""
    mds, files = [], {}
    def walk(zf):
        for name in zf.namelist():
            if name.endswith("/"):
                continue
            if name.endswith(".zip"):
                walk(zipfile.ZipFile(io.BytesIO(zf.read(name))))
            elif name.endswith(".md"):
                mds.append((name, zf.read(name).decode("utf-8-sig")))
            else:
                files[name] = zf.read(name)
    walk(zipfile.ZipFile(path))
    return mds, files


def split_sections(text):
    """'## Heading' → list of lines, ignoring headings inside code fences."""
    sec, cur, fence = {"_": []}, "_", False
    for line in text.split("\n"):
        if line.startswith("```"):
            fence = not fence
        m = None if fence else re.match(r"^##\s+(.+)$", line)
        if m:
            cur = norm(m.group(1))
            sec[cur] = []
        else:
            sec[cur].append(line)
    return sec


def table(lines):
    rows = []
    for l in lines:
        l = l.strip()
        if not l.startswith("|") or re.match(r"^\|\s*-", l):
            continue
        cells = [c.strip() for c in l.strip("|").split("|")]
        rows.append(cells)
    return rows[1:] if rows else []


def code_blocks(lines):
    """[(preceding ### heading, code text)]"""
    out, head, buf, fence = [], "", None, False
    for l in lines:
        if l.startswith("```"):
            if fence:
                out.append((head, "\n".join(buf)))
                buf, fence = None, False
            else:
                buf, fence = [], True
            continue
        if fence:
            buf.append(l)
        elif l.startswith("### "):
            head = l[4:].strip()
    return out


def below_rule(text):
    """Lines after the last '---' that isn't inside a code fence."""
    lines, fence, last = text.split("\n"), False, None
    for i, l in enumerate(lines):
        if l.startswith("```"):
            fence = not fence
        elif not fence and l.strip() == "---":
            last = i
    return lines[last + 1:] if last is not None else []


# ── lyrics ─────────────────────────────────────────────────────────────────
def parse_lyrics(lines):
    stanzas, cur = [], None
    for l in lines:
        t = l.strip()
        if not t:
            continue
        if is_label(t):
            cur = {"label": label_case(t), "lines": []}
            stanzas.append(cur)
            continue
        if re.fullmatch(r"\*?\(?instrumental\)?\*?", t, re.I):
            continue
        t = t.replace("<br>", "").strip()
        if cur is None:
            cur = {"label": "", "lines": []}
            stanzas.append(cur)
        cur["lines"].append(t)
    # cue IDs exactly as the VTTs and songs-content.js build them
    total, seen = {}, {}
    for s in stanzas:
        if s["lines"]:
            k = slugify(s["label"])
            total[k] = total.get(k, 0) + 1
    for s in stanzas:
        if not s["lines"]:
            s["ids"] = []
            continue
        k = slugify(s["label"])
        seen[k] = seen.get(k, 0) + 1
        base = k + (f".{seen[k]}" if total[k] > 1 else "")
        s["ids"] = [f"{base}.l{j + 1}" for j in range(len(s["lines"]))]
    return stanzas


# ── clips ──────────────────────────────────────────────────────────────────
ORD = {"first": 0, "second": 1, "third": 2, "fourth": 3, "last": -1, "final": -1}
NUM = {"one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8}
ORDN = {"first": 1, "second": 2, "third": 3, "fourth": 4, "fifth": 5, "sixth": 6, "seventh": 7, "eighth": 8,
        "1st": 1, "2nd": 2, "3rd": 3, "4th": 4, "5th": 5, "6th": 6, "7th": 7, "8th": 8}


def part_range(part, n):
    """'lines 1–2', 'line 3', '2nd line', 'last two lines', 'first three lines' → (a, z) indexes, or None."""
    part = part.strip().lower()
    if not part:
        return 0, n - 1
    if (p := re.fullmatch(r"lines?\s+(\d+)\s*(?:[–-]|to|through)\s*(\d+)", part)):
        return int(p.group(1)) - 1, int(p.group(2)) - 1
    if (p := re.fullmatch(r"line\s+(\d+)", part)):
        return int(p.group(1)) - 1, int(p.group(1)) - 1
    if (p := re.fullmatch(r"(\w+)\s+line", part)) and p.group(1) in ORDN:
        k = ORDN[p.group(1)] - 1
        return k, k
    if (p := re.fullmatch(r"(last|final)\s+(?:(\w+)\s+)?lines?", part)):
        k = NUM.get(p.group(2) or "one", 1)
        return n - k, n - 1
    if (p := re.fullmatch(r"first\s+(?:(\w+)\s+)?lines?", part)):
        k = NUM.get(p.group(1) or "one", 1)
        return 0, k - 1
    return None


def fuzzy_rows(ref, flat):
    """Unlabelled or loosely quoted lyric text → (a, z) by word overlap."""
    parts = [p for p in re.split(r"\s+/\s+", ref.strip("“”\"' ")) if p.strip()]
    def best(q, start):
        qw = set(bare(q).split())
        if not qw:
            return -1, 0
        sc = [(len(qw & set(bare(flat[i][1]).split())) / len(qw), -i) for i in range(start, len(flat))]
        if not sc:
            return -1, 0
        score, negi = max(sc)
        return -negi, score
    a, sa = best(parts[0], 0) if parts else (-1, 0)
    if a < 0 or sa < 0.6:
        return None
    z, sz = best(parts[-1], a) if len(parts) > 1 else (a, sa)
    if z < 0 or sz < 0.6:
        return None
    return a, z


def resolve_clip(ref, stanzas, prev):
    """Notion clip reference → '@first-id last-id' (or a stanza label), or None."""
    ref = ref.strip()
    flat = [(sid, line) for s in stanzas for sid, line in zip(s["ids"], s["lines"])]
    if "[" in ref or not flat:
        return None
    if norm(ref) == "same line":
        return prev
    rng = lambda a, z: f"@{flat[a][0]} {flat[z][0]}" if 0 <= a <= z < len(flat) else None
    if ref[:1] in "“\"":
        inner = ref[1:-1] if ref[-1:] in "”\"" else ref[1:]
        parts = [bare(p.strip().rstrip("…").rstrip(".")) for p in re.split(r"\s+/\s+", inner)]
        parts = [p for p in parts if p]

        def find(q, start):
            for i in range(start, len(flat)):
                b = bare(flat[i][1])
                if q in b or (len(b) > 8 and b in q):
                    return i
            return -1
        a = find(parts[0], 0) if parts else -1
        z = (find(parts[-1], a) if len(parts) > 1 else a) if a >= 0 else -1
        if a >= 0 and z >= 0:
            return rng(a, z)
        f = fuzzy_rows(inner, flat)
        return rng(*f) if f else None
    # whole song: "first three lines", "final line", "last four lines"
    if (pr := part_range(ref, len(flat))) and re.match(r"(first|last|final)\b", ref, re.I):
        return rng(*pr)
    m = re.match(r"^(?:(first|second|third|fourth|last|final)\s+)?(.+?)(?:,\s*(.+))?$", ref, re.I)
    if m:
        ordw, name, part = (m.group(1) or "").lower(), m.group(2).strip(), (m.group(3) or "").strip()
        matches = [s for s in stanzas if norm(s["label"]) == norm(name)]
        idx = ORD.get(ordw, 0)
        if matches and -len(matches) <= idx < len(matches):
            s = matches[idx]
            if not s["ids"]:
                return s["label"]  # instrumental stanza; the page resolves it by label
            pr = part_range(part, len(s["ids"]))
            if pr and 0 <= pr[0] <= pr[1] < len(s["ids"]):
                return f"@{s['ids'][pr[0]]} {s['ids'][pr[1]]}"
            return None
    f = fuzzy_rows(ref, flat)  # bare lyric text with no quotes
    return rng(*f) if f else None


CLIP = re.compile(r"▶\s*(.+?)\s*⟨\s*([^·⟩]+?)\s*·\s*([^⟩>]*)[⟩>]")  # tolerate a typed ">" as the closer
BARE_CLIP = re.compile(r"▶\s*(“[^”]+”)")  # ▶ “quoted lyric” with no ⟨recording · lines⟩


def rec_key(label, recs):
    k = slugify(label)
    if k in recs:
        return k
    if "original" in k and "original" in recs:
        return "original"
    if "bonus" in recs and k not in ("original", "2026-cover"):
        return "bonus"  # e.g. "Rock Cover", "Bonus", "Flamenco"
    if k in ("cover", "the-cover", "2026") and "2026-cover" in recs:
        return "2026-cover"
    return None


def convert_clips(text, stanzas, recs, report, state):
    def sub(m):
        words, label, ref = m.group(1).strip(), m.group(2).strip(), m.group(3).strip()
        rec = rec_key(label, recs)
        if not rec:
            report.append(f"clip for a recording this song doesn't have ({label}): {words}")
            return m.group(0)
        r = resolve_clip(ref, stanzas, state.get("prev"))
        if not r:
            report.append(f"clip not matched to lyrics: ▶ {words} ⟨{label} · {ref}⟩")
            return m.group(0)
        state["prev"] = r
        w = words.replace("[", "(").replace("]", ")")
        return f'[{w}](#{rec} "{r}")'

    def bare_sub(m):
        if "original" not in recs:
            return m.group(0)
        r = resolve_clip(m.group(1).rstrip("”").rstrip(".") + "”", stanzas, None)
        if not r:
            return m.group(0)
        report.append(f"▶ {m.group(1)} has no ⟨recording · lines⟩; assumed the Original")
        return f'[{m.group(1)}](#original "{r}")'
    return BARE_CLIP.sub(bare_sub, CLIP.sub(sub, text))


# ── commentary ─────────────────────────────────────────────────────────────
def save_image(ref, ctx, report):
    """Copy an image from the export into songs/images/<slug>/ (upright, downsized when large); return its page path."""
    from urllib.parse import unquote
    rel = unquote(ref)
    name = os.path.normpath(os.path.join(os.path.dirname(ctx["md_name"]), rel)).replace(os.sep, "/")
    data = ctx["files"].get(name)
    if data is None:
        report.append(f"image not found in the export: {rel}")
        return None
    base, ext = os.path.splitext(os.path.basename(rel))
    fname = slugify(base) + ext.lower().replace(".jpeg", ".jpg")
    folder = os.path.join(SONGS, "images", ctx["slug"])
    os.makedirs(folder, exist_ok=True)
    dest = os.path.join(folder, fname)
    with open(dest, "wb") as f:
        f.write(data)
    orient = exif_orientation(data)
    if len(data) > 700_000 or orient not in (None, 1):
        shrink(dest, orient=orient)
    return f"images/{ctx['slug']}/{fname}"


def exif_orientation(data):
    """The EXIF orientation tag of a JPEG (1 = upright), or None."""
    import struct
    i = data.find(b"Exif\x00\x00")
    if i < 0:
        return None
    t = data[i + 6:]
    try:
        E = "<" if t[:2] == b"II" else ">"
        off = struct.unpack(E + "I", t[4:8])[0]
        n = struct.unpack(E + "H", t[off:off + 2])[0]
        for k in range(n):
            e = t[off + 2 + 12 * k: off + 14 + 12 * k]
            if struct.unpack(E + "H", e[:2])[0] == 0x112:
                return struct.unpack(E + "H", e[8:10])[0]
    except Exception:
        return None
    return 1


def shrink(path, px=1800, orient=None):
    """Turn a photo upright (baking in its EXIF orientation) and downsize it, with sips (macOS) or ffmpeg."""
    import subprocess
    rot = {3: (180, "hflip,vflip"), 6: (90, "transpose=1"), 8: (270, "transpose=2")}.get(orient)
    try:
        if shutil.which("sips"):
            # sips -Z keeps the EXIF tag, which browsers honour; rotating is only needed for ffmpeg
            subprocess.run(["sips", "-Z", str(px), "-s", "formatOptions", "82", path], check=True, capture_output=True)
        elif shutil.which("ffmpeg"):
            tmp = path + ".tmp" + os.path.splitext(path)[1]
            vf = f"scale='min({px},iw)':'min({px},ih)':force_original_aspect_ratio=decrease"
            if rot:
                vf = rot[1] + "," + vf
            # -noautorotate: ffmpeg may or may not apply EXIF itself; we do it explicitly once
            subprocess.run(["ffmpeg", "-nostdin", "-loglevel", "error", "-noautorotate", "-y", "-i", path,
                            "-vf", vf, "-q:v", "3", "-map_metadata", "-1", tmp], check=True, capture_output=True)
            os.replace(tmp, path)
    except Exception:
        pass  # keep the copy as it came


# Names linked on their first mention in a page's commentary: people (to their own sites)
# and the bands and artists on the influences page (content/influences.md).
PEOPLE = {
    "Mike Detmer": "https://thespectacularfantastic.bandcamp.com/",
    "Dan Greunke": "https://dangreunke.bandcamp.com/",
}


def load_influences():
    """[(slug, [names to match])] from songs/content/influences.md."""
    path = os.path.join(SONGS, "content", "influences.md")
    out, cur = [], None
    if not os.path.isfile(path):
        return out
    for l in open(path, encoding="utf-8"):
        h = re.match(r"^##\s+(.+)$", l)
        if h:
            cur = [slugify(h.group(1)), [h.group(1).strip()]]
            out.append(cur)
        elif cur and (m := re.match(r"^also matches:\s*(.+)$", l.strip(), re.I)):
            cur[1] += [x.strip() for x in m.group(1).split(";") if x.strip()]
    return out


INFLUENCES = None


def link_names(line, ctx):
    """Link the first mention of each person or influence on this page, outside existing links."""
    global INFLUENCES
    if INFLUENCES is None:
        INFLUENCES = load_influences()
    targets = [(n, url, n) for n, url in PEOPLE.items()]
    targets += [(name, f"influences.html#{slug}", slug) for slug, names in INFLUENCES for name in names]
    done = ctx.setdefault("linked", set())
    parts = re.split(r"(!?\[[^\]]*\]\([^)]*\))", line)       # keep existing links / images intact
    for k in range(0, len(parts), 2):
        seg = parts[k]
        for name, url, key in targets:
            if key in done:
                continue
            pat = re.compile(r"(?<![\w-])" + "".join("['’‘]" if ch in "'’‘" else re.escape(ch) for ch in name) + r"(?!\w)")
            m = pat.search(seg)
            if m:
                seg = seg[:m.start()] + f"[{m.group(0)}]({url})" + seg[m.end():]
                done.add(key)
                if key != name:
                    ctx.setdefault("influences", set()).add(key)
        parts[k] = seg
    return "".join(parts)


def convert_commentary(lines, stanzas, recs, report, ctx):
    out, state, i = [], {}, 0
    lines = [re.sub(r"</?(aside|p|br)\s*/?>", "", l) for l in lines]
    while i < len(lines):
        t = lines[i].strip()
        if t.startswith("### ") or t.startswith("## "):
            out += ["", "## " + t.lstrip("#").strip(), ""]
        elif (im := re.fullmatch(r"!\[(.*)\]\((.+)\)", t)):
            src = save_image(im.group(2), ctx, report)
            if src:
                cap = im.group(1).strip()
                if re.fullmatch(r"[\w .-]+\.(jpe?g|png|gif|webp)", cap, re.I):
                    cap = ""  # Notion uses the file name when there's no caption
                out += ["", f"![{cap.replace('[', '(').replace(']', ')')}]({src})", ""]
                ctx["images"] += 1
                # Notion's export repeats the caption as a paragraph under the image
                j = i + 1
                while j < len(lines) and not lines[j].strip():
                    j += 1
                if cap and j < len(lines) and norm(lines[j].strip()) == norm(cap):
                    i = j
        elif t.startswith(">"):
            quote = []
            while i < len(lines) and lines[i].strip().startswith(">"):
                q = lines[i].strip()[1:].strip()
                if q:
                    quote.append(q)
                i += 1
            # the next non-blank line in small caps is the citation
            j = i
            while j < len(lines) and not lines[j].strip():
                j += 1
            cite = ""
            if j < len(lines):
                c = lines[j].strip()
                if re.search(r"[A-Z]", c) and c == c.upper() and not c.startswith(("▶", "[", "#")):
                    cite, i = c, j + 1
            quote = [link_names(convert_clips(q, stanzas, recs, report, state), ctx) for q in quote]  # clips and links work inside quotes too
            out += [""] + ["> " + q for q in quote] + (["> — " + cite] if cite else []) + [""]
            continue
        else:
            raw = lines[i].rstrip()
            line = convert_clips(raw, stanzas, recs, report, state)
            for left in re.findall(r"▶\s*([^\n]{0,60})", CLIP.sub("", line)):
                report.append(f"▶ with no ⟨recording · lines⟩ after it, shown as plain text: ▶ {left.strip()}")
            out.append(link_names(line, ctx))
        i += 1
    text = "\n".join(out)
    return re.sub(r"\n{3,}", "\n\n", text).strip()


# ── one song ───────────────────────────────────────────────────────────────
VERSIONS = [  # (key, default label, file suffix)
    ("original", "Original", "original"),
    ("2026-cover", "2026 Cover", "cover"),
    ("bonus", "Bonus", "cover-2"),
]


def version_of(heading):
    h = heading.lower()
    if "original" in h:
        return "original"
    if "bonus" in h or "cover 2" in h or "cover-2" in h or "second cover" in h:
        return "bonus"
    if "cover" in h:
        return "2026-cover"
    return None


def place_audio(r, slug, args, report):
    """Copy (or for .wav, convert to .mp3) the recording into songs/audio/; return its page path."""
    import subprocess
    folder = args.originals if r["ver"] == "original" else args.covers
    src_name = r["source"]
    ext = os.path.splitext(src_name or ".mp3")[1].lower()
    want = ".mp3" if ext in (".wav", ".aif", ".aiff", ".flac") else ext
    dest = os.path.join(SONGS, "audio", f"{slug}.{r['ver']}{want}")
    srcpath = os.path.join(folder, src_name) if src_name else None
    if srcpath and not os.path.isfile(srcpath):
        # the file may have been renamed since it was timed (e.g. "-sunshine60s" added)
        stem = os.path.splitext(src_name)[0]
        alts = sorted(glob.glob(os.path.join(glob.escape(folder), glob.escape(stem) + "*" + ext)))
        srcpath = alts[0] if len(alts) == 1 else srcpath
    if os.path.isfile(dest) and (not srcpath or not os.path.isfile(srcpath) or want != ext
                                 or os.path.getsize(dest) == os.path.getsize(srcpath)):
        return f"audio/{os.path.basename(dest)}"
    if srcpath and os.path.isfile(srcpath):
        if want == ext:
            shutil.copyfile(srcpath, dest)
        elif shutil.which("ffmpeg"):
            subprocess.run(["ffmpeg", "-nostdin", "-loglevel", "error", "-y", "-i", srcpath, "-codec:a", "libmp3lame",
                            "-b:a", "256k", dest], check=True)
        else:
            dest = os.path.join(SONGS, "audio", f"{slug}.{r['ver']}{ext}")
            shutil.copyfile(srcpath, dest)
            report.append(f"{r['label']}: copied the {ext} as-is (install ffmpeg to get a smaller .mp3)")
        return f"audio/{os.path.basename(dest)}"
    report.append(f"{r['label']} audio not found: {srcpath or '(no file name in the VTT)'}")
    return f"audio/{os.path.basename(dest)}"


def build_song(name, text, files, args, report):
    sec = split_sections(text)
    furn = {norm(r[0]): " | ".join(r[1:]).strip() for r in table(sec.get("page furniture", [])) if r}
    title = furn.get("title") or re.sub(r"\s+[0-9a-f]{32}$", "", os.path.splitext(os.path.basename(name))[0])
    slug = furn.get("url slug") or slugify(title)
    try:
        number = int(furn.get("track number", "").strip() or 0)
    except ValueError:
        number = 0
    stanzas = parse_lyrics(sec.get("lyrics", []))

    # recordings: a Timing code block per version (plus local drafts not yet filed in Notion)
    cards = {}
    for r in table(sec.get("recordings", [])):
        if r and r[0]:
            k = version_of(r[0]) or slugify(r[0])
            cards.setdefault(k, r)
    vtts = {}
    for head, code in code_blocks(sec.get("timing", [])):
        k = version_of(head)
        if k and "-->" in code and k not in vtts:
            vtts[k] = code.strip() + "\n"
    drafts = os.path.join(ROOT, "notion-export", "timing-drafts")
    for key, _, suffix in VERSIONS:
        dp = os.path.join(drafts, f"{slug}.{suffix}.vtt")
        if key not in vtts and os.path.isfile(dp):
            vtts[key] = open(dp, encoding="utf-8").read()
            report.append(f"{dict((k, l) for k, l, _ in VERSIONS)[key]}: timing taken from notion-export/timing-drafts/ (not in Notion yet)")
    recs = {}
    for key, label, suffix in VERSIONS:
        if key not in vtts:
            continue
        code = vtts[key]
        card = cards.get(key, [label, "", "", ""]) + ["", "", ""]
        src = re.search(r"\((.+\.(?:mp3|m4a|wav|aiff?|flac))\s*,\s*\d+:\d\d\)", code)
        rlabel = card[0] or label
        if key == "bonus":
            rlabel = "Bonus" + (f" · {card[1]}" if card[1] else "")
        recs[key] = {"label": rlabel, "title": card[1], "desc": card[2], "vtt": code, "ver": suffix,
                     "source": src.group(1) if src else None}
    for k, card in cards.items():
        if k not in recs:
            report.append(f"{card[0]} recording is listed but has no timing yet, so it's left off the page")

    # timing files + audio
    os.makedirs(os.path.join(SONGS, "timing"), exist_ok=True)
    os.makedirs(os.path.join(SONGS, "audio"), exist_ok=True)
    ids = {i for s in stanzas for i in s["ids"]}
    for k, r in recs.items():
        with open(os.path.join(SONGS, "timing", f"{slug}.{r['ver']}.vtt"), "w", encoding="utf-8") as f:
            f.write(r["vtt"])
        cue_ids = set(re.findall(r"^([a-z0-9-]+(?:\.\d+)?\.l\d+)\s*$", r["vtt"], re.M))
        if ids - cue_ids:
            report.append(f"{r['label']}: {len(ids - cue_ids)} lyric line(s) have no cue: " + ", ".join(sorted(ids - cue_ids)))
        if cue_ids - ids:
            report.append(f"{r['label']}: cues with no matching lyric line: " + ", ".join(sorted(cue_ids - ids)))
        r["flags"] = r["vtt"].count("⚑ ") - (1 if "⚑ =" in r["vtt"] else 0)
        r["src"] = place_audio(r, slug, args, report)

    # page file
    meta = [("number", str(number)), ("title", title), ("slug", slug), ("first line", furn.get("first line", ""))]
    style = [t.strip() for t in furn.get("cover style tag", "").split("|") if t.strip() and "[" not in t]
    if style:
        meta.append(("cover style", " | ".join(style)))
    for k in ("words & music", "words", "music"):
        if furn.get(k):
            meta.append(({"words & music": "Words & music", "words": "Words", "music": "Music"}[k], furn[k]))
    md = ["---"] + [f"{k}: {v}" for k, v in meta] + ["---", "", "# Recordings", ""]
    for key, label, _ in VERSIONS:
        if key in recs:
            r = recs[key]
            md += [f"## {r['label']}", r["title"] or {"original": "Where it started", "2026-cover": "New production"}.get(key, "Another cover"), r["desc"],
                   f"audio: {r['src']}", f"timing: timing/{slug}.{r['ver']}.vtt", ""]
    md += ["# Lyrics", ""]
    for s in stanzas:
        md.append(f"[{s['label']}]")
        md += s["lines"]
        md.append("")
    ctx = {"slug": slug, "md_name": name, "files": files, "images": 0}
    commentary = convert_commentary(below_rule(text), stanzas, recs, report, ctx)
    md += ["# About the song", ""]
    if commentary:
        md.append(commentary)
    else:
        report.append("no commentary below the rule yet")
    with open(os.path.join(SONGS, "content", "songs", f"{slug}.md"), "w", encoding="utf-8") as f:
        f.write("\n".join(md).rstrip() + "\n")
    return {"slug": slug, "title": title, "number": number, "recs": recs, "commentary": bool(commentary), "images": ctx["images"]}


def build_index(text):
    lines = below_rule(text)
    sec = split_sections(text)
    furn = {norm(r[0]): r[1] for r in table(sec.get("index page furniture", [])) if len(r) > 1}
    header, below, cur = [], [], None
    idx_ctx = {}
    for l in lines:
        t = l.strip()
        if norm(t) == "[page header]":
            cur = header
        elif norm(t) == "[below songs]":
            cur = below
        elif cur is not None and not re.match(r"^\*\*\(N songs", t):
            cur.append(l.rstrip())
    md = ["---", f"eyebrow: {furn.get('eyebrow', 'Songs')}", f"heading: {furn.get('heading', 'Songs')}",
          f"list label: {furn.get('list label', 'Track')}", "---", "", "\n".join(header).strip(), "", "# Below the list", "",
          "\n".join(link_names(l, idx_ctx) for l in below).strip(), ""]
    with open(os.path.join(SONGS, "content", "songs-index.md"), "w", encoding="utf-8") as f:
        f.write(re.sub(r"\n{3,}", "\n\n", "\n".join(md)))


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("export", nargs="?", help="path to the Notion export .zip (default: newest in notion-export/)")
    ap.add_argument("--originals", default=DEFAULT_ORIGINALS, help="folder with the original recordings")
    ap.add_argument("--covers", default=DEFAULT_COVERS, help="folder with the 2026 covers")
    args = ap.parse_args()
    path = args.export
    if not path:
        zips = sorted(glob.glob(os.path.join(ROOT, "notion-export", "*.zip")), key=os.path.getmtime)
        if not zips:
            sys.exit("No export found. Put the Notion .zip in notion-export/ or pass its path.")
        path = zips[-1]
    print(f"Reading {os.path.relpath(path, ROOT)}")
    os.makedirs(os.path.join(SONGS, "content", "songs"), exist_ok=True)

    songs, reports, index_text, skipped = [], {}, None, []
    mds, files = open_export(path)
    for name, text in mds:
        base = os.path.basename(name)
        if "/" not in name.strip("/") or base.startswith("Song lyrics"):
            continue  # the parent page
        if base.lower().startswith("index page"):
            index_text = text
            continue
        if not re.search(r"^## Lyrics\s*$", text, re.M):
            skipped.append(re.sub(r"\s+[0-9a-f]{32}$", "", os.path.splitext(base)[0]))
            continue  # not a song page (e.g. a notes page kept alongside the database)
        rep = []
        s = build_song(name, text, files, args, rep)
        songs.append(s)
        reports[s["slug"]] = rep
    songs.sort(key=lambda s: (s["number"] or 999, s["title"]))
    if index_text:
        build_index(index_text)

    with open(os.path.join(SONGS, "js", "songs-data.js"), "w", encoding="utf-8") as f:
        f.write("// Generated by scripts/import_notion_songs.py. Each name is a file in content/songs/.\n")
        f.write("// Order on the page comes from each file's `number:` line.\nwindow.SONG_FILES = [\n")
        f.write(",\n".join(f'  "{s["slug"]}"' for s in songs) + "\n];\n")

    r = [f"# Songs import report", "", f"From `{os.path.relpath(path, ROOT)}`, {datetime.now():%b %d, %Y %H:%M}.", "",
         "| No. | Song | Recordings | ⚑ flags (orig / cover / bonus) | Commentary | Photos |", "| --- | --- | --- | --- | --- | --- |"]
    for s in songs:
        fl = " / ".join(str(s["recs"][k]["flags"]) if k in s["recs"] else "–" for k, _, _ in VERSIONS)
        r.append(f"| {s['number']:02d} | {s['title']} | {' + '.join(x['label'] for x in s['recs'].values())} | "
                 f"{fl} | {'yes' if s['commentary'] else '—'} | {s['images'] or '—'} |")
    r.append("")
    if skipped:
        r += ["Not song pages, skipped: " + ", ".join(skipped), ""]
    for s in songs:
        if reports[s["slug"]]:
            r.append(f"## {s['title']}")
            r += [f"- {x}" for x in reports[s["slug"]]]
            r.append("")
    report_path = os.path.join(ROOT, "notion-export", "import-report.md")
    os.makedirs(os.path.dirname(report_path), exist_ok=True)
    with open(report_path, "w", encoding="utf-8") as f:
        f.write("\n".join(r))
    print(f"Wrote {len(songs)} songs. Notes in notion-export/import-report.md")


if __name__ == "__main__":
    main()
