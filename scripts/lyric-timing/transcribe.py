"""Transcribe a 16 kHz mono vocal stem with word timestamps (VAD + Parakeet TDT 0.6B v2).
Usage: python3 transcribe.py vocals_16k_mono.wav out_words.json"""
import json, sys
import soundfile as sf
import sherpa_onnx

wav, out_json = sys.argv[1], sys.argv[2]
M = "models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8"
SR = 16000
audio, sr = sf.read(wav, dtype="float32")
assert sr == SR and audio.ndim == 1

vcfg = sherpa_onnx.VadModelConfig()
vcfg.silero_vad.model = "models/silero_vad.onnx"
vcfg.silero_vad.threshold = 0.35
vcfg.silero_vad.min_silence_duration = 0.6
vcfg.silero_vad.min_speech_duration = 0.25
vcfg.silero_vad.max_speech_duration = 25
vcfg.sample_rate = SR
vad = sherpa_onnx.VoiceActivityDetector(vcfg, buffer_size_in_seconds=600)
win = vcfg.silero_vad.window_size
segs = []
for i in range(0, len(audio), win):
    vad.accept_waveform(audio[i:i + win])
    while not vad.empty():
        segs.append((vad.front.start, len(vad.front.samples))); vad.pop()
vad.flush()
while not vad.empty():
    segs.append((vad.front.start, len(vad.front.samples))); vad.pop()

rec = sherpa_onnx.OfflineRecognizer.from_transducer(
    encoder=f"{M}/encoder.int8.onnx", decoder=f"{M}/decoder.int8.onnx", joiner=f"{M}/joiner.int8.onnx",
    tokens=f"{M}/tokens.txt", model_type="nemo_transducer", num_threads=2)
PAD = int(0.25 * SR)
words = []
for start, n in segs:
    a, b = max(0, start - PAD), min(len(audio), start + n + PAD)
    s = rec.create_stream(); s.accept_waveform(SR, audio[a:b]); rec.decode_stream(s)
    r = s.result; off = a / SR
    durs = list(getattr(r, "durations", []) or [])
    cur = None
    for k, (tok, ts) in enumerate(zip(r.tokens, r.timestamps)):
        t = off + ts; d = durs[k] if k < len(durs) else 0.08
        if tok.startswith(" ") or cur is None:
            if cur: words.append(cur)
            cur = {"w": tok.strip(), "start": round(t, 3), "end": round(t + max(d, 0.08), 3)}
        else:
            cur["w"] += tok; cur["end"] = round(t + max(d, 0.08), 3)
    if cur: words.append(cur)
json.dump({"segments": [[x / SR, (x + n) / SR] for x, n in segs], "words": words, "duration": len(audio) / SR},
          open(out_json, "w"), indent=1)
print(len(segs), "segments,", len(words), "words")
