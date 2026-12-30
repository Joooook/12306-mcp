# 12306-MCP 工具参考

[调用示例](./principle.md) · [返回码](#返回码) · [从 0.3.11 迁移](./migration.md)

服务提供 8 个工具和 1 个资源。通过 `tools/list` 获取当前运行版本的输入 Schema。下面的参数名区分大小写，布尔值、数字和数组按 JSON 原生类型传入。

## 日期与车站

这 5 个工具没有 `format` 参数。读取 MCP 工具结果的 `content[0].text`，日期直接使用，车站查询成功时按 JSON 解析。

| 工具 | 必填参数 | 成功结果 |
| --- | --- | --- |
| `get-current-date` | 无，传 `{}` | 上海时区的日期字符串，格式为 `yyyy-MM-dd` |
| `get-stations-code-in-city` | `city`，字符串，如 `北京` | 该城市的车站摘要数组 |
| `get-station-code-of-citys` | `citys`，字符串，如 `北京\|上海` | 城市名到同名代表站摘要的映射 |
| `get-station-code-by-names` | `stationNames`，字符串，如 `北京南\|上海虹桥` | 站名到车站摘要的映射，去掉末尾的“站” |
| `get-station-by-telecode` | `stationTelecode`，字符串，如 `VNP` | 完整车站对象 |

车站摘要含 `station_code` 和 `station_name`。完整对象还含 `station_id`、`station_pinyin`、`station_short`、`station_index`、`city`、`code`、`r1`、`r2`。查询余票时使用 `station_code`。

两个批量工具用半角 `|` 分隔名称，分隔符两侧不要加空格。未匹配的条目单独返回 `error` 文本，其余条目可正常读取。某城市没有同名代表站时，可用 `get-stations-code-in-city` 查该市各站。

读取资源 `data://all-stations` 时，解析 `contents[0].text` 得到以站码为键的完整车站对象映射。对应的 `resources/read` 参数如下。

```json
{ "uri": "data://all-stations" }
```

## 直达与中转余票

`get-tickets` 和 `get-interline-tickets` 共用下表。两者均要求 `date`、`fromStation` 和 `toStation`。

| 参数 | 类型 | 默认值 | 用法 |
| --- | --- | --- | --- |
| `date` | 字符串 | 必填 | 有效日历日期 `yyyy-MM-dd`，不能早于上海当天 |
| `fromStation` | 字符串 | 必填 | 出发城市、站名或大写站码，去除首尾空白后不能为空 |
| `toStation` | 字符串 | 必填 | 到达城市、站名或大写站码，规则同上 |
| `fromScope` | 字符串 | `"auto"` | 出发范围，可选 `auto`、`exact`、`city` |
| `toScope` | 字符串 | `"auto"` | 到达范围，取值同上 |
| `trainFilterFlags` | 字符串 | `""` | 最多 12 个字符，忽略大小写。多个字头连写，符合其中任意一个即可 |
| `trainFeatures` | 字符串数组 | `[]` | 须具备全部所选特色，空数组不限 |
| `earliestStartTime` | 整数 | `0` | 0 至 24，包含起始小时 |
| `latestStartTime` | 整数 | `24` | 0 至 24，不含结束小时，必须大于起始小时 |
| `sortFlag` | 字符串 | `""` | 空字符串保留原顺序。`startTime` 按出发时间，`arriveTime` 按到达时间，`duration` 按历时升序 |
| `sortReverse` | 布尔值 | `false` | 设为 `true` 时倒序，仅在指定排序方式后生效 |
| `limitedNum` | 整数 | 直达 `0`，中转 `10` | 直达最小为 0，0 表示不限。中转最小为 1，按方案计数 |
| `showDetailedPrice` | 布尔值 | `false` | 展示上游提供的铺位价格和折扣明细 |
| `format` | 字符串 | `"text"` | `text`、`json`，直达另支持 `csv`。忽略大小写 |

`auto` 将城市名解析为全城，具体站名、带“站”后缀的名称和站码按站点查询。`exact` 只匹配该站，`city` 将站点扩展到所属城市。详见[车站与城市](./principle.md#车站与城市)。

可选字头为 `XGTKDCSZNVY`，另用 `O` 匹配其他字头及纯数字车次。可选特色为智能动车组、复兴号、静音车厢、温馨动卧、动感号、支持选铺、老年优惠。字头与特色条件同时生效，中转两段分别检查。时间范围只检查首段出发时间。

### 中转专用参数

| 参数 | 类型 | 默认值 | 用法 |
| --- | --- | --- | --- |
| `middleStation` | 字符串 | `""` | 中转城市、站名或站码，去除首尾空白后为空则不限 |
| `middleScope` | 字符串 | `"auto"` | `auto`、`exact` 或 `city`。指定中转地后同时检查首段下车站和次段上车站 |
| `showWZ` | 布尔值 | `false` | 是否向上游请求显示无座方案 |
| `maxPages` | 整数 | `3` | 最多读取 1 至 10 页，独立于返回条数 `limitedNum` |

## 列车经停站

`get-train-route-stations` 返回指定车次的经停站列表，无需出发站或到达站参数。

| 参数 | 类型 | 默认值 | 用法 |
| --- | --- | --- | --- |
| `trainCode` | 字符串 | 必填 | 完整车次号，如 `G1`。去除首尾空白、转大写后精确匹配，不能为空 |
| `departDate` | 字符串 | 必填 | 该趟列车的出发日期，格式为 `yyyy-MM-dd` |
| `format` | 字符串 | `"text"` | `text` 或 `json`，忽略大小写 |

## 查询返回格式

以上三个列车查询工具均通过 `content[0].text` 返回结果。`text` 直接展示，提示和错误分别以 `[提示 CODE]`、`[错误 CODE]` 开头。部分结果会在已有方案后附加提示。直达 `csv` 包含表头，空结果仅有表头，业务提示和错误仍为文本。

选择 `json` 后，工具处理逻辑返回以下对象。MCP SDK 在调用工具前拒绝的参数错误可能是普通文本或协议错误，不能假定其内容是 JSON。

| 字段 | 类型 | 含义 |
| --- | --- | --- |
| `status` | 字符串 | `success`、`partial`、`notice` 或 `error` |
| `code` | 字符串 | 程序判断用的[返回码](#返回码) |
| `message` | 字符串 | 面向用户的说明，正常有结果时为空字符串 |
| `data` | 数组 | 直达车次、中转方案或经停站。提示和错误时为 `[]` |
| `pagination` | 对象，可选 | 中转成功读取至少一页后提供，包含 `pagesRead`、`maxPages`、`complete`、`reason`，见[分页规则](./migration.md#5-判断中转查询是否完整) |

### 直达车次与中转单段

| 字段 | 含义 |
| --- | --- |
| `start_train_code`、`train_no` | 展示车次号、内部列车编号。查询经停站传前者 |
| `start_date`、`start_time`、`arrive_date`、`arrive_time`、`lishi` | 本段上车与到达日期、时刻、历时 |
| `from_station`、`to_station` | 实际上下车站名 |
| `from_station_telecode`、`to_station_telecode` | 实际上下车站码 |
| `dw_flag` | 列车特色字符串数组 |
| `prices` | 席别和票价数组，金额单位为元 |

每个席别含 `seat_type_code`、`seat_name`、`short`、`price`、`num` 和 `status`。`num` 保留上游的库存字符串，缺失时为 `null`。库存状态 `available` 表示有票，`sold_out` 表示售罄，`houbu` 表示明确标注候补，`unknown` 表示库存未知。

开启 `showDetailedPrice` 并有可用明细时，`details` 数组中的每一项包含 `code` 和 `name`，可选 `price` 和 `discount`。例如 `discount: 8.5` 表示 8.5 折。原价不会单独列为折扣。

### 中转方案

| 字段 | 含义 |
| --- | --- |
| `ticketList` | 两段车票，结构同直达车次。换站时分别查看首段下车站和次段上车站 |
| `start_date`、`middle_date`、`arrive_date` | 首段上车、次段上车和最终到达日期 |
| `start_time`、`arrive_time`、`lishi`、`wait_time` | 全程出发和到达时刻、总历时、换乘等待时间 |
| `from_station_name`、`middle_station_name`、`end_station_name` | 起点、首段下车站、终点。对应站码为 `from_station_code`、`middle_station_code`、`end_station_code` |
| `same_station`、`same_train` | 是否同站换乘、是否同车换乘 |
| `start_train_code`、`first_train_no`、`second_train_no`、`train_count` | 首段车次号、两段内部编号及上游车次数量 |

### 经停站

每一项包含站名 `station_name`、车次号 `station_train_code`、到达时刻 `arrive_time`、出发时刻 `start_time`、运行历时 `lishi` 和到达日说明 `arrive_day_str`。首站还可能带有 `train_class_name`、`service_type`、`end_station_name`。站序由数组顺序给出。

## 返回码

### 成功、提示与部分结果

| 状态 | 返回码 | 含义与处理 |
| --- | --- | --- |
| `success` | `OK` | 有匹配结果。中转是否读完还需查看 `pagination.complete` |
| `success` | `TICKETS_NOT_FOUND` | 无匹配的直达余票记录 |
| `success` | `INTERLINE_NOT_FOUND` | 中转已读完，无匹配方案 |
| `success` | `TRAIN_NOT_FOUND` | 搜索成功，未精确匹配车次号 |
| `success` | `TRAIN_ROUTE_NOT_FOUND` | 已找到车次，未返回经停站记录 |
| `notice` | `PRESALE_HINT` | 所选日期可能尚未开售，预计开售日期仅供参考 |
| `notice` | `NO_INTERLINE_RESULTS` | 上游首个中转响应标记查询未成功，查看附带信息 |
| `partial` | `INTERLINE_PAGE_LIMIT` | 达到页数上限，仍有下一页，可在上限内提高 `maxPages` |
| `partial` | `INTERLINE_PARTIAL` | 后续页面请求或解析失败，保留之前的结果 |
| `partial` | `INTERLINE_INVALID_CURSOR` | 分页标志异常或游标无效、未前进，已停止查询 |

### 错误

三个列车查询工具遇到业务错误时返回 `isError: true`。日期和车站工具的错误使用文本。批量查询中的单项错误保存在对应条目的 `error` 中。

| 返回码 | 含义与处理 |
| --- | --- |
| `CURRENT_DATE_FAILED` | 无法获取上海日期 |
| `DATE_INVALID` | 余票查询日期早于上海当天 |
| `TIME_RANGE_INVALID` | 起始小时必须小于结束小时 |
| `CITY_NOT_FOUND` | 未找到城市或与其同名的代表站 |
| `STATION_NOT_FOUND` | 未找到车站、站码或直达查询的起终点 |
| `TRANSFER_STATION_NOT_FOUND` | 中转查询的出发地、到达地或指定中转地无法解析 |
| `INIT_WEB_PAGE_FAILED` | 获取 12306 首页或查询初始化页失败 |
| `STATION_DATA_JS_FAILED` | 无法定位或下载车站脚本 |
| `STATION_DATA_INVALID` | 未解析出有效车站数据 |
| `QUERY_PATH_FAILED` | 无法从初始化页提取余票查询地址 |
| `COOKIE_FAILED` | 无法获取查询所需的 12306 访问凭证 |
| `TICKETS_REQUEST_FAILED` | 直达余票请求失败或响应格式异常 |
| `INTERLINE_REQUEST_FAILED` | 中转首个请求失败或响应无法使用 |
| `TICKET_PARSE_FAILED` | 直达数据或中转首页解析失败 |
| `TRAIN_SEARCH_FAILED` | 搜索车次失败或匹配项缺少有效列车编号 |
| `TRAIN_ROUTE_REQUEST_FAILED` | 经停站请求失败或响应格式异常 |
| `QUERY_FAILED` | 查询处理时发生其他未预期错误 |
