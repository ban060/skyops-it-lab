# 贡献指南

感谢关注「云枢运控 · 空地运维实训平台」。欢迎提交 Issue、修复缺陷，或补充演练场景、主机命令与教学内容。

## 本地开发

环境要求：Node.js >= 24.12、npm。

```bash
npm ci          # 安装依赖
npm run dev     # 启动 Vite 开发服务器
npm run build   # TypeScript 类型检查并构建到 dist/
npm test        # 运行服务端、数据库与演练逻辑测试
npm run format  # 格式化代码
```

构建后也可以直接运行 `node server.mjs`，或在 Windows 双击 `start.cmd`，访问 <http://127.0.0.1:3000/>。

## 提交 Pull Request

1. Fork 仓库，并从最新的 `main` 分支新建功能分支。
2. 保持改动聚焦，提交信息说明“做了什么、为什么”。
3. 提交前在本地运行 `npm run build` 和 `npm test`。
4. 界面变更请附截图或录屏；新增演练命令、故障场景或数据库规则时，请同步补充测试。
5. 不要提交 `data/`、日志、`node_modules/`、压缩包，以及任何真实账号、旅客信息或生产业务数据。

## 反馈问题

提交 Issue 时请写明复现步骤、Node 版本、操作系统和浏览器。本项目所有航班、机号、报文与人员信息均为虚构，请勿在 Issue 中粘贴真实生产数据。
