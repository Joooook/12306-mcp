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

默认仅监听 `localhost`，客户端连接 `http://localhost:8080/mcp`。`--host 0.0.0.0` 只改变监听地址，远程访问还需用 `--allowed-host` 允许服务主机名。浏览器请求可用 `--allowed-origin` 允许来源主机名。两项均不含协议和端口。

**服务不内置身份验证或 TLS。** 远程部署时，请通过反向代理提供 HTTPS 和身份验证，并限制对后端端口的直接访问。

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
