import math
import os
import struct
import wave

SAMPLE_RATE = 16000
OUT_DIR = r"F:\Antigravity工作区\微信小程序\web-game\assets\audio"
os.makedirs(OUT_DIR, exist_ok=True)


def write_wav(name, samples):
    path = os.path.join(OUT_DIR, name)
    with wave.open(path, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(SAMPLE_RATE)
        frames = bytearray()
        for s in samples:
            v = max(-1.0, min(1.0, s))
            frames.extend(struct.pack("<h", int(v * 32767)))
        wf.writeframes(bytes(frames))
    return os.path.getsize(path)


def synth_note(f0, f1, dur, vol=0.32, kind="sine", delay=0.0):
    n = int(SAMPLE_RATE * (dur + delay))
    delay_n = int(SAMPLE_RATE * delay)
    out = [0.0] * n
    phase = 0.0
    for i in range(delay_n, n):
        t = (i - delay_n) / SAMPLE_RATE
        u = t / max(1e-6, dur)
        freq = f0 * ((f1 / f0) ** u) if f0 != f1 else f0
        phase += 2.0 * math.pi * freq / SAMPLE_RATE
        if kind == "sine":
            w = math.sin(phase)
        elif kind == "tri":
            w = 2.0 / math.pi * math.asin(math.sin(phase))
        else:
            w = 1.0 if math.sin(phase) >= 0 else -1.0
        env = min(1.0, t / 0.008) * math.exp(-3.6 * u)
        out[i] = w * env * vol
    return out


def mix(*tracks):
    length = max(len(t) for t in tracks)
    res = [0.0] * length
    for t in tracks:
        for i, v in enumerate(t):
            res[i] += v
    return res


def main():
    total = 0
    total += write_wav("click.wav", synth_note(520, 720, 0.065, 0.28, "tri"))
    total += write_wav("car_move.wav", synth_note(260, 490, 0.12, 0.28, "sine"))
    total += write_wav("pop.wav", synth_note(420, 760, 0.075, 0.26, "sine"))
    total += write_wav("ice_break.wav", mix(
        synth_note(1100, 1850, 0.09, 0.24, "tri"),
        synth_note(1600, 820, 0.08, 0.16, "sine", 0.03),
    ))
    total += write_wav("unlock.wav", mix(
        synth_note(523.25, 783.99, 0.12, 0.28, "tri", 0.0),
        synth_note(783.99, 1046.5, 0.18, 0.28, "tri", 0.08),
    ))
    total += write_wav("car_complete.wav", mix(
        synth_note(523.25, 523.25, 0.12, 0.26, "tri", 0.0),
        synth_note(659.25, 659.25, 0.12, 0.26, "tri", 0.06),
        synth_note(783.99, 1046.5, 0.24, 0.30, "tri", 0.12),
    ))
    total += write_wav("error.wav", mix(
        synth_note(210, 150, 0.12, 0.20, "square", 0.0),
        synth_note(180, 120, 0.12, 0.14, "tri", 0.06),
    ))
    total += write_wav("win.wav", mix(
        synth_note(523.25, 523.25, 0.16, 0.24, "tri", 0.0),
        synth_note(659.25, 659.25, 0.16, 0.24, "tri", 0.09),
        synth_note(783.99, 783.99, 0.16, 0.24, "tri", 0.18),
        synth_note(1046.5, 1046.5, 0.26, 0.28, "tri", 0.27),
        synth_note(1318.5, 1318.5, 0.32, 0.24, "sine", 0.36),
    ))
    total += write_wav("fail.wav", mix(
        synth_note(310, 230, 0.20, 0.22, "tri", 0.0),
        synth_note(230, 140, 0.30, 0.22, "tri", 0.18),
    ))

    # 轻快治愈 4.8 秒循环 BGM（C 大调五声音阶，低音量）
    melody = [523.25, 659.25, 783.99, 659.25, 587.33, 659.25, 783.99, 880.0, 783.99, 659.25, 523.25, 392.0]
    step = 0.40
    bgm = [0.0] * int(SAMPLE_RATE * step * len(melody))
    for idx, freq in enumerate(melody):
        note = synth_note(freq, freq, 0.34, 0.11, "sine", 0.0)
        off = int(idx * step * SAMPLE_RATE)
        for j, v in enumerate(note):
            if off + j < len(bgm):
                bgm[off + j] += v
    total += write_wav("bgm.wav", bgm)

    print(f"已生成 10 个 WAV 音频，总大小: {total / 1024:.1f} KB")


if __name__ == "__main__":
    main()
