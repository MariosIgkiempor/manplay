"""How long a streamed song takes to start on a phone over a slow link, on this Mac.

AVPlayer (avprobe.swift, set up as SongPlayer.swift sets it up) loads songs from the app's own
local server and stream code (`stream::tests::serve_for_the_stream_bench`), which reads them from a
WebDAV server behind a simulated link (slowserve.py: a round trip per request, one shared
bandwidth cap). Prints seconds to first sound per song, plus what crossed the link.

usage: /usr/bin/python3 -I scripts/stream-bench/run.py [--rtt 100] [--mbit 10] [--runs 5]
       [--downloads 0|1|2|shared] [--direct] [--imprecise]

--downloads  how many whole files come down while the song starts: 1 is the song itself
             (`fill_stream_cache`), 2 adds the next one (`player::ready_next`), as the app does,
             each a download of its own beside the player's reads. shared: the bench server
             brings the song down itself with `stream::fill`, as the app does now, and answers the
             player's reads near what came down from that download; each run starts with no cache
--direct     AVPlayer reads from the slow server itself: what the link allows, the floor
--imprecise  AVPlayer without AVURLAssetPreferPreciseDurationAndTimingKey
"""

import argparse
import os
import signal
import statistics
import subprocess
import sys
import tempfile
import time
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
TAURI = os.path.join(HERE, "..", "..", "src-tauri")
WORK = os.path.join(tempfile.gettempdir(), "stream-bench")
SONGS = os.path.join(WORK, "tailnet", "machine")
PORT = 8765


def songs():
    """Six minutes of noise and a tone, in the kinds a DJ's library holds."""
    os.makedirs(SONGS, exist_ok=True)
    wav = os.path.join(WORK, "src.wav")
    kinds = {
        "cbr.mp3": ["-c:a", "libmp3lame", "-b:a", "320k"],
        "vbr.mp3": ["-c:a", "libmp3lame", "-q:a", "0"],
        "song.m4a": ["-c:a", "aac", "-b:a", "256k", "-movflags", "+faststart"],
        "song.flac": ["-c:a", "flac"],
    }
    ff = ["ffmpeg", "-loglevel", "error", "-y"]
    if not os.path.exists(wav):
        subprocess.run(
            ff
            + ["-f", "lavfi", "-i", "anoisesrc=d=360:c=pink:a=0.3", "-f", "lavfi", "-i"]
            + ["sine=f=110:d=360", "-filter_complex"]
            + ["[0][1]amix=inputs=2,aformat=channel_layouts=stereo", "-ar", "44100", wav],
            check=True,
        )
    for name, args in kinds.items():
        out = os.path.join(SONGS, name)
        if not os.path.exists(out):
            subprocess.run(ff + ["-i", wav] + args + [out], check=True)
        # The next song in the queue, for --downloads.
        nxt = os.path.join(SONGS, "next-" + name)
        if not os.path.exists(nxt):
            os.link(out, nxt)
    return list(kinds)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--rtt", type=float, default=100)
    ap.add_argument("--mbit", type=float, default=10)
    ap.add_argument("--runs", type=int, default=5)
    ap.add_argument("--downloads", default="0", choices=["0", "1", "2", "shared"])
    ap.add_argument("--direct", action="store_true")
    ap.add_argument("--imprecise", action="store_true")
    a = ap.parse_args()
    shared = a.downloads == "shared"
    if shared and a.direct:
        sys.exit("--downloads shared needs the bench server, not --direct")
    side_downloads = 0 if shared else int(a.downloads)

    names = songs()
    probe = os.path.join(WORK, "avprobe")
    subprocess.run(["swiftc", "-O", os.path.join(HERE, "avprobe.swift"), "-o", probe], check=True)
    log_path = os.path.join(WORK, "link.log")
    log = open(log_path, "w")
    link = subprocess.Popen(
        [sys.executable, "-I", os.path.join(HERE, "slowserve.py"), WORK, str(PORT)]
        + [str(a.rtt), str(a.mbit)],
        stderr=log,
    )
    dav = f"http://127.0.0.1:{PORT}"
    app = None
    try:
        if a.direct:
            base = f"{dav}/tailnet/machine"
        else:
            env = dict(os.environ, MANPLAY_DAV_BASE=dav)
            test = "stream::tests::serve_for_the_stream_bench"
            cargo = ["cargo", "test", "--lib", test, "--", "--ignored", "--nocapture", "--exact"]
            app = subprocess.Popen(
                cargo,
                cwd=TAURI,
                env=env,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                text=True,
                start_new_session=True,
            )
            base = None
            for line in app.stdout:
                if line.startswith("STREAM_BENCH_BASE="):
                    base = line.strip().split("=", 1)[1]
                    break
            if not base:
                sys.exit("the bench server did not start")
        times = {n: [] for n in names}
        for run in range(a.runs):
            for name in names:
                time.sleep(1)  # let the link drain
                start = os.path.getsize(log_path)
                fetches = []
                for whole in (name, "next-" + name)[:side_downloads]:
                    fetches.append(
                        subprocess.Popen(
                            ["curl", "-s", "-o", "/dev/null", f"{dav}/tailnet/machine/{whole}"]
                        )
                    )
                # `fill-<run>/` has the bench server download the song into a cache of its own.
                url = f"{base}/fill-{run}-{name}/{name}" if shared else f"{base}/{name}"
                out = subprocess.run(
                    [probe, url, "0" if a.imprecise else "1"],
                    capture_output=True,
                    text=True,
                ).stdout.strip()
                for f in fetches:
                    f.kill()
                    f.wait()
                sound = float(out.split("sound=")[1]) if "sound=" in out else float("nan")
                times[name].append(sound)
                time.sleep(0.3)
                with open(log_path) as f:
                    f.seek(start)
                    lines = f.read().splitlines()
                gets = sum(" GET " in l for l in lines)
                props = sum("PROPFIND" in l for l in lines)
                sent = sum(int(l.rsplit("sent=", 1)[1]) for l in lines if "sent=" in l)
                print(
                    f"run {run + 1} {name:10} {out:28} link: {gets} GET {props} PROPFIND "
                    f"{sent / 1e6:.1f} MB",
                    flush=True,
                )
        print(
            f"\nrtt {a.rtt:g} ms, {a.mbit:g} Mbit/s, downloads={a.downloads}, direct={a.direct}, "
            f"precise={not a.imprecise}, {a.runs} runs"
        )
        for name, ts in times.items():
            print(f"  {name:10} first sound median {statistics.median(ts):.2f} s, "
                  f"range {min(ts):.2f}-{max(ts):.2f}")
    finally:
        link.kill()
        if app:
            os.killpg(app.pid, signal.SIGKILL)


if __name__ == "__main__":
    main()
