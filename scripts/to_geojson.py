import json
from shapely import wkt
from shapely.geometry import mapping

INPUT_FILE = "seoul_ped_network.json"
OUTPUT_FILE = "seoul_ped_network.geojson"

with open(INPUT_FILE, "r", encoding="utf-8") as f:
    data = json.load(f)

features = []

for item in data["DATA"]:

    # LINK만 사용
    if item.get("node_type") != "LINK":
        continue

    geometry_text = item.get("lnkg_wkt")

    if not geometry_text:
        continue

    geometry = wkt.loads(geometry_text)

    feature = {
        "type": "Feature",
        "geometry": mapping(geometry),
        "properties": {
            "lnkg_id": item.get("lnkg_id"),
            "bgng_lnkg_id": item.get("bgng_lnkg_id"),
            "end_lnkg_id": item.get("end_lnkg_id"),
            "lnkg_len": item.get("lnkg_len"),
            "sgg_nm": item.get("sgg_nm"),
            "emd_nm": item.get("emd_nm"),
            "crswk": item.get("crswk"),
            "park": item.get("park"),
            "brg": item.get("brg"),
            "tnl": item.get("tnl"),
        },
    }

    features.append(feature)

geojson = {"type": "FeatureCollection", "features": features}

with open(OUTPUT_FILE, "w", encoding="utf-8") as f:
    json.dump(geojson, f, ensure_ascii=False)

print("Done")
print("LINK:", len(features))
