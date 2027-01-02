import asyncio
import re
import sys
from pathlib import Path

VOICE = "en-NZ-MollyNeural"


def extract_voiceover(md_path: Path) -> str:
    text = md_path.read_text(encoding="utf-8")
    m = re.search(
        r"##\s*30-Second Voiceover Script.*?\n((?:\s*>.*\n?)+)",
        text,
        flags=re.IGNORECASE,
    )
    if m:
        lines = [re.sub(r"^\s*>\s?", "", ln).strip() for ln in m.group(1).splitlines()]
        joined = " ".join(ln for ln in lines if ln).strip().strip('"').strip()
        if joined:
            return joined
    raise ValueError(f"Could not find blockquote voiceover section in {md_path}")


async def synth_edge_tts(script_text: str, out_audio: Path) -> bool:
    try:
        import edge_tts  # type: ignore
    except ImportError:
        return False
    communicate = edge_tts.Communicate(script_text, VOICE, rate="-3%", pitch="+0Hz")
    await communicate.save(str(out_audio))
    return out_audio.exists() and out_audio.stat().st_size > 0


def synth_offline_sapi(script_text: str, out_wav: Path) -> bool:
    try:
        import pyttsx3  # type: ignore
    except ImportError:
        return False
    engine = pyttsx3.init()
    engine.setProperty("rate", 168)
    engine.save_to_file(script_text, str(out_wav))
    engine.runAndWait()
    return out_wav.exists() and out_wav.stat().st_size > 0


def main() -> int:
    if len(sys.argv) < 3:
        print("Usage: synthesize_aroha_reel_tts.py <script_md> <out_audio_path>", file=sys.stderr)
        return 2

    md_path = Path(sys.argv[1])
    out_path = Path(sys.argv[2])
    out_path.parent.mkdir(parents=True, exist_ok=True)

    narration = extract_voiceover(md_path)
    print(f"Voiceover ({len(narration.split())} words): {narration}")

    if asyncio.run(synth_edge_tts(narration, out_path)):
        print(f"PASS: Synthesized {VOICE} -> {out_path}")
        return 0

    wav_fallback = out_path.with_suffix(".wav")
    if synth_offline_sapi(narration, wav_fallback):
        print(f"PASS (offline SAPI fallback): Synthesized -> {wav_fallback}")
        return 0

    print(
        "ERROR: Neither edge-tts nor pyttsx3 is installed. Install via: pip install edge-tts",
        file=sys.stderr,
    )
    return 1


if __name__ == "__main__":
    raise SystemExit(main())