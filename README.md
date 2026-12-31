# x² SuperAgent

一个项目对应一个 Worker。DS Core 管理工单和任务状态，Worker 根据工具结果调整计划，完成后检查草稿、表格和跟进日期。项目数据保存在本机 SQLite。

[三个仓库接入开发计划](docs/integration-plan.md) 介绍 `x2-mail`、`x2-research-engine` 和 `X-2` 的接入顺序、排期和验收标准。文中规划的外部能力尚未完成联调。

## 快速启动

准备 Git、Node.js 24 和 npm。在终端执行以下命令，`--recurse-submodules` 会拉取锁定版本的 [DS Core](https://github.com/deepseek-ai/dsh-superagent-prototype/tree/8c32a9dc5d72c033816c6a8110b37f40cf94fba4)。

```sh
git clone --recurse-submodules https://github.com/xpow2/superagent-lab.git
cd superagent-lab
npm ci --ignore-scripts
npm start
```

打开 [本机工作台](http://127.0.0.1:4173/)。Windows 安装完成后也可以双击「启动演示.cmd」和「停止演示.cmd」。

已有 Git 副本更新后，先运行 `git submodule update --init` 和 `npm ci --ignore-scripts`。GitHub 的源码 ZIP 不包含子模块，请使用上面的克隆命令。

## 试跑一个任务

选择「德国经销商开发」，开启「自主执行」，提交以下任务。

> 总结项目邮件，起草回复，计算 3 天后的跟进日期，并导出 CSV 跟进清单。

- **本地体验**使用示例邮件和本机规则，无需密钥。在「任务详情」查看验收结果，下载 TXT 草稿和 CSV 清单。演示不会访问真实邮箱、发送邮件或创建提醒。
- **真实模型**需要先点「连接 DeepSeek」，在本机页面验证密钥，再开启「自主执行」。新工单不附带历史问答。模型会收到项目资料、当前指令和本次工具结果，按 API 用量计费。每单最多 5 个工具步骤，含复核和补做共计最多 7 次模型调用。失败时不会自动切换到本地模板。
- **权限审批**可在项目空闲时通过「工具与权限」逐项配置。将「提取邮件要点」改为每次审批，再提交「总结项目邮件」。允许一次仅放行当前调用，拒绝会终止本单。其他项目不受影响。

## 本地开发

- `npm test` 使用临时 SQLite 和模拟模型响应，验证项目隔离、动态复核、工具注册、权限审批、暂停恢复和文件验收。
- `npm run status` 查看运行状态，`npm stop` 停止服务。备份前先停机，再复制 `.local/projects.sqlite`。
- `agent.js` 注册工具和校验交付物，`workspace.js` 调度 Worker，`deepseek.js` 接入模型，`server.js` 提供本地接口，`web/` 为工作台页面。循环设计参考 [nanoMuse](https://github.com/nano-muse/nanoMuse/tree/cd7ceed44b4969596ee4c5a3ffd00ade7caa42d5)。

仅供本机演示。密钥只保存在服务内存中，断开连接或停止服务后清除。请勿公开服务端口、提交 `.local/` 或输入敏感客户资料。
