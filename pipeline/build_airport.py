"""Map the airport taxi graph and one illustrative turnaround from OSM ways.

The example is for an art viewer only. No flight numbers, timetables or live
positions are in this file. Regenerating on changed geometry requires checking
the joins and indices below against the new data.
"""

from pathlib import Path
import json
import math

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "web/public"
geo = json.loads((PUBLIC / "viewer_data.json").read_text())["geo"]
ways = json.loads((ROOT / ".cache/osm/airport_osm.json").read_text())


def project(pair):
    x, y = [v - c for v, c in zip(pair, geo["c0"])]
    vec = [1, x, y, x * x, x * y, y * y]
    return [round(sum(a * b for a, b in zip(vec, geo[k])), 2) for k in ("fx", "fy")]


def join(*segments):
    result = []
    for segment in segments:
        if result:
            assert result[-1] == segment[0], (result[-1], segment[0])
        result.extend(segment[bool(result) :])
    return result


def curve(a, b, c):
    return [
        [
            round(x * (1 - t) ** 2 + 2 * y * t * (1 - t) + z * t**2, 2)
            for x, y, z in zip(a, b, c)
        ]
        for t in (i / 16 for i in range(17))
    ]


ground = {
    w["id"]: list(map(project, w["pts"]))
    for w in ways
    if w["ae"] in ("taxiway", "runway", "parking_position") and len(w["pts"]) > 1
}
rwy, d, p, gate, link, l10, g, b, exit_b, turn_b, turn_g, turn_p, turn_l = (
    ground[k]
    for k in [
        1301959504,
        1296025166,
        1296025126,
        1296025148,
        1394860303,
        1296025175,
        1296025179,
        1296037664,
        1296025071,
        1301959506,
        1394860300,
        1394860301,
        1296025174,
    ]
)
# The only constructed curve is the final low-speed turn into the parking
# position, within the apron. Pushback reverses the same curve.
# The mapped line reaches the terminal. Stop with the nose clear of the
# jet bridge rather than driving the aircraft centre to the line endpoint.
stop = [round(a + (b - a) * 0.26, 2) for a, b in zip(*gate[-2:])]
gate_entry = join(curve(l10[16], l10[20], gate[0]), [gate[0], stop])
inbound = join(d, p[13:15], turn_l[::-1], link[::-1], l10[:17])
outbound = join(
    l10[16:31],
    turn_g[::-1],
    g[1:],
    turn_p[::-1],
    p[22:29],
    turn_b[20:9:-1],
    b[2::-1],
    exit_b[::-1],
)
assert rwy[6] == inbound[0] and rwy[3] == outbound[-1]
assert gate_entry[0] == outbound[0] == inbound[-1]
assert 90 < math.dist(gate_entry[0], gate_entry[-1]) < 210
for path in (rwy, inbound, outbound, gate_entry):
    for a, b in zip(path, path[1:]):
        assert 0 < math.dist(a, b) < 1200
data = {
    "runway": rwy,
    "taxiIn": inbound,
    "stand": gate_entry,
    "taxiOut": outbound,
    "paths": list(ground.values()),
}
(PUBLIC / "airport-paths.json").write_text(
    json.dumps(data, separators=(",", ":")) + "\n"
)
print(
    len(ground), "OSM paths;", len(inbound), len(gate_entry), len(outbound), "waypoints"
)
