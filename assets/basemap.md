# 航班态势底图

`basemap.webp` 是供离线仿真使用的示意底图。边界沿用数据源的概化表示，城市灯光按建成区和道路密度模拟。底图不表示实时灯光、气象或空域信息，不可用于导航、签派或边界认定。

## 地理配准

- 采用 WGS 84 经纬度等距圆柱投影，中央经线以外不做额外变形。
- 画布为 4500 × 2500 像素，外沿为东经 65° 至 155°，北纬 8° 至 58°。
- 以左上角为原点，横向向东，纵向向南，每度 50 像素。
- 从经纬度映射到画布时使用 `x = (lon - 65) * 50` 和 `y = (58 - lat) * 50`。归一化坐标为 `u = (lon - 65) / 90` 和 `v = (58 - lat) / 50`。

## 数据及许可

地形和海深采用 NOAA National Centers for Environmental Information (2022), [ETOPO 2022 15 Arc-Second Global Relief Model](https://doi.org/10.25921/fd45-gt74) 的 [60 角秒地表高程格网](https://www.ngdc.noaa.gov/mgg/global/relief/ETOPO2022/data/60s/60s_surface_elev_gtif/ETOPO_2022_v1_60s_N90W180_surface.tif)，以多尺度坡向和高程着色。[数据说明与引用](https://www.ncei.noaa.gov/products/etopo-global-relief-model) 查阅于 2026 年 12 月 20 日。NOAA 公开提供该模型，明确禁止将其用于导航，不保证数据精度或完整性。此处的地形渲染为自行制作，未经 NOAA 审核或背书。

海岸、陆地、水系、行政区划、建成区和道路采用 [Natural Earth](https://www.naturalearthdata.com/) 的 1:10m [公有领域数据](https://www.naturalearthdata.com/about/terms-of-use/)。制图使用下列矢量图层。

- [Coastline](https://naturalearth.s3.amazonaws.com/10m_physical/ne_10m_coastline.zip) 和 [Land](https://naturalearth.s3.amazonaws.com/10m_physical/ne_10m_land.zip)
- [Lakes](https://naturalearth.s3.amazonaws.com/10m_physical/ne_10m_lakes.zip) 和 [Rivers & lake centerlines](https://naturalearth.s3.amazonaws.com/10m_physical/ne_10m_rivers_lake_centerlines.zip)
- [Admin 0](https://naturalearth.s3.amazonaws.com/10m_cultural/ne_10m_admin_0_boundary_lines_land.zip) 和 [Admin 1](https://naturalearth.s3.amazonaws.com/10m_cultural/ne_10m_admin_1_states_provinces_lines.zip)
- [Urban areas](https://naturalearth.s3.amazonaws.com/10m_cultural/ne_10m_urban_areas.zip) 和 [Roads](https://naturalearth.s3.amazonaws.com/10m_cultural/ne_10m_roads.zip)
