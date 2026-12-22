# /// script
# requires-python = ">=3.14"
# dependencies = ["garminconnect==0.3.22", "cryptography>=44"]
# ///
"""Copy runs from Garmin Connect into site/data.

    uv run sync.py login   log in once and save the encrypted login
    uv run sync.py         fetch new runs
    uv run sync.py full    fetch the whole history again, for runs imported into Garmin later
"""
import json
import os
import re
import sys
import tempfile
from datetime import date, timedelta
from pathlib import Path

ROOT = Path(__file__).parent
DATA = ROOT / "site" / "data"
TOKEN_FILE = ROOT / "garmin-token.enc"
KEY_FILE = ROOT / ".sync-key"

RECENT_DAYS = 30  # edits and deletions in Garmin are picked up this far back
DETAILS_PER_SYNC = 60  # spreads a long history over several syncs
STREAM_POINTS = 600
BEST_DISTANCES = {"1k": 1000, "mile": 1609, "5k": 5000, "10k": 10000, "half": 21097, "marathon": 42195}


def rounded(value, digits=0):
    if value is None:
        return None
    return round(value, digits) if digits else round(value)


def convert_run(a):
    best = {}
    for key, seconds in a.items():
        match = re.fullmatch(r"fastestSplit_(\d+)", key)
        if match and seconds:
            for name, metres in BEST_DISTANCES.items():
                if abs(int(match[1]) - metres) <= 5:
                    best[name] = round(seconds)
    zones = [round(a.get(f"hrTimeInZone_{z}") or 0) for z in range(1, 6)]
    return {
        "id": a["activityId"],
        "name": a.get("activityName") or "Run",
        "date": a["startTimeLocal"].replace(" ", "T"),
        "type": (a.get("activityType") or {}).get("typeKey", "running"),
        "place": a.get("locationName"),
        "dist": round(a.get("distance") or 0),
        "time": round(a.get("duration") or 0),
        "elev": rounded(a.get("elevationGain")),
        "hr": rounded(a.get("averageHR")),
        "maxHr": rounded(a.get("maxHR")),
        "cad": rounded(a.get("averageRunningCadenceInStepsPerMinute")),
        "power": rounded(a.get("avgPower")),
        "cal": rounded(a.get("calories")),
        "load": rounded(a.get("activityTrainingLoad")),
        "vo2": rounded(a.get("vO2MaxValue"), 1),
        "zones": zones if any(zones) else None,
        "best": best,
    }


def convert_details(details, splits):
    index = {m["key"]: m["metricsIndex"] for m in details.get("metricDescriptors") or []}
    rows = [r["metrics"] for r in details.get("activityDetailMetrics") or []]

    def column(*keys):
        for key in keys:
            if key in index:
                return [r[index[key]] for r in rows]
        return [None] * len(rows)

    dist = column("sumDistance")
    time = column("sumDuration", "sumElapsedDuration")
    hr = column("directHeartRate")
    elev = column("directElevation")
    cad = column("directDoubleCadence")
    if not any(cad):
        cad = [c * 2 if c else None for c in column("directRunCadence")]
    lat, lon = column("directLatitude"), column("directLongitude")

    def mean(values):
        values = [v for v in values if v is not None]
        return sum(values) / len(values) if values else None

    streams = {k: [] for k in ("d", "t", "pace", "hr", "elev", "cad", "lat", "lon")}
    valid = [i for i in range(len(rows)) if dist[i] is not None and time[i] is not None]
    step = max(1, -(-len(valid) // STREAM_POINTS))
    for n in range(0, len(valid) - 1, step):
        chunk = valid[n : n + step + 1]
        first, last = chunk[0], chunk[-1]
        metres, seconds = dist[last] - dist[first], time[last] - time[first]
        pace = seconds / metres * 1000 if metres > 0 else None
        streams["d"].append(round(dist[last]))
        streams["t"].append(round(time[last]))
        streams["pace"].append(round(pace) if pace and pace < 1200 else None)
        streams["hr"].append(rounded(mean(hr[i] for i in chunk)))
        streams["elev"].append(rounded(mean(elev[i] for i in chunk), 1))
        streams["cad"].append(rounded(mean(cad[i] for i in chunk)))
        streams["lat"].append(rounded(lat[last], 5))
        streams["lon"].append(rounded(lon[last], 5))

    laps = [
        {
            "dist": round(lap.get("distance") or 0),
            "time": round(lap.get("duration") or 0),
            "hr": rounded(lap.get("averageHR")),
            "elev": rounded(lap.get("elevationGain")),
            "cad": rounded(lap.get("averageRunCadence")),
        }
        for lap in splits.get("lapDTOs") or []
    ]
    return {
        "streams": {k: v for k, v in streams.items() if any(x is not None for x in v)},
        "laps": laps,
    }


def write_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(value, ensure_ascii=False, separators=(",", ":"))
    if path.name == "runs.json":
        text = text.replace('{"id"', '\n{"id"')  # one run per line keeps git diffs small
    path.write_text(text, encoding="utf-8", newline="\n")


def sync(api, data=DATA, today=None, full=False):
    from garminconnect import GarminConnectConnectionError, GarminConnectTooManyRequestsError

    today = today or date.today()
    runs_file, details_dir = data / "runs.json", data / "runs"
    saved = json.loads(runs_file.read_text(encoding="utf-8")) if runs_file.exists() else {}
    fresh_start = not saved.get("runs") or saved.get("sample")
    old = [] if fresh_start else saved["runs"]

    since = "2000-01-01" if fresh_start or full else (today - timedelta(days=RECENT_DAYS)).isoformat()
    fetched = [convert_run(a) for a in api.get_activities_by_date(since, activitytype="running")]
    if (fresh_start or full) and not fetched:
        print("Garmin returned no runs; nothing changed.")
        return
    runs = {r["id"]: r for r in old if r["date"][:10] < since}
    runs.update({r["id"]: r for r in fetched})
    runs = sorted(runs.values(), key=lambda r: r["date"], reverse=True)

    if saved.get("sample"):
        for path in details_dir.glob("*.json"):
            path.unlink()

    have = {p.stem for p in details_dir.glob("*.json")}
    missing = [r for r in runs if str(r["id"]) not in have]
    for run in missing[:DETAILS_PER_SYNC]:
        try:
            details = api.get_activity_details(run["id"])
            splits = api.get_activity_splits(run["id"])
        except GarminConnectTooManyRequestsError:
            print("Garmin asked us to slow down; the rest follows next time.")
            break
        except GarminConnectConnectionError as error:
            print(f"Skipped details of run {run['id']}: {error}")
            continue
        write_json(details_dir / f"{run['id']}.json", convert_details(details, splits))

    for stem in have - {str(r["id"]) for r in runs}:
        (details_dir / f"{stem}.json").unlink()
    write_json(runs_file, {"runs": runs})
    left = sum(not (details_dir / f"{r['id']}.json").exists() for r in runs)
    print(f"{len(runs)} runs, {len({r['id'] for r in runs} - {r['id'] for r in old})} new, {left} still waiting for details.")


def login():
    from getpass import getpass

    from cryptography.fernet import Fernet
    from garminconnect import (
        Garmin,
        GarminConnectAuthenticationError,
        GarminConnectConnectionError,
        GarminConnectTooManyRequestsError,
    )

    email = input("Garmin email: ").strip()
    password = getpass("Garmin password: ", echo_char="*")
    if not email or not password:
        sys.exit("Email and password are both needed. Nothing was sent to Garmin.")
    if not password.isprintable():
        sys.exit("The password contains a stray key press, often from Ctrl+V. Type it, or paste with a right-click.")
    api = Garmin(email, password, prompt_mfa=lambda: input("Code Garmin sent you: ").strip())
    print("Logging in, this can take a minute...")
    try:
        api.login()
    except GarminConnectAuthenticationError as error:
        sys.exit(f"Garmin rejected the login: {error}")
    except GarminConnectTooManyRequestsError:
        sys.exit("Garmin is blocking logins from here for now. Wait an hour before trying again.")
    except GarminConnectConnectionError as error:
        sys.exit(f"Could not log in: {error}")
    if not KEY_FILE.exists():
        KEY_FILE.write_text(Fernet.generate_key().decode())
    key = KEY_FILE.read_text().strip()
    TOKEN_FILE.write_bytes(Fernet(key).encrypt(api.client.dumps().encode()))
    print("\nLogged in. Your password was not saved.")
    print("Add this as the GitHub secret GARMIN_TOKEN_KEY, and share it with nobody:\n")
    print(key)


def main():
    from cryptography.fernet import Fernet
    from garminconnect import Garmin

    key = os.environ.get("GARMIN_TOKEN_KEY") or (KEY_FILE.read_text() if KEY_FILE.exists() else "")
    if not key or not TOKEN_FILE.exists():
        sys.exit("Not logged in yet. Run: uv run sync.py login")
    box = Fernet(key.strip())
    before = box.decrypt(TOKEN_FILE.read_bytes())
    with tempfile.TemporaryDirectory() as folder:
        store = Path(folder) / "garmin_tokens.json"
        store.write_bytes(before)
        try:
            api = Garmin()
            api.login(str(store))
            sync(api, full=sys.argv[1:] == ["full"])
        finally:
            # Garmin may replace the login whenever it is used, so always keep the newest one.
            after = store.read_bytes()
            if json.loads(after) != json.loads(before):
                TOKEN_FILE.write_bytes(box.encrypt(after))


if __name__ == "__main__":
    login() if sys.argv[1:] == ["login"] else main()
