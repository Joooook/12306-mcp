# <div align="center">12306-mcp</div>

<div align="center">

[![](https://img.shields.io/badge/Joooook-blue.svg?logo=github&lable=python&labelColor=497568&color=497568&style=flat-square)](https://github.com/Joooook)
[![](https://img.shields.io/badge/Joooook-blue.svg?logo=bilibili&logoColor=white&lable=python&labelColor=af7a82&color=af7a82&style=flat-square)](https://space.bilibili.com/3546386788255839)
![](https://img.shields.io/badge/typescript-blue.svg?logo=typescript&lable=typescript&logoColor=white&labelColor=192c3b&color=192c3b&style=flat-square)
![](https://img.shields.io/github/stars/Joooook/12306-mcp?logo=reverbnation&lable=python&logoColor=white&labelColor=ffc773&color=ffc773&style=flat-square)
![](https://img.shields.io/github/last-commit/Joooook/12306-mcp.svg?style=flat-square)
![](https://img.shields.io/github/license/Joooook/12306-mcp.svg?style=flat-square&color=000000)
</div>

A 12306 ticket search server based on the Model Context Protocol (MCP). The server provides a simple API interface that allows users to search for 12306 tickets.

基于 Model Context Protocol (MCP) 的12306购票搜索服务器。提供了简单的API接口，允许大模型利用接口搜索12306购票信息。

[工具参数与返回码](./docs/tools.md) · [调用示例](./docs/principle.md) · [0.3.11 → 1.0.0 迁移指南](./docs/migration.md)

**如需Skill -> https://github.com/Joooook/12306-skill**

## <div align="center">🍬Sponsor‌</div>
[![12306-mcp × Infistar 无限星河AI](https://files.seeusercontent.com/2026/12/17/o3xY/12306-mcp-README-2_1.png)](https://www.infistar.cc/register?aff=SAV3MB3Z&ref_source=link)
12306-mcp × Infistar 无限星河AI｜Claude、GPT、Gemini、Grok、DeepSeek 等全家桶，一个 Key，官方价的零头
- 💥 低至官方 0.1 折，省 99%：同样的模型，只花官方价的零头
- ✅ 官方渠道，100% 官方纯血模型：不降智、不掺水，每个模型都能验真
- ⚡ 上千线路安全冗余自动切换：一条线出问题马上换下一条，不再总是报错
- 🧩 200+ 个模型、16 个品牌：文本、图片、视频一个 Key 全搞定
- 🏆 100+ 顶级开源项目都在推荐，最高 10 万+ star
- 🎯 接入 Claude、GPT、DeepSeek 等模型跑 12306 查票与行程规划，日常高频调用更省心
- 🎁 12306-mcp用户专属：通过[专属链接](https://www.infistar.cc/register?aff=SAV3MB3Z&ref_source=link)注册直接送 ¥5

## <div align="center">🚩Features</div>
<div align="center"> 

| 功能描述                         | 状态     |
|------------------------------|--------|
| 查询12306购票信息              | ✅ 已完成  |
| 过滤列车信息                   | ✅ 已完成  |
| 过站查询                      | ✅ 已完成 |
| 中转查询                      | ✅ 已完成 |
| 其余接口，欢迎提feature         | 🚧 计划内 |

</div>
<div align="center"> 
  <img src="https://s2.loli.net/2025/04/15/UjbrG5esaSEmJxN.jpg" width=800px/>
</div>
<div align="center"> 
  <img src="https://s2.loli.net/2025/04/15/rm1j8zX7sqiyafP.jpg" width=800px/>
</div>

## <div align="center">⚙️Installation</div>

~~~bash
git clone https://github.com/Joooook/12306-mcp.git
cd 12306-mcp
npm ci
npm start
~~~

以上命令从源码构建并启动 stdio 服务。下方的 `npx` 命令和当前 Dockerfile 使用 npm 已发布版本。若要验证尚未发布的改动，请使用本地构建，HTTP 模式运行 `npm start -- --port 8080`。

## <div align="center">▶️Quick Start</div>

### CLI-stdio
~~~bash
npx -y 12306-mcp
~~~

### CLI-http
~~~bash
npx -y 12306-mcp --port 8080
~~~

指定 `--host` 或 `--port` 可启动 HTTP 服务。端口依次取自 `--port`、环境变量 `PORT` 和默认值 `8080`。仅设置 `PORT` 时仍使用 stdio。

`/mcp` 支持 2025 年的 MCP 协议版本和 `2026-07-28` 版本。旧版 SSE 客户端可连接 `/sse`，并向 `/message` 发送消息。三个路径均兼容末尾的 `/`。

### HTTP 部署安全

本机使用时保留默认监听地址 `localhost`，客户端连接 `http://localhost:8080/mcp`。服务默认允许的 Host 和 Origin 主机名为 `localhost`、`127.0.0.1` 和 `[::1]`。Host 或 Origin 校验失败时返回 HTTP 403。

**服务没有内置用户认证或 TLS。** Host 和 Origin 检查不能验证调用者身份。远程使用时，建议在受控网络内通过反向代理提供 HTTPS 和身份验证，限制对后端端口的直接访问。可参考 [MCP 传输规范中的安全要求](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports#security-warning)。

使用 `--host 0.0.0.0` 只表示监听所有网络接口，不会自动允许远程 Host。
通过 `--allowed-host` 添加服务收到的 Host 主机名或 IP 地址。浏览器请求携带 Origin 时，通过 `--allowed-origin` 添加网页来源的主机名。两项都省略协议和端口。

~~~bash
npx -y 12306-mcp --host 0.0.0.0 --port 8080 \
  --allowed-host mcp.example.com \
  --allowed-origin client.example.com
~~~

`--allowed-origin` 仅用于校验请求来源。浏览器跨域调用还需由反向代理处理 CORS 预检（`OPTIONS`），并为允许的来源设置跨域响应头。普通 MCP 客户端通常只需配置 `--allowed-host`。

反向代理应只转发预期的 Host，保留浏览器发送的 Origin。使用旧版 SSE 时，代理需支持长连接并及时转发事件。同一会话的 `GET /sse` 和 `POST /message?sessionId=…` 需要路由到同一服务进程。

### Runtime requirements

The server requires Node.js 20 or newer. The `npm run debug` command runs
MCP Inspector 2.0.0 through `npx`, which requires Node.js 22.19.0 or newer.

### MCP server configuration

~~~json
{
    "mcpServers": {
        "12306-mcp": {
            "command": "npx",
            "args": [
                "-y",
                "12306-mcp"
            ]
        }
    }
}

~~~

### Docker-stdio
~~~bash
docker build . -t 12306-mcp
docker run --rm -i 12306-mcp npx 12306-mcp
~~~

### Docker-http
~~~bash
docker build . -t 12306-mcp
docker run -p 127.0.0.1:8080:8080 -d 12306-mcp npx 12306-mcp --host 0.0.0.0 --port 8080
~~~



### 查询范围

`get-tickets` 和 `get-interline-tickets` 默认把城市名（如 `北京`）当作全城、把具体站名或站码（如 `北京南`、`VNP`）当作该站。若用 `get-station-code-of-citys` 返回的代表站码查全城，请显式传 `fromScope: "city"` 或 `toScope: "city"`；对与城市同名的车站可用 `exact` 只查该站。

中转查询的 `middleScope` 同样支持 `auto`、`exact`、`city`。指定 `南京南` 时，两段都必须在南京南换乘；指定 `南京` 时，允许南京南下车、南京站上车。不指定 `middleStation` 则不限中转站。

### 车次与列车特色筛选

`get-tickets` 和 `get-interline-tickets` 支持以下两个可选参数。省略或留空时不限，中转行程的每一段都要符合筛选条件。

- `trainFilterFlags` 按实际车次字头筛选，多个字头连写，匹配其中任意一个。按[铁路 12306 公告](https://www.12306.cn/mormhweb/zxdt/202611/t20261105_46591.html?tab=t2)，2026 年 12 月 28 日起查高铁用 `GTK`，此前用 `G`。系统按上游返回的车次匹配，不自动换号。
- `trainFeatures` 可选 `智能动车组`、`复兴号`、`静音车厢`、`温馨动卧`、`动感号`、`支持选铺`、`老年优惠`。每段列车都须具备全部所选特色，并符合字头条件。例如 `{"trainFilterFlags":"GTK","trainFeatures":["复兴号","静音车厢"]}` 只返回设有静音车厢的高速复兴号。

| 新车次字头 | 分类 |
| --- | --- |
| G、T、K | 高速（另预留 X） |
| D | 动集 |
| C | 城际 |
| S | 市郊（域） |
| Z、N、V | 普速 |
| Y | 旅游 |
| O | 其他未列出的字头或纯数字车次 |

**旧调用迁移**：`G` 仅匹配 G 字头，需包含城际时加 `C`。原 `F` 和 `S` 特色筛选分别改用 `trainFeatures: ["复兴号"]` 和 `trainFeatures: ["智能动车组"]`。原普速 T、K 字头已分别调整为 N、V。

### 查询参数补充

- `showDetailedPrice`：直达和中转查询都支持，默认为 `false`。设为 `true` 时，价格中附带铺位价格和折扣明细。
- `maxPages`：仅用于中转查询，默认为 `3`，取值范围为 `1-10`，控制最多读取的上游分页数。
- `sortFlag` 可选 `startTime`、`arriveTime` 或 `duration`，留空时保留原始顺序。
- `limitedNum` 必须为整数。直达查询默认为 `0`，表示不限制数量。中转查询最少为 `1`，默认为 `10`。
- `earliestStartTime` 和 `latestStartTime` 使用 `0-24` 的整数小时，起始时间必须早于结束时间。例如 `8` 到 `12` 包含 08:00，不包含 12:00。
- `fromStation`、`toStation` 和 `middleStation` 会自动去除首尾空白。出发地和到达地不能为空。

### 查询结果与分页

从 1.0 起，`get-tickets`、`get-interline-tickets` 和 `get-train-route-stations` 在 `format: "json"` 下返回统一对象。原先直接读取数组的调用方需要改读 `data`。票价和库存字段也有调整，详见[迁移指南](./docs/migration.md)。

```js
const result = JSON.parse(reply.content[0].text);
const rows = result.data;
if (result.status !== 'success') console.warn(result.code, result.message);
```

| `status` | 含义 | `data` |
| --- | --- | --- |
| `success` | 查询成功。有结果时 `code` 为 `OK`，`message` 为空字符串。无匹配时返回对应提示码，如 `TICKETS_NOT_FOUND` | 结果数组或 `[]` |
| `partial` | 中转查询未能查完。请结合 `message` 和 `pagination.reason` 判断原因 | 已查到的方案。即使是 `[]` 也不能判定没有方案 |
| `notice` | 预售期提示（`PRESALE_HINT`）或上游中转提示（`NO_INTERLINE_RESULTS`） | `[]` |
| `error` | 查询失败，MCP 响应同时标记 `isError: true` | `[]` |

上述规范适用于进入工具处理逻辑的请求。MCP SDK 在调用前拒绝的参数错误仍使用 SDK 的错误格式。

中转查询成功读取至少一页后，JSON 会包含 `pagination`。例如第一页没有匹配项，第二页请求失败时会返回

```json
{
  "status": "partial",
  "code": "INTERLINE_PARTIAL",
  "message": "第 2 页获取或解析失败。已查询 1 页，结果可能不完整。已查询的页面中暂未找到符合条件的中转方案。",
  "data": [],
  "pagination": { "pagesRead": 1, "maxPages": 3, "complete": false, "reason": "request_failed" }
}
```

`pagesRead` 统计成功读取的页数，包括筛选后没有匹配项的页面。`complete` 表示是否读完上游分页，返回条数仍受 `limitedNum` 限制。

| `reason` | 停止原因 | `status` | `complete` |
| --- | --- | --- | --- |
| `exhausted` | 上游明确表示没有下一页 | `success` | `true` |
| `result_limit` | 未设置排序，已满足 `limitedNum` | `success` | `false` |
| `max_pages` | 达到 `maxPages`，仍有下一页 | `partial` | `false` |
| `request_failed` | 后续页面获取或解析失败 | `partial` | `false` |
| `invalid_cursor` | 分页标志异常，或下一页游标无效、没有前进 | `partial` | `false` |

设置 `sortFlag` 时，只对已读取的合格方案排序，再按 `limitedNum` 截取。默认的 `text` 格式会在部分结果后附加提示。直达查询的 `csv` 格式保留原表头，无匹配时仅返回表头，提示和错误仍为文本。

## <div align="center">📚Documentation</div>

- [工具参考](./docs/tools.md) — 8 个工具、车站资源、参数默认值、结果字段和[返回码](./docs/tools.md#返回码)
- [服务原理与调用示例](./docs/principle.md) — 按需加载、站点匹配及三个查询工具的请求示例
- [0.3.11 → 1.0.0 迁移指南](./docs/migration.md) — JSON、车次筛选、票价、分页与启动脚本
- [服务架构](./docs/architecture.md) — 传输入口、缓存和数据依赖

![12306-MCP 服务架构图](./docs/architecture.png)

## <div align="center">👉️Reference</div>
- [modelcontextprotocol/modelcontextprotocol](https://github.com/modelcontextprotocol/modelcontextprotocol)
- [modelcontextprotocol/typescript-sdk](https://github.com/modelcontextprotocol/typescript-sdk)

## <div align="center">💭Murmurs</div>
本项目仅用于学习，欢迎催更。

## <div align="center">🎫Badges</div>
<div align="center"> 
<a href="https://glama.ai/mcp/servers/@Joooook/12306-mcp">
  <img width="380" height="200" src="https://glama.ai/mcp/servers/@Joooook/12306-mcp/badge" alt="12306-mcp MCP server" />
</a>

[![MseeP.ai Security Assessment Badge](https://mseep.net/pr/joooook-12306-mcp-badge.png)](https://mseep.ai/app/joooook-12306-mcp)

</div>

## <div align="center">☕️Donate</div>
请我喝杯奶茶吧。
<div align="center"> 
<a href="https://afdian.com/item/2a0e0cdcadf911ef9f725254001e7c00">
  <img src="https://s2.loli.net/2024/11/29/1JBxzphs7V6WcK9.jpg" width="500px">
</a>
</div>
