"""mp3 → 16 kHz mono vocal stem (UVR-MDX-NET-Voc_FT via sherpa-onnx).
Usage: python3 separate.py in.mp3 out_vocals16k.wav"""
import subprocess, sys, time
import numpy as np, soundfile as sf, sherpa_onnx

src, out = sys.argv[1], sys.argv[2]
raw = subprocess.run(["ffmpeg", "-nostdin", "-loglevel", "error", "-i", src, "-f", "f32le", "-ac", "2", "-ar", "44100", "-"],
                     check=True, capture_output=True).stdout
x = np.frombuffer(raw, dtype=np.float32).reshape(-1, 2).T.copy()
cfg = sherpa_onnx.OfflineSourceSeparationConfig(model=sherpa_onnx.OfflineSourceSeparationModelConfig(
    uvr=sherpa_onnx.OfflineSourceSeparationUvrModelConfig(model="models/UVR-MDX-NET-Voc_FT.onnx"), num_threads=2))
sep = sherpa_onnx.OfflineSourceSeparation(cfg)
t = time.time()
# process in overlapping chunks to keep memory low, crossfading the overlaps
CH, OV = 6 * 44100, 1 * 44100
n = x.shape[1]; v = np.zeros(n, np.float32); w = np.zeros(n, np.float32); sr_out = 44100
pos = 0
while pos < n:
    a, b = max(0, pos - OV), min(n, pos + CH)
    res = sep.process(sample_rate=44100, samples=np.ascontiguousarray(x[:, a:b]))
    st = np.asarray(res.stems[0].data, dtype=np.float32)
    st = st.mean(axis=0) if st.ndim == 2 else st
    st = st[: b - a]
    ramp = np.ones(len(st), np.float32)
    k = min(OV, len(st))
    if a > 0: ramp[:k] = np.linspace(0, 1, k, dtype=np.float32)
    v[a:a + len(st)] += st * ramp; w[a:a + len(st)] += ramp
    sr_out = res.sample_rate
    pos = b
    del res, st
v /= np.maximum(w, 1e-6)
tmp = out + ".44k.wav"
sf.write(tmp, v, sr_out)
subprocess.run(["ffmpeg", "-nostdin", "-loglevel", "error", "-y", "-i", tmp, "-ar", "16000", "-ac", "1", out], check=True)
print(f"separated {src} in {time.time()-t:.0f}s")
