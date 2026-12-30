# 12306-MCP 服务架构

[查看静态图](./architecture.png) · [查询流程](./principle.md) · [工具参考](./tools.md)

实线表示请求路径，虚线表示按需加载并在进程内共享的依赖。日期和车站工具可以单独使用，调用余票或经停站工具前无需串行调用它们。

```mermaid
flowchart TB
    client["MCP 客户端"]
    stdio["stdio"]
    http["HTTP · Host 与 Origin 校验"]
    server["MCP Server<br/>8 个工具 · 1 个资源"]
    date["当前日期<br/>Asia/Shanghai"]
    stations["4 个车站工具<br/>data://all-stations"]
    direct["直达余票<br/>get-tickets"]
    transfer["中转余票<br/>get-interline-tickets"]
    route["经停站<br/>get-train-route-stations"]
    resolve["解析站点与查询范围"]
    index["车站索引<br/>城市、站名与站码"]
    paths["查询地址<br/>直达和中转分别缓存"]
    tickets["实时余票与票价<br/>中转按游标翻页"]
    search["按日期搜索完整车次号<br/>用列车编号查询经停站"]
    result["统一查询结果<br/>text / json · 直达另支持 csv"]

    client --> stdio --> server
    client --> http
    http -->|/mcp| server
    http -->|/sse + /message| server
    server --> date
    server --> stations
    server --> direct
    server --> transfer
    server --> route
    stations -.-> index
    direct --> resolve
    transfer --> resolve
    resolve -.-> index
    resolve -.-> paths
    resolve --> tickets
    route --> search
    tickets --> result
    search --> result

    classDef core fill:#14385b,color:#ffffff,stroke:#14385b
    classDef cache fill:#fff4d9,color:#764209,stroke:#cd902c
    classDef remote fill:#def5f0,color:#10554e,stroke:#29897d
    classDef tool fill:#eff5fc,color:#15395b,stroke:#87a5c5
    class client,server,result core
    class index,paths cache
    class tickets,search remote
    class stdio,http,date,stations,direct,transfer,route,resolve tool
```

| 组件 | 职责 |
| --- | --- |
| [index.ts](../src/index.ts) | 注册 8 个工具和 1 个资源，处理传输、按需加载、上游请求、筛选和分页 |
| [schemas.ts](../src/schemas.ts) | 复用日期、站点范围、车次筛选和排序等参数约束 |
| [consts.ts](../src/consts.ts) | 定义车次字头、列车特色、席别与库存字段映射 |
| [types.ts](../src/types.ts) | 定义上游数据、查询结果和分页信息的类型 |
| [results.ts](../src/results.ts) | 生成查询结果，按请求格式输出文本、JSON 或 CSV，标记 MCP 工具错误 |

## 进程与会话

stdio、Streamable HTTP 和旧版 SSE 共用一套工具注册逻辑。HTTP 入口先检查请求头，再分发到对应路径。旧版 SSE 的连接按 `sessionId` 保存在当前进程，连接关闭时移除。

同一进程共享车站索引和两个余票查询地址。多个进程各自加载这些数据。每次余票查询都重新获取访问凭证和实时结果，中转的已读页数、去重集合与游标只在本次调用中有效。

