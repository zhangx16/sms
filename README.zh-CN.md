# Provider Order Lab 中文说明

Provider Order Lab 是一个小型 Node.js 学习和演示项目，用于管理按国家区分的产品价格、一次性访问卡、模拟供应商订单，并可选接入 GrizzlySMS `handler_api`。

项目默认以 mock 模式运行，适合本地演示和功能验证。真实供应商 API Key、管理员口令、运行时订单数据都应放在本地忽略文件中，不提交到 Git。

## 主要功能

- 国家和产品目录管理
- 按国家配置成本价、销售价、预计耗时、失败率和供应商国家代码
- 一次性访问卡创建、批量生成、导出和状态管理
- 用户侧访问卡入口页面
- 管理后台，用于管理目录、卡密、订单、供应商和后台轮询任务
- 本地 mock 供应商模式，便于无真实 API Key 时演示
- 可选 GrizzlySMS 模式，用于真实上游号码分配和订单状态轮询
- 订单状态轮询、超时取消、退款状态和同步日志
- 可通过 `data/initial-store.json` 重置演示数据

## 环境要求

- Node.js 18 或更高版本
- npm

项目不依赖第三方 npm 包。

## 快速启动

```bash
git clone <your-repo-url>
cd provider-order-lab
cp .env.example .env
npm start
```

默认访问地址：

- 用户页面：`http://127.0.0.1:32080/`
- 管理后台：`http://127.0.0.1:32080/admin`

管理后台密码来自本地 `.env` 文件中的 `ADMIN_TOKEN`。

## 配置说明

本地运行前先复制 `.env.example`：

```bash
cp .env.example .env
```

常用环境变量：

- `HOST`：监听地址。nginx 反代时建议使用 `127.0.0.1`，直接局域网或服务器访问可用 `0.0.0.0`。
- `PORT`：HTTP 端口，默认 `32080`。
- `ADMIN_TOKEN`：管理后台口令，部署到公网前必须修改。
- `POLL_INTERVAL_MS`：后台订单同步轮询间隔。
- `PROVIDER_MODE`：供应商模式，可选 `mock` 或 `grizzly`。
- `GRIZZLY_BASE_URL`：GrizzlySMS handler API 地址。
- `GRIZZLY_API_KEY`：GrizzlySMS API Key，只应保存在 `.env`。
- `GRIZZLY_SERVICE_CODE`：服务代码，例如 `acz`。
- `GRIZZLY_COUNTRY_CODE`：默认供应商国家代码，可被国家配置覆盖。
- `GRIZZLY_PRICE_CEILING`：允许接受的上游最高价格。
- `GRIZZLY_ORDER_TIMEOUT_SEC`：激活订单本地超时时间。
- `GRIZZLY_CANCEL_STATUS`：取消激活时发送给供应商的状态。
- `GRIZZLY_FINISH_STATUS`：收到验证码后结束激活时发送给供应商的状态。

## 数据文件

- `data/initial-store.json`：已提交的演示初始数据。
- `data/store.json`：运行时自动生成的数据文件，已被 Git 忽略。
- `.env`：本地配置文件，可能包含管理员口令和真实 API Key，已被 Git 忽略。

如需恢复干净演示数据，可在管理后台执行重置操作，或停止服务后删除 `data/store.json`。

## GrizzlySMS 模式

在 `.env` 中配置：

```env
PROVIDER_MODE=grizzly
GRIZZLY_API_KEY=your-real-api-key
GRIZZLY_SERVICE_CODE=acz
GRIZZLY_COUNTRY_CODE=151
```

启用 Grizzly 模式后，系统会通过 `getNumber` 分配号码，通过 `getStatus` 轮询订单状态，并在取消或完成激活时调用 `setStatus`。

管理后台提供以下供应商调试能力：

- 查询余额
- 查询服务和国家列表
- 查询活跃激活订单
- 测试 `getStatus`、`getStatusV2` 和 `setStatus`
- 测试 `getPrices`、`getPricesV2` 和 `getPricesV3`
- 手动执行同步任务并查看最近同步日志

## 开发检查

```bash
npm run check
```

该命令会对服务端、库文件和浏览器脚本执行 Node 语法检查。

## 部署说明

`deploy/` 目录包含可复用的 `systemd` 和 nginx 模板。

典型生产部署结构：

- 应用目录：`/opt/provider-order-lab`
- 环境变量文件：`/etc/provider-order-lab/provider-order-lab.env`
- 反向代理：nginx 转发到 `http://127.0.0.1:32080`

真实域名 nginx 配置、TLS 证书路径、`.env` 和运行时数据应保留在服务器本地，不提交到 Git。

## 安全注意事项

- 不要提交 `.env`。
- 不要提交 `data/store.json`。
- 如果 `ADMIN_TOKEN` 或 `GRIZZLY_API_KEY` 曾经泄露，应立即轮换。
- 真实手机号、验证码、访问卡和订单历史都应视为敏感运行时数据。

## 许可证

当前尚未选择开源许可证。如需将项目作为公开可复用项目发布，请先补充许可证。
