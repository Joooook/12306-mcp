# 从 0.3.11 迁移到 1.0.0

本指南以 [v0.3.11](https://github.com/Joooook/12306-mcp/tree/v0.3.11) 为基线。工具名称和传输入口沿用原有配置。升级前，请先确认客户端是否解析 JSON、按车次字头筛选或读取票价折扣。

| 使用方式 | 需要调整的地方 |
| --- | --- |
| 仅由模型阅读文本 | 更新筛选提示词，保留结果末尾的分页提示 |
| 解析 JSON | 从 `data` 读记录，检查 `status`、`code` 和中转分页信息 |
| 读取库存、折扣或铺位价格 | 使用席别的 `status`，按需开启 `showDetailedPrice` |
| 导入直达 CSV | 用 CSV 解析器读取带引号的字段，接受只有表头的结果 |
| 从源码启动 | 使用 `npm start`，`npm test` 现在运行离线测试 |

## 1. 更新结果读取逻辑

`get-tickets`、`get-interline-tickets`、`get-train-route-stations` 在 `format: "json"` 下都返回对象。外层仍是 MCP 工具结果，JSON 字符串仍在 `content[0].text` 中。日期、车站工具和车站资源保持各自的返回结构。

0.3.11 成功查询常用的读取方式如下。

```js
const rows = JSON.parse(reply.content[0].text);
```

1.0.0 可按下面的顺序处理。示例中的 `reply` 是客户端拿到的工具结果，协议层抛出的异常由调用方另行处理。

```js
function readQuery(reply) {
    const text = reply.content[0].text;
    let result;
    try {
        result = JSON.parse(text);
    } catch {
        // SDK 在进入工具前可能以纯文本拒绝参数。
        throw new Error(text);
    }
    if (reply.isError || result.status === 'error') {
        throw new Error(`[${result.code}] ${result.message}`);
    }
    if (result.status === 'notice' || result.status === 'partial') {
        console.warn(result.code, result.message);
    }
    return result;
}

const { data: rows, status, pagination } = readQuery(reply);
const noMatches = status === 'success' && rows.length === 0;
```

- `success` 且数组为空表示查询成功但没有匹配项。可用 `code` 区分未找到车次和没有经停记录。
- `notice` 表示预售期等业务提示。请展示 `message`，不要据此判断已售罄。
- `partial` 仍可能包含可用方案。即使 `data` 为空，也只能说明已读取的页面中没有匹配项。
- `error` 表示业务处理失败，同时标记 `isError: true`。请按[返回码](./tools.md#返回码)分支处理，避免匹配提示文案。

若需分批升级，旧版成功结果可用 `Array.isArray(result)` 识别。旧版也可能直接返回文本提示或错误，不能从旧数组推断分页完整性。

## 2. 分开配置车次字头与列车特色

| 0.3.11 的配置或意图 | 1.0.0 的写法 |
| --- | --- |
| `G` 同时匹配 G、C 字头 | 保持字头集合用 `"GC"`，只查 G 字头用 `"G"` |
| `F` 筛选复兴号 | `"trainFeatures": ["复兴号"]`。`F` 不再是合法字头选项 |
| `S` 筛选智能动车组 | `"trainFeatures": ["智能动车组"]`。现在 `S` 匹配 S 字头 |
| 希望列车同时具有两种特色 | `"trainFeatures": ["复兴号", "静音车厢"]` |
| `O` 匹配其他车次 | 仅匹配未列入 `XGTKDCSZNVY` 的字头或纯数字车次 |

旧版把多项筛选标志按“任一满足”处理，中转主要检查首段。新版多个字头仍按“任一满足”处理，列车特色要求全部满足，字头和特色条件同时生效，中转两段分别检查。旧版 `GF` 若表达“G 或 C 字头，或者复兴号”，需要分两次查询后合并去重。

按乘车日期选择字头，服务不会自动换号。按[铁路 12306 公告](https://www.12306.cn/mormhweb/zxdt/202611/t20261105_46591.html?tab=t2)，2026 年 12 月 28 日起查询高速列车用 `GTK`，普速用 `ZNV`。例如同时要求高速和复兴号时，传入以下两个参数。

```json
{
  "trainFilterFlags": "GTK",
  "trainFeatures": ["复兴号"]
}
```

## 3. 更新票价与库存读取

直达读取 `data[i].prices`，中转读取 `data[i].ticketList[j].prices`。

| 0.3.11 | 1.0.0 |
| --- | --- |
| 自行判断 `num` | `num` 可能为 `null`。优先读取席别的 `status`，区分 `available`、`sold_out`、`houbu`、`unknown` |
| `prices[i].discount` | 设 `showDetailedPrice: true` 后遍历 `prices[i].details ?? []`，逐项读取可选的 `discount` 和 `price` |
| 用席别简称识别票价 | 优先用 `seat_type_code` 识别席别。未知席别仍可能带有票价 |

例如，下铺单独定价且有折扣时，席别对象可能包含以下字段。`price` 的单位为元，`discount` 为折数。缺少明细时可以展示席别价格，不能推断该席别无票。

```json
{
  "seat_type_code": "3",
  "price": 400,
  "details": [{ "code": "31", "name": "下铺", "price": 420, "discount": 8.5 }]
}
```

## 4. 检查参数与经停站匹配

- `date` 和 `departDate` 必须是有效日历日期，例如 `2027-02-29` 会被拒绝。直达和中转的 `date` 还须不早于上海当天。跨日行程按乘车日期和历时计算到达日期。
- 余票出发地和到达地会去掉首尾空白，不能留空。`earliestStartTime`、`latestStartTime` 必须是 0 至 24 的整数，起始小时小于结束小时，区间包含起始小时、不含结束小时。
- `limitedNum` 必须是整数。直达允许 0 表示不限，中转最小为 1。`sortFlag` 只能取空字符串、`startTime`、`arriveTime` 或 `duration`。
- 经停站仍使用 `trainCode` 和 `departDate`。车次号会去除首尾空白并转大写。服务从候选项中精确匹配完整车次号，原先依赖搜索首项或前缀匹配的调用需要传入完整号码。

## 5. 判断中转查询是否完整

旧版最多读取 3 页。新版 `maxPages` 默认为 3，可设为 1 至 10。`limitedNum` 仅控制返回方案数量。

- 若只需前几条方案，可不设置排序。取够后 `status` 为 `success`，`reason` 可能为 `result_limit`，此时尚未读完所有页。
- 若需要全局最短历时，传 `sortFlag: "duration"` 并检查 `pagination.complete`。只有 `true` 表示上游已明确结束分页。返回数组仍会按 `limitedNum` 截取。
- 达到页数上限、游标异常或后续页面失败时，保留已有结果并返回 `partial`。详见[部分结果返回码](./tools.md#成功提示与部分结果)。

## 6. 检查文本、CSV 和启动脚本

- 格式名忽略大小写。文本可能包含列车特色和分页提示。程序需要稳定字段时建议请求 `json`。
- 直达 CSV 仍有 8 列。票价等字段中的逗号会被正确引用，不能再按逗号直接拆分。无匹配时只返回表头，提示和错误仍为文本。
- 从源码安装时执行 `npm ci`，安装脚本会构建项目。使用 `npm start` 启动 stdio，或用 `npm start -- --port 8080` 启动 HTTP。原先用 `npm test` 启动服务的脚本需要更新。
- 启动和工具发现不再依赖 12306 网络。部署后可先调用 `get-current-date` 确认进程工作，再按需查询车站和实际余票，分别确认上游访问情况。
- 重启服务并刷新客户端的工具列表和参数缓存。HTTP 部署请核对[监听地址和访问控制](../README.md#http-部署安全)。
