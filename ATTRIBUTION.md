# Attribution & Credits

- **Map Geometry & Places:** © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors (ODbL), extracted from [Geofabrik](https://download.geofabrik.de/asia/india/western-zone.html) Western India `.osm.pbf`.
- **Additional building geometry:** [Overture Maps Foundation](https://overturemaps.org/), buildings theme, release 2026-11-18.0. See [Overture attribution](https://docs.overturemaps.org/attribution/) for contributing sources. The derived geometry is shared under [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/).
- **Building heights** adapted from [Google Open Buildings 2.5D Temporal Dataset v1](https://developers.google.com/earth-engine/datasets/catalog/GOOGLE_Research_open-buildings-temporal_v1) by Sirko et al. under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Contains modified Copernicus Sentinel data (2023). The pipeline averages and calibrates height estimates for mapped footprints in Ahmedabad.
- **Landmark illustrations** use original Canvas drawings. [Gujarat Tourism](https://gujarattourism.com/central-zone/ahmedabad/atal-bridge.html) describes the Atal Bridge widths. The [Kalupur temple](https://heritage.ahmedabadcity.gov.in/details/113/heritage_site/morning-walk/en) and [Sarkhej Roza](https://www.sarkhejroza.org/religious_realm.html) drawings use mapped building outlines. Details such as the symbolic dish at SAC and pavilions at the Dutch cemetery are illustrative. Selected coordinate references are in [the catalogue](pipeline/amdavad_catalog.py).
- **Viewer, Metro and aircraft rendering:** Includes MIT-licensed code adapted from [Pixel Chennai](https://pixelchennai.com/) by [@rcdexta](https://x.com/rcdexta) ([github.com/rcdexta/pixelchennai](https://github.com/rcdexta/pixelchennai), MIT License), itself inspired by [Isometric Cities](https://isometriccities.com/).
- **Amdavad Heritage & Food Companion Inspiration:** Inspired by [I Amdavad](https://www.iamdavad.com/) — check out their deep editorial guide to Ahmedabad's UNESCO Old City, pols, and food culture.
- **Deep-Zoom Viewer:** [OpenSeadragon](https://openseadragon.github.io/) 4.1.0 ([BSD license](web/public/vendor/OpenSeadragon-LICENSE.txt)).
- **Typography:** Fraunces, DM Sans, and Noto Sans Gujarati via Google Fonts.

## Streets and public transport

Street geometry, names and road references, bus corridor geometry, rail lines and stations, runway, taxiway and parking geometry come from © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright). The derived OSM data in [web/public](web/public) is available under [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). The project adds search aliases and selected Gujarati translations.

Ahmedabad Municipal Transport Services and Ahmedabad Janmarg Limited supply the underlying [Amdavad ONE](https://amdavadone.in/amts/bus-tracking) timetable and tracker data. [reclaim.city](https://api.reclaim.city/docs/) compiles the unofficial GTFS and real-time feeds used for route identities, stop lists, route matching and vehicle reports. Its [feed catalogue](https://maps.reclaim.city/gtfs/feeds.json) lists no source licence for `ahmedabad` (`source.licence` is `null`). No separate open licence for the vehicle reports is specified in the API documentation. Check with the providers before reusing those records.

## Aircraft reports

The [aircraft endpoint](https://amdavad.mehtaghar.com/api/flights) identifies the provider of each position in `answer.ac[].source`. The repository's MIT code licence does not cover third-party observations.

- **[FlyItalyADSB](https://flyitalyadsb.com/)** supplies flight positions for the AMD region under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). We filter, project and interpolate observations. The adapted flight records with source `FlyItalyADSB` carry the same licence.
- **[adsb.lol](https://www.adsb.lol/)** is the keyless fallback. Its flight observations and the derived records marked `adsb.lol` above are available under [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). The [keyless API](https://www.adsb.lol/docs/open-data/free-adsb-api) allows 500 requests per IP per day. The Worker caps attempts at 487 per UTC day across visitors. Coverage can be incomplete.
- **[adsb.fi](https://adsb.fi/)** is disabled by default (`DISABLE_ADSB_FI=1`) after an HTTP 403 during production verification. Its [API terms](https://github.com/adsbfi/opendata/blob/main/README.md#terms) limit use to personal, non-commercial projects, require credit and a homepage link, prohibit licensing, selling, renting or leasing the data or service, and provide no warranty. They do not expressly address redistribution through a public Worker. No additional rights to these records are granted here.

The separate [AvioADSB regional map](https://avioadsb.org/flight-tracker-widget) is the provider's credited embed. It is loaded on request under its [widget terms](https://avioadsb.org/terms). No aircraft are extracted from it. Links to the airport, FlightAware and Flightradar24 open their respective websites.

The optional `readsb` source is an operator-supplied receiver. The operator needs permission to display that data. Its licence is independent of the public data services above.
