"""Align a song's Notion lyrics onto ASR word timings → line-level WebVTT with stable cue IDs.

Usage: python3 align.py <song .md from the Notion export> <words.json> <audio file name> <label> <out.vtt>
Lyrics and cue IDs come from scripts/import_notion_songs.py, so they match the other VTTs exactly.
"""
import json, re, sys, difflib
from datetime import date
sys.path.insert(0, __import__("os").path.join(__import__("os").path.dirname(__import__("os").path.abspath(__file__)), ".."))
import import_notion_songs as imp

md_path, words_path, audio_name, label, out_path = sys.argv[1:6]
text = open(md_path, encoding="utf-8").read()
sec = imp.split_sections(text)
furn = {imp.norm(r[0]): " | ".join(r[1:]).strip() for r in imp.table(sec.get("page furniture", [])) if r}
title = furn.get("title", "")
stanzas = imp.parse_lyrics(sec.get("lyrics", []))
data = json.load(open(words_path))
asr = data["words"]; segs = data["segments"]; dur = data.get("duration") or (segs[-1][1] if segs else 0)

def toks(s):
    out = []
    for w in imp.norm(s).replace("-", " ").split():
        b = re.sub(r"[^a-z0-9']", "", w).replace("'", "")
        if b: out.append(b)
    return out

# lyric tokens, remembering which line each belongs to
lines = []   # (id, text, stanza label)
L = []       # (line index, token)
for s in stanzas:
    for sid, t in zip(s["ids"], s["lines"]):
        li = len(lines); lines.append((sid, t, s["label"]))
        for tk in toks(t): L.append((li, tk))
A = []       # (asr index, token)
for k, w in enumerate(asr):
    for tk in toks(w["w"]): A.append((k, tk))

def sim(a, b):
    if a == b: return 1.0
    return difflib.SequenceMatcher(None, a, b).ratio()

# global alignment (Needleman–Wunsch); skipping ASR words is cheap (ad-libs, repeats)
n, m = len(L), len(A)
GL, GA = -1.0, -0.4
S = [[0.0] * (m + 1) for _ in range(n + 1)]
P = [[0] * (m + 1) for _ in range(n + 1)]
for i in range(1, n + 1): S[i][0] = S[i - 1][0] + GL; P[i][0] = 1
for j in range(1, m + 1): S[0][j] = S[0][j - 1] + GA; P[0][j] = 2
for i in range(1, n + 1):
    li_tok = L[i - 1][1]; Si, Sp = S[i], S[i - 1]; Pi = P[i]
    for j in range(1, m + 1):
        r = sim(li_tok, A[j - 1][1])
        d = Sp[j - 1] + (2.0 if r >= .8 else 0.8 if r >= .6 else -1.2)
        u = Sp[j] + GL; l = Si[j - 1] + GA
        if d >= u and d >= l: Si[j] = d; Pi[j] = 0
        elif u >= l: Si[j] = u; Pi[j] = 1
        else: Si[j] = l; Pi[j] = 2
match = [None] * n
i, j = n, m
while i > 0 or j > 0:
    p = P[i][j]
    if i > 0 and j > 0 and p == 0:
        if sim(L[i - 1][1], A[j - 1][1]) >= .6: match[i - 1] = A[j - 1][0]
        i -= 1; j -= 1
    elif i > 0 and (j == 0 or p == 1): i -= 1
    else: j -= 1

# per-line timing from matched words
info = []
for li in range(len(lines)):
    idx = [k for k in range(n) if L[k][0] == li]
    hit = [match[k] for k in idx if match[k] is not None]
    if len(hit) == 1 and li > 0 and len(idx) > 1:
        # a lone match that is really the previous line's unheard last word ("…make us happy" / "We're happy")
        k = next(k for k in idx if match[k] is not None)
        prev_last = max(kk for kk in range(n) if L[kk][0] == li - 1) if any(L[kk][0] == li - 1 for kk in range(n)) else None
        if prev_last is not None and match[prev_last] is None and L[prev_last][1] == L[k][1]:
            match[prev_last], match[k] = match[k], None
            hit = []
            info[li - 1]["end"] = asr[match[prev_last]]["end"]; info[li - 1]["heard"] += 1
    info.append({"n": len(idx), "heard": len(hit),
                 "start": asr[hit[0]]["start"] if hit else None, "end": asr[hit[-1]]["end"] if hit else None})
    # a line whose first words weren't heard starts a little earlier
    if hit:
        first_hit = next(k for k in idx if match[k] is not None)
        lead = idx.index(first_hit)
        if lead: info[li]["start"] = max(0, info[li]["start"] - 0.3 * lead)

# monotonic clean-up: drop matches that go backwards in time
last = -1
for d in info:
    if d["start"] is not None and d["start"] < last - 0.5:
        d["start"] = d["end"] = None; d["heard"] = 0
    if d["end"] is not None: last = d["end"]

def active(a, b):
    """vocal-active stretches within [a, b]"""
    out = []
    for s, e in segs:
        s, e = max(s, a), min(e, b)
        if e > s: out.append((s, e))
    return out or [(a, b)]

# place unheard lines inside the vocal activity between their heard neighbours
k = 0
while k < len(info):
    if info[k]["start"] is not None: k += 1; continue
    j = k
    while j < len(info) and info[j]["start"] is None: j += 1
    a = info[k - 1]["end"] if k > 0 else (segs[0][0] if segs else 0)
    b = info[j]["start"] if j < len(info) else (segs[-1][1] if segs else dur)
    stretch = active(a, b); total = sum(e - s for s, e in stretch) or (b - a) or 1
    weights = [max(1, info[x]["n"]) for x in range(k, j)]; W = sum(weights)
    def at(f):  # fraction of active time → absolute time
        need = f * total
        for s, e in stretch:
            if need <= e - s: return s + need
            need -= e - s
        return stretch[-1][1]
    acc = 0
    for x, wgt in zip(range(k, j), weights):
        info[x]["start"] = round(at(acc / W), 3); acc += wgt
        info[x]["end"] = round(at(acc / W), 3)
        # a guessed line shouldn't swallow a long instrumental stretch
        info[x]["end"] = min(info[x]["end"], info[x]["start"] + max(2.5, 0.6 * info[x]["n"]))
    k = j

# no line should run far past its words (a stray match in a later repeat stretches it)
for d in info:
    d["end"] = min(d["end"], d["start"] + max(6.0, 0.8 * d["n"] + 2))

# finish cues: a line runs until shortly after its last word, never past the next line
for x, d in enumerate(info):
    nxt = info[x + 1]["start"] if x + 1 < len(info) else None
    end = max(d["end"], d["start"] + 1.0)
    if nxt is not None: end = min(end + 0.25, nxt) if end < nxt else nxt
    d["end"] = max(end, d["start"] + 0.3)

def ts(t):
    t = max(0, t); h = int(t // 3600); mi = int(t % 3600 // 60); s = t % 60
    return f"{h:02d}:{mi:02d}:{s:06.3f}"

flagged = sum(1 for d in info if d["n"] and d["heard"] / d["n"] < .6)
mmss = f"{int(dur // 60)}:{int(dur % 60):02d}"
out = ["WEBVTT", "", "NOTE",
       f"{title} | {label} ({audio_name}, {mmss})",
       f"DRAFT auto-aligned {date.today().isoformat()}. ⚑ = the aligner heard under 60% of that line's words,",
       f"so its timing is partly guessed ({flagged} of {len(lines)} lines). Check those first.",
       "Cue IDs are section.occurrence.line and match across versions of this song.", ""]
prev_label = None
for (sid, t, lab), d in zip(lines, info):
    base = sid.rsplit(".l", 1)[0]
    if base != prev_label:
        out += [f"NOTE {lab.upper()}", ""]; prev_label = base
    if d["n"] and d["heard"] / d["n"] < .6:
        out += [f"NOTE ⚑ {round(100 * d['heard'] / d['n'])}% heard", ""]
    out += [sid, f"{ts(d['start'])} --> {ts(d['end'])}", t, ""]
open(out_path, "w", encoding="utf-8").write("\n".join(out).rstrip() + "\n")

# sung stretches that matched no lyric
used = {mm for mm in match if mm is not None}
gaps, cur = [], []
for k, w in enumerate(asr):
    if k in used:
        if len(cur) >= 6: gaps.append(cur)
        cur = []
    else: cur.append(k)
if len(cur) >= 6: gaps.append(cur)
extra = [f"{int(asr[g[0]]['start']//60)}:{int(asr[g[0]]['start']%60):02d}–{int(asr[g[-1]]['end']//60)}:{int(asr[g[-1]]['end']%60):02d} “{' '.join(asr[x]['w'] for x in g[:12])}{'…' if len(g) > 12 else ''}”" for g in gaps]
print(json.dumps({"title": title, "lines": len(lines), "flagged": flagged, "duration": mmss, "unmatched": extra}, ensure_ascii=False))
