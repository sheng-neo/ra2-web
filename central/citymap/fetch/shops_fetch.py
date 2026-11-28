"""一次性抓取 R6 铺面招牌图层的原始快照，写进 data-raw/shops/。

来源（规格 §1.1；条款见 data-raw/landsd/TERMS.md 第 10 节）：
- 港府 CSDI FeatureServer 的 7 个名册（食环署食肆 / 食物 / 酒牌、金管局分行 / 柜员机、衞生署毒药销售商、民政总署旅馆），
  查询方式与 landsd_fetch.py 相同（EPSG:2326 的范围矩形、分页 f=geojson、全部字段）；
- Overture Maps places（与 overture_fetch.py 同一版本、同一范围、同一 pyarrow / S3 方法）。
本图层不含 OpenStreetMap 数据（places 主题不来自 OSM）。

用法（带 pyarrow 的 Python 3.11+ 环境，`python -I`）：
    python -I central/citymap/fetch/shops_fetch.py [--meta-dir DIR]
网络：走 HTTPS_PROXY，CA 用 /root/.ccr/ca-bundle.crt（云会话的代理；没有该文件时用系统信任链）。
--meta-dir：另把 7 个数据集的 CSDI 元数据 XML 存到仓库外的 DIR（核对条款用，不进仓库）。

产物（逐字节稳定）：
    csdi/<datasetId>.geojson.gz  —— 范围内的全部要素、全部字段，按 OBJECTID 排序；gzip mtime = 0
    overture/place.parquet       —— bbox 与范围交叠的行，按 id 排序；只留管线用到的列，snappy 压缩
    sources.json                 —— 每个文件的数据集、部门、查询地址、许可、条款、抓取日期、行数、字节数、sha256
管线（TS，stages/shops.ts）只读这些文件并逐个校验 sha256，不需要 Python、不联网。
"""

import gzip
import hashlib
import json
import os
import pathlib
import ssl
import sys
import time
import urllib.parse
import urllib.request

RELEASE = "2026-11-18.0"
FETCHED = "2026-11-28"
PORTAL = "https://portal.csdi.gov.hk"
CA = "/root/.ccr/ca-bundle.crt"
UA = "central-citymap-fetch/1.0"
# HK1980 Grid 的快照范围（与 landsd_fetch.py GRID_BBOX 相同）
GE0, GN0, GE1, GN1 = 833150, 814970, 835700, 816950
GRID_BBOX = {"west": GE0, "south": GN0, "east": GE1, "north": GN1, "crs": "EPSG:2326"}
# 渲染 / 数据范围（WGS84，与 overture_fetch.py 相同）
W, S, E, N = 114.1470, 22.2740, 114.1710, 22.2910
BBOX = {"west": W, "south": S, "east": E, "north": N, "crs": "EPSG:4326"}
CSDI_LICENSE = "CSDI-Terms"
CSDI_TERMS = "https://portal.csdi.gov.hk/csdi-webpage/doc/TNC"

OUT = pathlib.Path(__file__).resolve().parent.parent / "data-raw" / "shops"

# (数据集 id, 管线里的来源代号, 标题, 部门)
DATASETS = [
    ("fehd_rcd_1630036390312_58893", "fehd_rl", "Restaurant Licences", "Food and Environmental Hygiene Department"),
    ("fehd_rcd_1630036111498_75446", "fehd_fl", "Food Licences (except Restaurant Licences)", "Food and Environmental Hygiene Department"),
    ("fehd_rcd_1695972959083_79626", "fehd_ll", "Licensed Liquor Premises", "Food and Environmental Hygiene Department"),
    ("hkma_rcd_1703644450700_16953", "hkma_branch", "Information of Branches of Retail Banks", "Hong Kong Monetary Authority"),
    ("hkma_rcd_1703649275628_92556", "hkma_atm", "Information of Automated Teller Machines of Retail Banks", "Hong Kong Monetary Authority"),
    ("dh_rcd_1670482195182_20237", "dh_asp", "List of Authorized Sellers of Poisons (English Address Only)", "Department of Health"),
    ("had_rcd_1639475170528_37262", "had_hotel", "List of licensed hotels and guesthouses", "Home Affairs Department"),
]
# places 的列：管线只用这些（网站、电邮、社交帐号、电话一律不留）
PLACE_COLUMNS = ["id", "geometry", "bbox", "version", "sources", "names", "categories", "basic_category", "taxonomy",
                 "confidence", "addresses", "operating_status", "brand"]

CTX = ssl.create_default_context(cafile=CA) if os.path.exists(CA) else ssl.create_default_context()


def get(url, params=None):
    if params:
        url = url + "?" + urllib.parse.urlencode(params)
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, context=CTX, timeout=300) as r:
        return r.read()


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def fetch_csdi(meta_dir):
    files = []
    (OUT / "csdi").mkdir(parents=True, exist_ok=True)
    for did, code, title, dept in DATASETS:
        layer = f"{PORTAL}/server/rest/services/common/{did}/FeatureServer/0"
        info = json.loads(get(layer, {"f": "json"}))
        oid = next((f["name"] for f in info.get("fields", []) if f.get("type") == "esriFieldTypeOID"), "OBJECTID")
        q = {"where": "1=1",
             "geometry": json.dumps({"xmin": GE0, "ymin": GN0, "xmax": GE1, "ymax": GN1}, separators=(",", ":")),
             "geometryType": "esriGeometryEnvelope", "inSR": "2326", "outSR": "2326",
             "spatialRel": "esriSpatialRelIntersects"}
        count = json.loads(get(layer + "/query", {**q, "returnCountOnly": "true", "f": "json"}))["count"]
        feats, off, page = [], 0, 1000
        while off < count:
            d = json.loads(get(layer + "/query", {**q, "outFields": "*", "orderByFields": oid, "resultOffset": off,
                                                  "resultRecordCount": page, "f": "geojson"}))
            feats += d.get("features", [])
            off += page
            time.sleep(0.5)
        if len(feats) != count:
            raise SystemExit(f"{did}: 取到 {len(feats)} 条，服务说有 {count} 条")
        feats.sort(key=lambda f: f["properties"][oid])
        fc = {"type": "FeatureCollection", "crs": {"type": "name", "properties": {"name": "EPSG:2326"}}, "features": feats}
        data = gzip.compress(json.dumps(fc, ensure_ascii=False, separators=(",", ":")).encode(), 9, mtime=0)
        rel = f"csdi/{did}.geojson.gz"
        (OUT / rel).write_bytes(data)
        files.append({
            "file": rel, "id": did, "code": code, "title": title, "department": dept,
            "layer": f"csdi/{did}", "query": layer + "/query", "url": f"{PORTAL}/geoportal/?datasetId={did}",
            "filter": "envelope intersects (EPSG:2326)", "oidField": oid,
            "fields": [f["name"] for f in info.get("fields", [])],
            "licenses": [CSDI_LICENSE], "terms": CSDI_TERMS,
            "sha256": sha256(data), "bytes": len(data), "rows": len(feats), "fetched": FETCHED, "bbox": GRID_BBOX,
        })
        print(f"{did} {code}: rows={len(feats)} bytes={len(data)}", flush=True)
        if meta_dir:
            xml = get(f"{PORTAL}/geoportal/rest/metadata/item/{did}/xml")
            (pathlib.Path(meta_dir) / f"meta-{did}.xml").write_bytes(xml)
        time.sleep(1)
    return files


def fetch_places():
    import pyarrow as pa
    import pyarrow.compute as pc
    import pyarrow.dataset as ds
    import pyarrow.fs as pafs
    import pyarrow.parquet as pq

    pa.set_cpu_count(2)
    pa.set_io_thread_count(2)
    proxy = os.environ.get("HTTPS_PROXY") or os.environ.get("https_proxy")
    kw = {"tls_ca_file_path": CA} if os.path.exists(CA) else {}
    fs = pafs.S3FileSystem(anonymous=True, region="us-west-2", proxy_options=proxy, connect_timeout=30, request_timeout=300, **kw)
    s3 = f"overturemaps-us-west-2/release/{RELEASE}/theme=places/type=place/"
    dataset = ds.dataset(s3, filesystem=fs, format="parquet")
    cols = [c for c in PLACE_COLUMNS if c in dataset.schema.names]
    flt = ((pc.field("bbox", "xmin") < E) & (pc.field("bbox", "xmax") > W) &
           (pc.field("bbox", "ymin") < N) & (pc.field("bbox", "ymax") > S))
    tbl = dataset.to_table(filter=flt, columns=cols, batch_readahead=1, fragment_readahead=1)
    meta = tbl.schema.metadata
    tbl = tbl.sort_by("id").replace_schema_metadata(meta)
    (OUT / "overture").mkdir(parents=True, exist_ok=True)
    rel = "overture/place.parquet"
    pq.write_table(tbl, OUT / rel, compression="snappy", row_group_size=1 << 20)
    data = (OUT / rel).read_bytes()
    datasets = {}
    for row in tbl.column("sources").to_pylist():
        for s in row or []:
            if s.get("dataset"):
                datasets[s["dataset"]] = datasets.get(s["dataset"], 0) + 1
    print(f"place: rows={tbl.num_rows} bytes={len(data)} columns={cols} datasets={datasets}", flush=True)
    return {
        "file": rel, "id": f"overture-{RELEASE}/places", "code": "overture", "title": "Overture Maps Foundation, places theme",
        "layer": "places/place", "s3": f"s3://{s3}", "release": RELEASE,
        "licenses": ["CDLA-Permissive-2.0 (https://cdla.dev/permissive-2-0/)",
                     "Apache-2.0 (rows with sources[].dataset = Foursquare; never used as a name source)",
                     "CC0-1.0 (rows with sources[].dataset = AllThePlaces)"],
        "columns": cols, "sourceDatasets": dict(sorted(datasets.items())),
        "sha256": sha256(data), "bytes": len(data), "rows": tbl.num_rows, "filter": "bbox overlap", "fetched": FETCHED, "bbox": BBOX,
    }


def main() -> int:
    meta_dir = None
    if "--meta-dir" in sys.argv:
        meta_dir = sys.argv[sys.argv.index("--meta-dir") + 1]
        os.makedirs(meta_dir, exist_ok=True)
    OUT.mkdir(parents=True, exist_ok=True)
    files = fetch_csdi(meta_dir)
    files.append(fetch_places())
    sources = {
        "dataset": "R6 shop-sign layer: HKSAR Government lists via the CSDI Portal + Overture Maps Foundation places",
        "release": RELEASE,
        "attribution": [
            "Food and Environmental Hygiene Department, Hong Kong Monetary Authority, Department of Health and Home Affairs "
            "Department, HKSAR Government, via the CSDI Portal (CSDI Portal Terms and Conditions of Use; not relicensed)",
            "Overture Maps Foundation places (CDLA-Permissive-2.0, https://cdla.dev/permissive-2-0/)",
        ],
        "notes": ("CSDI: every feature intersecting the extent with every field, sorted by the object id, gzip mtime 0. "
                  "Overture places: rows whose bbox overlaps the extent, sorted by id, only the listed columns "
                  "(websites, emails, socials and phones are not kept). No OpenStreetMap data in this layer."),
        "files": files,
    }
    (OUT / "sources.json").write_text(json.dumps(sources, ensure_ascii=False, indent=2) + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
