"""Compile named streets on the exact (1/16 px) road grid used by the atlas.

Called by build_data.py, or run alone to refresh just streets. The search
index and projected paths are written together and share the same name keys.
"""

from collections import Counter, defaultdict
import json
from pathlib import Path
import re

import osmium
from shapely import MultiLineString, Point, STRtree, line_merge, get_parts
from proj import compute_meta, ll_to_px

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "web/public"
CACHE = ROOT / ".cache"
RANK = {
    "motorway": 0,
    "trunk": 0,
    "primary": 1,
    "secondary": 2,
    "tertiary": 3,
    "residential": 4,
    "unclassified": 4,
    "living_street": 4,
}
SKIP = {
    "brts route",
    "brts station",
    "for bus only",
    "road",
    "underpass",
    "flyover",
    "bridge",
    "jogg",
    "cycle path",
    "pedestrian path",
    "garden enterance",
    "service road",
    "walkway",
    "main",
    "common way",
    "side road",
    "way to papershop",
    "auto drop off",
    "cul-de-sac",
    "approach road",
    "approch road",
    "walking and jogging track",
    "broken bridge",
    "ramapir no tekro brts station",
    "naroda gam bus station",
}
# Exact matches only. A substring such as "Gandhi Road" can be part of
# another name, e.g. "Kasturba Gandhi Road".
GU = {
    "Ashram Road": "આશ્રમ રોડ",
    "CG Road": "સી.જી. રોડ",
    "C.G. Road": "સી.જી. રોડ",
    "Chimanlal Girdharlal Road": "સી.જી. રોડ",
    "Sarkhej Gandhinagar Highway": "એસ.જી. હાઇવે",
    "SG Highway": "એસ.જી. હાઇવે",
    "Relief Road": "રિલીફ રોડ",
    "Gandhi Road": "ગાંધી રોડ",
    "Sardar Patel Ring Road": "એસ.પી. રિંગ રોડ",
    "132 Feet Ring Road": "૧૩૨ ફૂટ રિંગ રોડ",
    "120 Feet Ring Road": "૧૨૦ ફૂટ રિંગ રોડ",
    "Sabarmati Riverfront": "સાબરમતી રિવરફ્રન્ટ",
    "Sindhu Bhavan Road": "સિંધુ ભવન રોડ",
    "Drive In Road": "ડ્રાઇવ-ઇન રોડ",
    "Judges Bungalow Road": "જજીસ બંગલો રોડ",
    "University Road": "યુનિવર્સિટી રોડ",
    "Ellis Bridge": "એલિસ બ્રિજ",
    "Nehru Bridge": "નેહરુ બ્રિજ",
    "Gandhi Bridge": "ગાંધી બ્રિજ",
    "Sardar Bridge": "સરદાર બ્રિજ",
    "Subhash Bridge": "સુભાષ બ્રિજ",
    "Naroda Road": "નરોડા રોડ",
    "Kalupur": "કાલુપુર",
    "Kankaria Road": "કાંકરિયા રોડ",
    "Maninagar": "મણિનગર",
    "Swami Vivekananda Bridge": "સ્વામી વિવેકાનંદ બ્રિજ",
    "Old Ellis Bridge": "જૂનો એલિસ બ્રિજ",
    "Sarkhej-Gandhinagar Highway": "સરખેજ-ગાંધીનગર હાઇવે",
    "Gandhinagar-Sarkhej Highway": "ગાંધીનગર-સરખેજ હાઇવે",
    "Gandhinagar-Ahmedabad Highway": "ગાંધીનગર-અમદાવાદ હાઇવે",
    "132 Ft. Ring Road": "૧૩૨ ફૂટ રિંગ રોડ",
    "120 Feet Circular Road": "૧૨૦ ફૂટ સર્ક્યુલર રોડ",
    "Sardar Patel Ring Road Flyover": "સરદાર પટેલ રિંગ રોડ ફ્લાયઓવર",
    "Sardar Patel Ring Road Underpass": "સરદાર પટેલ રિંગ રોડ અંડરપાસ",
    "Sardar Patel Stadium Road": "સરદાર પટેલ સ્ટેડિયમ રોડ",
    "Dr. Vikram Sarabhai Flyover": "ડૉ. વિક્રમ સારાભાઈ ફ્લાયઓવર",
    "Dr. Vikram Sarabhai Road": "ડૉ. વિક્રમ સારાભાઈ રોડ",
    "Pujya Ravishankar Maharaj Flyover": "પૂજ્ય રવિશંકર મહારાજ ફ્લાયઓવર",
    "Doctor Ambedkar Flyover": "ડૉ. આંબેડકર ફ્લાયઓવર",
    "Dr. Ambedkar Road": "ડૉ. આંબેડકર રોડ",
    "Surendra Mangaldas Road": "સુરેન્દ્ર મંગળદાસ રોડ",
    "Netaji Subhash Chandra Road": "નેતાજી સુભાષચંદ્ર રોડ",
    "Kasturba Gandhi Road": "કસ્તુરબા ગાંધી રોડ",
    "Lal Bahadur Shastri Road": "લાલ બહાદુર શાસ્ત્રી રોડ",
    "Lal Bahadur Shastri Marg": "લાલ બહાદુર શાસ્ત્રી માર્ગ",
    "Sabarmati Riverfront Road": "સાબરમતી રિવરફ્રન્ટ રોડ",
    "Sabarmati Riverfront Promenade": "સાબરમતી રિવરફ્રન્ટ પ્રોમેનેડ",
    "Pramukhswami Maharaj Riverfront Road": "પ્રમુખસ્વામી મહારાજ રિવરફ્રન્ટ રોડ",
    "Atal Pedestrian Bridge": "અટલ પદયાત્રી પુલ",
    "Kankaria Lake Front Walkway": "કાંકરિયા તળાવ વૉકવે",
    "High Court Road": "હાઇકોર્ટ રોડ",
    "Drive-in Road": "ડ્રાઇવ-ઇન રોડ",
    "Judges Bunglow Road": "જજીસ બંગલો રોડ",
    "Kavi Nanalal Marg": "કવિ નાનાલાલ માર્ગ",
    "Airport Road": "એરપોર્ટ રોડ",
    "Domestic Airport Road": "ડોમેસ્ટિક એરપોર્ટ રોડ",
    "GIFT City Road": "ગિફ્ટ સિટી રોડ",
    "GIFT City Bridge": "ગિફ્ટ સિટી બ્રિજ",
    "Gota Road": "ગોતા રોડ",
    "Khokhra Road": "ખોખરા રોડ",
    "Rakhial Road": "રખિયાલ રોડ",
    "Nava Naroda Road": "નવા નરોડા રોડ",
    "Narol Sarkhej Road": "નારોલ સરખેજ રોડ",
    "Ranip Gam Road": "રાણીપ ગામ રોડ",
    "Science City Road": "સાયન્સ સિટી રોડ",
    "New Science City Road": "નવો સાયન્સ સિટી રોડ",
    "Narol Circle": "નારોલ સર્કલ",
    "Thaltej Road": "થલતેજ રોડ",
    "Thaltej Underpass": "થલતેજ અંડરપાસ",
    "Sola Road": "સોલા રોડ",
    "Sargam Marg": "સરગમ માર્ગ",
    "Odhav Road": "ઓઢવ રોડ",
    "Corporate Road": "કોર્પોરેટ રોડ",
    "Ramdevnagar Road": "રામદેવનગર રોડ",
    "Bopal-Ghuma Road": "બોપલ-ઘુમા રોડ",
    "Ambli Bopal Road": "આંબલી બોપલ રોડ",
    "Motera Stadium Road": "મોટેરા સ્ટેડિયમ રોડ",
    "Prahlad Nagar Road": "પ્રહલાદ નગર રોડ",
    "Satellite Road": "સેટેલાઇટ રોડ",
    "Gulbai Tekra Road": "ગુલબાઈ ટેકરા રોડ",
    "Jamalpur Road": "જમાલપુર રોડ",
    "RTO Road": "આરટીઓ રોડ",
    "Kalupur Overbridge": "કાલુપુર ઓવરબ્રિજ",
    "IIM Overbridge": "આઈઆઈએમ ઓવરબ્રિજ",
    "Shivranjani Flyover": "શિવરંજની ફ્લાયઓવર",
    "Darpan Circle": "દર્પણ સર્કલ",
    "Commerce College Road": "કોમર્સ કૉલેજ રોડ",
    "Jagatpur Road": "જગતપુર રોડ",
    "Godrej Garden City Road": "ગોદરેજ ગાર્ડન સિટી રોડ",
    "Gheekanta Road": "ઘીકાંટા રોડ",
    "Swaminarayan Road": "સ્વામિનારાયણ રોડ",
    "Ahmedabad–Dholera Expressway": "અમદાવાદ-ધોલેરા એક્સપ્રેસવે",
    "Ahmedabad Vadodara Expressway": "અમદાવાદ વડોદરા એક્સપ્રેસવે",
    "Dudheshwar Road": "દૂધેશ્વર રોડ",
    "Riverfront Road": "રિવરફ્રન્ટ રોડ",
    "Vishala Bridge": "વિશાલા બ્રિજ",
    "Asarwa Road": "અસારવા રોડ",
    "Airport Circle": "એરપોર્ટ સર્કલ",
    "RTO Circle": "આરટીઓ સર્કલ",
    "Ambawadi Circle": "આંબાવાડી સર્કલ",
    "Akhbarnagar Circle": "અખબારનગર સર્કલ",
    "Adalaj Circle": "અડાલજ સર્કલ",
    "CIMS Circle": "સિમ્સ સર્કલ",
    "Commerce Six Roads Circle": "કોમર્સ છ રસ્તા સર્કલ",
    "Koba Circle": "કોબા સર્કલ",
    "Dudheshwar Circle": "દૂધેશ્વર સર્કલ",
    "Bhat Circle": "ભાટ સર્કલ",
    "Darpan Circle / Crossroads": "દર્પણ સર્કલ / ચાર રસ્તા",
    "Law Garden Circle": "લૉ ગાર્ડન સર્કલ",
    "Law Garden Road": "લૉ ગાર્ડન રોડ",
    "Nehrunagar Circle": "નેહરુનગર સર્કલ",
    "Naroda Patia Circle": "નરોડા પાટિયા સર્કલ",
    "Subhash Bridge Circle": "સુભાષ બ્રિજ સર્કલ",
    "Tapovan Circle": "તપોવન સર્કલ",
    "Vaishnodevi Circle": "વૈષ્ણોદેવી સર્કલ",
    "Vaishnodevi Overbridge": "વૈષ્ણોદેવી ઓવરબ્રિજ",
    "Income Tax Flyover": "ઇન્કમ ટેક્સ ફ્લાયઓવર",
    "Income Tax Underpass": "ઇન્કમ ટેક્સ અંડરપાસ",
    "Indira Bridge": "ઇન્દિરા બ્રિજ",
    "Ellis Flyover": "એલિસ ફ્લાયઓવર",
    "Shahibaug Flyover": "શાહીબાગ ફ્લાયઓવર",
    "Anjali Flyover": "અંજલિ ફ્લાયઓવર",
    "ISKCON Flyover": "ઇસ્કોન ફ્લાયઓવર",
    "Pakwan Flyover": "પકવાન ફ્લાયઓવર",
    "Paldi Underpass": "પાલડી અંડરપાસ",
    "Parimal Underpass": "પરિમલ અંડરપાસ",
    "Parimal Cross Roads": "પરિમલ ચાર રસ્તા",
    "Shah Alam Road": "શાહ આલમ રોડ",
    "Tankshal Road": "ટંકશાળ રોડ",
    "Manek Chowk": "માણેક ચોક",
    "Sola Overbridge": "સોલા ઓવરબ્રિજ",
    "Science City Flyover": "સાયન્સ સિટી ફ્લાયઓવર",
    "Usmanpura Underpass": "ઉસ્માનપુરા અંડરપાસ",
    "Sola Gam Road": "સોલા ગામ રોડ",
    "Gujarat Vidyapith Road": "ગુજરાત વિદ્યાપીઠ રોડ",
    "Dr. Jivraj Mehta Road": "ડૉ. જીવરાજ મહેતા રોડ",
    "Swaminarayan Mandir Road": "સ્વામિનારાયણ મંદિર રોડ",
    "Swami Vivekananda Road": "સ્વામી વિવેકાનંદ રોડ",
    "Orchid Valley Road": "ઓરચીડ વેલી રોડ",
    "100 Feet Road": "૧૦૦ ફૂટ રોડ",
}
ALIASES = {
    "Chimanlal Girdharlal Road": ["CG Road", "C G Rd", "ચીમનલાલ ગિરધરલાલ રોડ"],
    "Sarkhej-Gandhinagar Highway": ["SG Highway", "SG Road", "SG Hwy", "એસ.જી. હાઇવે"],
    "Sardar Patel Ring Road": ["SP Ring Road", "સરદાર પટેલ રિંગ રોડ"],
    "Sindhu Bhavan Road": ["SBR", "Sindhubhavan Road"],
    "132 Ft. Ring Road": ["132 Feet Ring Road"],
    "120 Feet Ring Road": ["120 Ft Ring Road"],
    "Swami Vivekananda Bridge": ["Ellis Bridge", "એલિસ બ્રિજ"],
    "Judges Bunglow Road": ["Judges Bungalow Road"],
    "Atal Pedestrian Bridge": ["Atal Bridge", "Atal Footbridge"],
}
STANDARD = {s.casefold(): s for s in GU}
STANDARD.update(
    {
        "ahmadabad vadodara expressway": "Ahmedabad Vadodara Expressway",
        "sabarmati river front road": "Sabarmati Riverfront Road",
        "sindhubhavan road": "Sindhu Bhavan Road",
        "ઓરચીડ વેલી રોડ": "Orchid Valley Road",
        "gujrat vidhyapeeth road": "Gujarat Vidyapith Road",
        "100 feet rd": "100 Feet Road",
        "100 ft. road": "100 Feet Road",
        "commerce six road cricle": "Commerce Six Roads Circle",
        "dr. ambedkar flyover": "Doctor Ambedkar Flyover",
        "lal bahadur shashtri road": "Lal Bahadur Shastri Road",
        "narol-sarkhej road": "Narol Sarkhej Road",
        "s p ring road underpass": "Sardar Patel Ring Road Underpass",
        "saminarayan mandir road": "Swaminarayan Mandir Road",
        "vishal tower entarance path": "Vishal Tower Entrance Path",
        "heena park sosciety": "Heena Park Society",
        "anil strach mill road": "Anil Starch Mill Road",
        "new acad bloak road": "New Acad Block Road",
        "workers road steet": "Workers Road Street",
        "sarari vasahat pedestrain path": "Sarkari Vasahat Pedestrian Path",
    }
)


class Names(osmium.SimpleHandler):
    def __init__(self, ids):
        super().__init__()
        self.ids = ids
        self.table = {}

    def way(self, way):
        if way.id not in self.ids:
            return
        tags = {
            k: v
            for k, v in way.tags
            if k
            in {"name:en", "ref", "alt_name", "official_name", "short_name", "loc_name"}
        }
        if tags:
            self.table[way.id] = tags


def refs(value):
    """Normalise compound OSM references such as NH48;64."""
    out = []
    kind = ""
    for piece in value.split(";"):
        m = re.fullmatch(r"(NH|SH|NE)?[ -]*(\d+[A-Z]?)", piece.strip().upper())
        if not m:
            continue
        kind = m[1] or kind
        if kind:
            out.append(kind + " " + m[2])
    return out


def point(meta, p, bridge):
    return tuple(round(v * 16) for v in ll_to_px(meta, *p, 1.8 if bridge else 0))


def inside(p):
    return -16384 * 16 < p[0] < 49152 * 16 and -8192 * 16 < p[1] < 24576 * 16


def paths(meta, r):
    run = []
    for p in r["pts"]:
        xy = point(meta, p, r["bridge"])
        if inside(xy):
            if not run or run[-1] != xy:
                run.append(xy)
        else:
            if len(run) > 1:
                yield run
            run = []
    if len(run) > 1:
        yield run


def write(path, obj):
    path.write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":")))


def platform_index():
    # Stations in the median are drawn above the street. Reserve room for
    # them before choosing a text anchor. The transit layer is optional.
    path = PUBLIC / "bus-stops.json"
    if not path.exists():
        return STRtree([])
    stops = json.loads(path.read_text())["stops"]
    return STRtree(
        [Point(x * 16, y * 16) for name, x, y in stops if "BRT" in name.upper()]
    )


def compile_streets(meta):
    roads = json.loads((CACHE / "osm/roads.json").read_text())
    tags = Names({r["id"] for r in roads})
    tags.apply_file(str(CACHE / "western-zone-latest.osm.pbf"))
    labels, index, runs = [], [], []
    stations = platform_index()
    by_name = defaultdict(list)
    alt = defaultdict(set)
    gu = defaultdict(Counter)
    for r in roads:
        extra = tags.table.get(r["id"], {})
        ref = refs(extra.get("ref", ""))
        original = r.get("name", "")
        name = " ".join(
            (
                extra.get("name:en")
                or original
                or extra.get("official_name")
                or r["gu"]
            ).split()
        )
        if len(name) < 2 or name.casefold() in SKIP:
            name = " / ".join(ref)
        if not name:
            continue
        if re.fullmatch(r"NH\d+[a-zA-Z]?", name):
            name = " / ".join(refs(name))
        name = STANDARD.get(name.casefold(), name)
        if name.isupper() and len(name) > 6 and not re.match(r"^(NH|SH|NE) ", name):
            name = name.title()
        key = name.casefold()
        for points in paths(meta, r):
            by_name[key].append((name, r["hw"], points))
        if r["gu"]:
            gu[key][r["gu"]] += 1
        if original and original != name and original.casefold() not in SKIP:
            alt[key].add(original)
        for tag in ("alt_name", "official_name", "loc_name", "short_name"):
            alt[key].update(
                s.strip() for s in extra.get(tag, "").split(";") if s.strip()
            )
        alt[key].update(ref)
    for key, ways in sorted(by_name.items()):
        name = Counter(w[0] for w in ways).most_common(1)[0][0]
        own_gu = gu[key].most_common(1)
        local = own_gu[0][0] if own_gu else GU.get(name, "")
        if m := re.fullmatch("Lane (\\d+)", name):
            local = "શેરી " + m[1]
        highways = defaultdict(list)
        for _, kind, path in ways:
            highways[kind].append(path)
        longest = 0
        # Join only connected fragments. Never interpolate between different
        # carriageways, bridge elevations or unrelated streets with the same name.
        for hw, lines in highways.items():
            rank = RANK.get(hw, 5)
            for line in get_parts(line_merge(MultiLineString(lines))):
                flat = [int(n) for xy in line.coords for n in xy]
                run = [len(labels), rank, flat]
                near = stations.query(line, predicate="dwithin", distance=16 * 16)
                if len(near):
                    run.append(
                        sorted(
                            {
                                round(line.project(stations.geometries[i]) / 16)
                                for i in near
                            }
                        )
                    )
                runs.append(run)
                if line.length > longest:
                    longest = line.length
                    p = line.interpolate(0.5, normalized=True)
                    anchor = [round(p.x / 16, 4), round(p.y / 16, 4)]
                    selected = hw
        labels.append([name, local])
        aliases = sorted((alt[key] | set(ALIASES.get(name, []))) - {name, local})
        index.append(
            [
                name,
                local,
                RANK.get(selected, 5),
                *anchor,
                selected,
                aliases,
                len(labels) - 1,
            ]
        )
    runs.sort(key=lambda r: (r[1], -len(r[2])))
    print(
        "Names",
        len(labels),
        "Gujarati",
        sum(bool(n[1]) for n in labels),
        "ways",
        sum(map(len, by_name.values())),
        "connected paths",
        len(runs),
        "segments",
        sum(len(r[2]) // 2 - 1 for r in runs),
    )
    return index, {"names": labels, "runs": runs}


if __name__ == "__main__":
    path = PUBLIC / "search_data.json"
    search = json.loads(path.read_text())
    search["streets"], geometry = compile_streets(compute_meta())
    write(PUBLIC / "streets.json", geometry)
    write(path, search)
