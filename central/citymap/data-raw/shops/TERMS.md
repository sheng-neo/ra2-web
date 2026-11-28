# data-raw/shops/ 的使用条款

本目录是 R6 铺面招牌图层的原始快照（`fetch/shops_fetch.py` 写）：

- `csdi/*.geojson.gz`：港府 7 个名册（食环署食肆 / 食物 / 酒牌、金管局分行与柜员机、衞生署毒药销售商、民政总署旅馆），经 CSDI 取得，
  适用 CSDI Portal Terms and Conditions of Use——不是开放许可，不可再许可；
- `overture/place.parquet`：Overture Maps Foundation places（release 2026-11-18.0），CDLA-Permissive-2.0
  （<https://cdla.dev/permissive-2-0/>）；其中 Foursquare 的行是 Apache-2.0（管线从不取它们的名称），AllThePlaces 的行是 CC0-1.0。
  不含 OpenStreetMap 数据。

条款原文的逐字引文、每个数据集的元数据、我们的署名与未能核对的条款，都在 [`../landsd/TERMS.md`](../landsd/TERMS.md) **第 10 节**（及第 1、6 节）。
