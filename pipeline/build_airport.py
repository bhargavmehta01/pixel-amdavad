"""Export mapped OSM centre lines for matching successive ground reports."""

from pathlib import Path
import json

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "web/public"
geo = json.loads((PUBLIC / "viewer_data.json").read_text())["geo"]
ways = json.loads((ROOT / ".cache/osm/airport_osm.json").read_text())


def project(pair):
    x, y = [v - c for v, c in zip(pair, geo["c0"])]
    vec = [1, x, y, x * x, x * y, y * y]
    return [round(sum(a * b for a, b in zip(vec, geo[k])), 2) for k in ("fx", "fy")]


ground = {
    w["id"]: list(map(project, w["pts"]))
    for w in ways
    if w["ae"] in ("taxiway", "runway", "parking_position") and len(w["pts"]) > 1
}
if not ground:
    raise ValueError("Missing airport paths")
(PUBLIC / "airport-paths.json").write_text(
    json.dumps({"paths":list(ground.values())}, separators=(",", ":")) + "\n"
)
print(len(ground), "OSM paths")
