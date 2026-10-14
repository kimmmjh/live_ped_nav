import json
from shapely import wkt
from shapely.geometry import mapping

INPUT_FILE = "seoul_ped_network.json"
OUTPUT_FILE = "ped_network_seodaemun.geojson"

TARGET_DISTRICT = "서대문구"

with open(INPUT_FILE, "r", encoding="utf-8") as f:
    data = json.load(f)

features = []

node_count = 0
link_count = 0

for item in data["DATA"]:

    # if item.get("sgg_nm") != TARGET_DISTRICT:
    #     continue

    node_type = item.get("node_type")

    # node_type = "NODE"
    if node_type == "NODE":

        geometry_text = item.get("node_wkt")

        if not geometry_text:
            continue

        geometry = wkt.loads(geometry_text)

        features.append(
            {
                "type": "Feature",
                "geometry": mapping(geometry),
                "properties": {
                    "feature_type": "NODE",
                    "node_id": item.get("node_id"),
                    "node_type_cd": item.get("node_type_cd"),
                    "sgg_nm": item.get("sgg_nm"),
                    "emd_nm": item.get("emd_nm"),
                    "crswk": item.get("crswk"),
                },
            }
        )

        node_count += 1

    # node_type = "LINK"
    elif node_type == "LINK":

        geometry_text = item.get("lnkg_wkt")

        if not geometry_text:
            continue

        geometry = wkt.loads(geometry_text)

        features.append(
            {
                "type": "Feature",
                "geometry": mapping(geometry),
                "properties": {
                    "feature_type": "LINK",
                    "lnkg_id": item.get("lnkg_id"),
                    "bgng_lnkg_id": item.get("bgng_lnkg_id"),
                    "end_lnkg_id": item.get("end_lnkg_id"),
                    "lnkg_len": item.get("lnkg_len"),
                    "lnkg_type_cd": item.get("lnkg_type_cd"),
                    "sgg_nm": item.get("sgg_nm"),
                    "emd_nm": item.get("emd_nm"),
                    "crswk": item.get("crswk"),
                    "park": item.get("park"),
                    "brg": item.get("brg"),
                    "tnl": item.get("tnl"),
                    "bldg": item.get("bldg"),
                    "sbwy_ntw": item.get("sbwy_ntw"),
                    "expn_car_rd": item.get("expn_car_rd"),
                },
            }
        )

        link_count += 1


geojson = {
    "type": "FeatureCollection",
    "features": features,
}


with open(OUTPUT_FILE, "w", encoding="utf-8") as f:
    json.dump(geojson, f, ensure_ascii=False)


print("Done")
print("District:", TARGET_DISTRICT)
print("NODE:", node_count)
print("LINK:", link_count)
print("Total features:", len(features))
