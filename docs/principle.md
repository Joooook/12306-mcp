# 12306-MCP 查询原理与示例

[架构图](./architecture.md) · [工具参数与返回码](./tools.md) · [1.0 迁移指南](./migration.md)

## 启动与按需加载

服务启动、MCP 握手、列出工具和资源、调用 `get-current-date` 均无需访问 12306。首次需要某项数据时才发起请求，并发调用共享加载中的 Promise。加载失败后，下次使用时重试。

| 缓存 | 首次触发 | 来源 |
| --- | --- | --- |
| 车站索引 | 车站工具、车站资源或余票查询 | 从 12306 首页定位并解析车站名称脚本 |
| 直达查询地址 | 直达余票查询 | 从 `/otn/leftTicket/init` 提取 `CLeftTicketUrl` |
| 中转查询地址 | 中转余票查询 | 从 `/otn/lcQuery/init` 提取 `lc_search_url` |
| 会话 Cookie（10 分钟） | 直达、中转或经停站查询 | 从 `/otn/leftTicket/init` 提取 `Set-Cookie` |

各项缓存彼此独立。余票请求未得到响应时，服务会使对应地址失效，供下次查询重新加载。会话 Cookie 在有效期内复用，并发查询共享同一次初始化请求；若上游返回非 JSON 页面（如 Cookie 过期重定向），服务会失效旧 Cookie 并自动刷新重试一次。经停站查询直接搜索车次，不依赖车站索引或余票查询地址。

## 车站与城市

| 索引 | 键 | 值 |
| --- | --- | --- |
| `STATIONS` | 站码，如 `VNP` | 完整车站信息，也是 `data://all-stations` 的内容 |
| `CITY_STATIONS` | 城市名 | 该市各站的 `station_code` 和 `station_name` |
| `CITY_CODES` | 城市名 | 与城市同名的代表站，部分城市没有此项 |
| `NAME_STATIONS` | 站名 | 该站的 `station_code` 和 `station_name` |

以北京为例，默认范围 `auto` 下，`北京` 查全城，`北京站` 只查北京站，`北京南` 和 `VNP` 都只查北京南站。要用代表站码 `BJP` 查全城，请把对应的范围设为 `city`。

全城查询会优先以同名站向上游发起一次查询。没有同名站时使用解析到的站码或城市列表中的首站。服务再按结果中的实际上下车站筛选，不逐站发起请求。

## 调用示例

以下 JSON 均为 MCP `tools/call` 的 `params`。请将示例日期换成实际出行日期。遇到“明天”“后天”等相对日期，先用 `get-current-date` 获取上海日期，再按日历计算。

### 直达余票

查询北京全城到上海虹桥、上午 8 点至中午 12 点前出发的高速列车，按历时取前三条。

```json
{
  "name": "get-tickets",
  "arguments": {
    "date": "2027-01-08",
    "fromStation": "北京",
    "toStation": "上海虹桥",
    "trainFilterFlags": "GTK",
    "earliestStartTime": 8,
    "latestStartTime": 12,
    "sortFlag": "duration",
    "limitedNum": 3,
    "format": "json"
  }
}
```

服务先核对乘车区间，解析席别、余票与列车特色，再按车次、特色和出发时间筛选，最后排序和截取。`start_date` 是旅客上车日期，`arrive_date` 由上车日期、出发时间和历时计算，可跨日、跨年。

### 中转余票

查询北京到上海、在南京换乘的方案。允许同城换站，最多读取 5 页，按总历时取前 3 条。

```json
{
  "name": "get-interline-tickets",
  "arguments": {
    "date": "2027-01-08",
    "fromStation": "北京",
    "toStation": "上海",
    "middleStation": "南京",
    "middleScope": "city",
    "maxPages": 5,
    "limitedNum": 3,
    "sortFlag": "duration",
    "format": "json"
  }
}
```

1. 核对首段上车站、首段下车站、次段上车站和最终下车站。若只接受南京南站内换乘，传 `middleStation: "南京南"` 和 `middleScope: "exact"`。
2. 按首段出发时间筛选，两段都须满足字头和特色条件。根据两段的列车编号、上车日期与时间、上下车站码去重。
3. 即使整页都被过滤，只要上游允许继续、游标前进且未达到页数上限，仍可读取下一页。未排序时取够条数即可停止。
4. 设置排序后，在已读范围内排序并截取。若 `pagination.complete` 为 `false`，不能据此认定找到了所有方案中的最短历时。

实际换乘站分别见 `ticketList[0].to_station` 和 `ticketList[1].from_station`。跨夜换乘时，首段到达日期可能早于第二段上车日期。

### 列车经停站

查询指定日期 G1 次列车的经停站。

```json
{
  "name": "get-train-route-stations",
  "arguments": {
    "trainCode": "G1",
    "departDate": "2027-01-08",
    "format": "json"
  }
}
```

服务将 `trainCode` 去除首尾空白并转为大写，调用 `/search/v1/train/search`，在候选项中精确匹配 `station_train_code`。只匹配到 `G10` 时，查询 `G1` 会返回 `TRAIN_NOT_FOUND`。

找到匹配项后，服务用内部编号 `train_no` 和出发日期请求 `/otn/queryTrainInfo/query`。结果按站序排列。若从余票结果继续查询，使用 `start_train_code` 作为 `trainCode`，并确认该趟列车的出发日期，尤其是跨夜列车。

