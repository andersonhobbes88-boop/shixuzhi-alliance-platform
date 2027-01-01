# 失序之地万事屋联盟台 · 非敏感数据包

- 生成时间：2027-01-02T00:37:55+08:00
- 数据来源：product 正式库只读导出 + 本项目仓库内置配置
- 只读声明：未修改生产库、库存、订单、历史数据或任何业务配置
- 编码：CSV 均为 UTF-8（带 BOM，便于 Excel 直接打开）；JSON 为 UTF-8

## 文件清单

| 文件 | 行数 | 来源 | 说明 |
| --- | ---: | --- | --- |
| materials_catalog.csv | 630 | src/lib/catalog/market-list.json | 材料目录（630 条：原材料/半成品/附魔石/神器） |
| material_prices.csv | 135 | product.material_prices | 原材料当前价格表（5 材料系 × 27 档） |
| artifact_prices.csv | 83 | product.artifact_prices | 神器 T4~T8 价格与归档状态 |
| artifact_materials.csv | 73 | product.artifact_materials | 神器配方键与材料原名映射 |
| material_markups.csv | 14 | product.material_markups | 半成品加成系数覆盖（后台可调） |
| goods_items.csv | 1413 | product.goods_items（剔除 icon_url） | 物品库全量非敏感字段（图标仅标记有无） |
| equipment.csv | 160 | product.equipment + src/lib/catalog/names.json（剔除 image_url） | 装备库与配方原料字段 |
| equipment_recipes.csv | 160 | product.equipment + src/lib/catalog/wangdi.json + artifact-names.json | 装备制造配方与单件材料/神器消耗比例 |
| wangdi_craft_fees.csv | 3780 | src/lib/catalog/wangdi.json | 望帝第五版各装备各档加工费与可制造标记 |
| semi_finished_processing.csv | 110 | src/lib/catalog/processing.ts | 半成品加工参数（pct/fee） |
| semi_finished_formulas.csv | 135 | src/lib/calc/semi-finished.ts + product.material_markups | 半成品递推公式与原料/引用系数、生效除数 |
| wangdi_crafting.json | - | src/lib/catalog/wangdi.json + processing.ts | 望帝档位参数完整 JSON |
| market_latest.csv | 1450 | product.market_items | 全道具行情最新快照（只读） |
| market_quotes.csv | 1793 | product.market_quotes + market_items（只读） | 全道具行情历史明细（只读） |
| price_field_descriptions.csv | 104 | 仓库代码 + product 表结构 | 全部价格/配方/货币字段说明 |
| member_levels.csv | 4 | product.member_levels | 会员等级加成率与信用额度 |
| currency_config.json | - | product.member_levels / product.app_settings + src/lib/calc / src/lib/data | 积分/银币换算相关配置与说明（未发现独立积分配置） |

## 关键说明

- **材料库**：`materials_catalog.csv`（目录 630 条）、`material_prices.csv`（原材料价）、`artifact_prices.csv`（神器 T4~T8）、`artifact_materials.csv`（配方键↔材料原名）、`material_markups.csv`（半成品加成系数）。
- **物品库**：`goods_items.csv`（1413 条）；图标 base64 已剔除，仅保留 `has_icon`。
- **装备库**：`equipment.csv`（160 条）；图片 base64 已剔除，仅保留 `has_image`；`game_name` 由 `names.json` 映射。
- **制造配方与消耗比例**：`equipment_recipes.csv`（材料 1/2 与神器数量、总消耗、可读配方）、`wangdi_craft_fees.csv`（望帝档位加工费）、`semi_finished_processing.csv` / `semi_finished_formulas.csv`（半成品加工参数与递推比例）、`wangdi_crafting.json`。
- **价格字段说明**：`price_field_descriptions.csv`，逐字段列出含义、单位、来源与口径。
- **积分/银币换算**：`currency_config.json`。当前仓库与正式库未发现独立「积分」字段或积分兑换银币配置；已导出银币相关配置：会员等级加成率/信用额度、利润率、回收比例、黑市配置、3% 互转服务费、3% 推广奖励、折扣率换算公式。
- **行情**：`market_latest.csv`（1450 条最新）与 `market_quotes.csv`（1793 条历史），只读快照，不代表自动调价。

## 隐私排除

不包含：账号/密码/密码哈希/敏感密码、API 密钥/Token/连接串/环境变量、会员与客户个人信息/余额流水/订单/库存/回收单、通知配置、图片 base64 本体。

## 下载位置

本目录位于站点静态目录 `public/downloads/wanshi-union-data-20270102/`，可通过站点访问 `/downloads/wanshi-union-data-20270102/`；同目录压缩包为 `wanshi-union-data-20270102.zip`。
