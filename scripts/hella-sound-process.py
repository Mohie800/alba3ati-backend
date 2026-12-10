# Cuts, levels and loops the downloaded الحلة sounds into game files.
# usage: python scripts/hella-sound-process.py <hella-art dir>   (needs ffmpeg on PATH, or FFMPEG=<path>; numpy)
# Reads <hella-art>/sounds-raw/<name>__<freesound id>.mp3 (see SOURCES.md there), writes <hella-art>/sounds/*.m4a.
# Names with -1, -2, … are variants the game picks from at random.
import os
import subprocess
import sys

import numpy as np

SR = 44100
FFMPEG = os.environ.get("FFMPEG", "ffmpeg")
ART = sys.argv[1] if len(sys.argv) > 1 else sys.exit("usage: hella-sound-process.py <hella-art dir>")
RAW = os.path.join(ART, "sounds-raw")
OUT = os.path.join(ART, "sounds")


def load(name):
    path = os.path.join(RAW, name if name.endswith(".mp3") else name + ".mp3")
    pcm = subprocess.run([FFMPEG, "-v", "error", "-i", path, "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"], capture_output=True, check=True).stdout
    return np.frombuffer(pcm, dtype=np.float32).copy()


def env_db(x, ms=10):
    n = int(SR * ms / 1000)
    frames = x[: len(x) // n * n].reshape(-1, n)
    return 20 * np.log10(np.sqrt((frames**2).mean(1)) + 1e-9), n


def trim(x, below=40, pad_ms=15):
    """Drops the quiet start and end: anything more than `below` dB under the loudest 10 ms."""
    db, n = env_db(x)
    loud = np.where(db > db.max() - below)[0]
    if not len(loud):
        return x
    pad = int(SR * pad_ms / 1000)
    return x[max(0, loud[0] * n - pad) : min(len(x), (loud[-1] + 1) * n + pad)]


def segments(x, below=30, gap_ms=60, min_ms=60):
    """Separate sounds: runs above the threshold, split where it stays quiet for gap_ms."""
    db, n = env_db(x)
    on = db > db.max() - below
    out, start, quiet = [], None, 0
    for i, v in enumerate(on):
        if v:
            if start is None:
                start = i
            quiet = 0
        elif start is not None:
            quiet += 1
            if quiet * 10 >= gap_ms:
                out.append((start, i - quiet + 1))
                start, quiet = None, 0
    if start is not None:
        out.append((start, len(on)))
    pad = int(SR * 0.012)
    return [x[max(0, a * n - pad) : b * n + pad] for a, b in out if (b - a) * 10 >= min_ms]


def fade(x, fin=5, fout=40):
    x = x.copy()
    a, b = (min(int(SR * ms / 1000), len(x) // 2) for ms in (fin, fout))
    if a:
        x[:a] *= np.linspace(0, 1, a)
    if b:
        x[-b:] *= np.linspace(1, 0, b) ** 2
    return x


def cut(x, start_s, len_s, fout=80):
    return fade(x[int(start_s * SR) : int((start_s + len_s) * SR)], 5, fout)


def level(x, rms_db, peak_db=-1.0):
    """The loud part to rms_db, then no sample over peak_db."""
    db, n = env_db(x)
    active = db > db.max() - 20
    frames = x[: len(db) * n].reshape(-1, n)[active]
    rms = np.sqrt((frames**2).mean()) if len(frames) else 1e-9
    y = x * (10 ** (rms_db / 20) / rms)
    peak = np.abs(y).max()
    limit = 10 ** (peak_db / 20)
    return y * (limit / peak) if peak > limit else y


def steadiest(x, win_s):
    """Start of the win_s stretch whose loudness changes least (no barks or bumps)."""
    db, n = env_db(x, 250)
    w = int(win_s * 4)
    if len(db) <= w:
        return 0.0
    scores = [db[i : i + w].std() + 0.2 * abs(db[i : i + w].mean() - np.median(db)) for i in range(len(db) - w)]
    return int(np.argmin(scores)) * 0.25


def loop(x, len_s, xfade_s, start_s=None):
    """A seamless loop: the stretch after the end is crossfaded over the start."""
    start_s = steadiest(x, len_s + xfade_s) if start_s is None else start_s
    L, X = int(len_s * SR), int(xfade_s * SR)
    seg = x[int(start_s * SR) : int(start_s * SR) + L + X]
    out = seg[:L].copy()
    t = np.linspace(0, np.pi / 2, X)
    out[:X] = out[:X] * np.sin(t) + seg[L : L + X] * np.cos(t)
    return out


def mix(a, b, offset_s, gain_b=1.0):
    off = int(offset_s * SR)
    out = np.zeros(max(len(a), off + len(b)), dtype=np.float32)
    out[: len(a)] += a
    out[off : off + len(b)] += b * gain_b
    return out


def peaks(x, k, win_s, gap_s, skip_s=0.0):
    """k windows around the loudest moments, gap_s apart: for strokes that run into each other."""
    db, n = env_db(x, 50)
    first = int(skip_s * 20)
    order = np.argsort(-db[first:]) + first
    chosen = []
    for i in order:
        if all(abs(i - j) * 0.05 >= gap_s for j in chosen):
            chosen.append(i)
        if len(chosen) == k:
            break
    W = int(win_s * SR)
    return [fade(x[max(0, i * n - W * 35 // 100) : i * n + W * 65 // 100], 20, 150) for i in sorted(chosen)]


def pick(segs, k, min_s=0.0, max_s=99.0):
    """k sounds of a usable length, the loudest first."""
    ok = [s for s in segs if min_s <= len(s) / SR <= max_s]
    ok.sort(key=lambda s: -np.abs(s).max())
    return ok[:k]


def save(name, x, loop_file=False):
    tmp = os.path.join(OUT, name + ".tmp.wav")
    import wave

    with wave.open(tmp, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes((np.clip(x, -1, 1) * 32767).astype("<i2").tobytes())
    out = os.path.join(OUT, name + ".m4a")
    subprocess.run([FFMPEG, "-v", "error", "-y", "-i", tmp, "-c:a", "aac", "-b:a", "96k" if loop_file else "80k", out], check=True)
    os.remove(tmp)
    print(f"{name:16} {len(x) / SR:5.2f}s  {os.path.getsize(out) // 1024:4d} KB")


os.makedirs(OUT, exist_ok=True)
for f in os.listdir(OUT):
    os.remove(os.path.join(OUT, f))

# Ambience: quiet beds under the voice chat.
save("amb-village", level(loop(load("amb-village__333221"), 30, 2.5), -30), True)
save("amb-ghost", level(loop(load("amb-ghost__397091"), 20, 2.5), -28), True)

# Footsteps: single steps, all at one level so none pops out.
for surface, file in [("sand", "steps-sand__244590"), ("path", "steps-path__353799")]:
    steps = pick(segments(load(file), below=28, gap_ms=50), 6, 0.08, 0.7)
    for i, s in enumerate(steps, 1):
        save(f"step-{surface}-{i}", level(fade(s, 3, 40), -24))

# الدونكي
for i, s in enumerate(peaks(load("pump-strokes__153482"), 3, 0.9, 1.2, skip_s=2), 1):
    save(f"pump-{i}", level(s, -20))
save("water-pour", level(cut(trim(load("water-pour__378317")), 0, 2.0, 450), -20))

# الطاحونة
save("grain-pour", level(cut(trim(load("grain-pour__556974")), 0, 2.0, 450), -21))
save("mill-grind", level(loop(load("mill-grind__208829"), 4.0, 0.5), -21), True)

# السوق: a clay pot and a sack, two takes of each
pots = pick(segments(load("souq-place__206145"), below=30, gap_ms=120, min_ms=120), 2, 0.12, 2.5)
sacks = pick(segments(load("souq-place__382642"), below=30, gap_ms=120, min_ms=80), 2, 0.08, 2.0)
for i, s in enumerate(pots + sacks, 1):
    save(f"souq-place-{i}", level(fade(s, 3, 120), -20))

# الزريبة: bleats from three goats; landing in the pen = two quick light steps on sand
bleats = []
for f in ["goat-bleat__273911", "goat-bleat__683259", "goat-bleat__188182"]:
    bleats += pick(segments(load(f), below=30, gap_ms=150, min_ms=250), 2, 0.3, 2.2)
for i, s in enumerate(bleats[:4], 1):
    save(f"goat-bleat-{i}", level(fade(s, 5, 120), -21))
sand = pick(segments(load("steps-sand__244590"), below=28, gap_ms=50), 2, 0.08, 0.7)
save("goat-pen", level(fade(mix(sand[0], sand[1], 0.09, 0.8), 3, 80), -24))

# Interface and chores done
save("chore-done", level(cut(trim(load("chore-done__452379")), 0, 1.5, 700), -20))
save("ui-grab", level(cut(trim(load("ui-grab__667271")), 0, 0.5, 120), -24))
save("ui-snap", level(fade(pick(segments(load("ui-snap__704935"), below=30, gap_ms=80), 1)[0], 2, 60), -24))
save("panel", level(cut(trim(load("panel__614169")), 0, 0.6, 200), -26))
save("station-near", level(fade(trim(load("station-near__422516")), 2, 40), -26))

# Meetings: everyone hears these
save("drum-nugara", level(cut(trim(load("drum-nugara__342465")), 0, 3.2, 700), -16))
save("body-found", level(cut(trim(load("body-found__222517")), 0, 2.6, 900), -16))

# البعاتي, العمدة and the dead
stab = cut(trim(load("kill-strike__179222")), 0, 0.5, 120)
fall = cut(trim(load("kill-strike__504626")), 0, 1.0, 250)
save("kill-strike", level(mix(stab, fall, 0.16, 0.9), -19))
beat = cut(trim(load("you-died__877805")), 0, 1.8, 300)
whoosh = cut(trim(load("you-died__840812")), 0, 2.2, 900)
save("you-died", level(mix(beat, whoosh, 1.1, 0.8), -19))
save("kill-ready", level(cut(trim(load("kill-ready__107589")), 0, 1.0, 250), -22))
save("shield-on", level(cut(trim(load("shield-on__844398")), 0, 1.6, 600), -20))
save("shield-block", level(cut(trim(load("shield-block__326868")), 0, 1.0, 400), -19))
save("heartbeat", level(load("heartbeat__699948"), -22), True)

# Lamps, and the الخلوة / المشرع mini-games
save("lamp-on", level(cut(trim(load("lamp-on__dl")), 0, 1.1, 400), -21))
save("tablet-place", level(fade(trim(load("tablet-place__dl")), 2, 60), -22))
# Plays every half turn of the rope: kept short so the creaks don't pile up.
save("rope-creak", level(cut(trim(load("rope-creak__dl")), 0, 0.7, 250), -24))
