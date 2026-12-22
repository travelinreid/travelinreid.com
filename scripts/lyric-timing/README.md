# Lyric timing drafts

How the draft VTTs are made (Dec 2026). Runs anywhere with Python 3, ffmpeg and `pip install sherpa-onnx soundfile numpy`.

Models (put them in `models/` next to these scripts; about 550 MB, not in git):
- https://github.com/k2-fsa/sherpa-onnx/releases/download/source-separation-models/UVR-MDX-NET-Voc_FT.onnx
- https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx
- https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8.tar.bz2 (unpack it)

For each recording:
1. `python3 separate.py song.mp3 song.voc.wav`: vocal stem, 16 kHz mono. About 5 minutes per song on 2 CPU cores; it works in 6-second chunks because the model needs roughly 250 MB of memory per second of audio.
2. `python3 transcribe.py song.voc.wav song.json`: words with timestamps.
3. `python3 align.py "<song page .md from the Notion export>" song.json "<audio file name>" "<label>" out.vtt`: lines and cue IDs come from the Notion lyrics through `../import_notion_songs.py`, so they match the other versions exactly. Prints the number of flagged lines and any sung stretch that matched no lyric.

Paste the VTT into a toggle in the song's Timing section in Notion (toggle titles starting "Original", "2026 cover" or "Bonus cover" tell the importer which version it is). Until it's in Notion, a copy in `notion-export/timing-drafts/<slug>.cover-2.vtt` is picked up by the importer.
