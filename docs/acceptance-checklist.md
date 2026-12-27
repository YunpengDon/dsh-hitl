# dsh-hitl 移动端审批验收清单

> 测试对象：本地 `main`（功能提交 `bad41e9`，验收记录 `a7e4a2a`）
> 本地 profile：`web`（DSH `0.3.0-rc.4`）
> 状态：下次发布前可复用本清单；本机已把 `dsh-hitl` 从 npm `0.4.0` 切换为本地目录链接。

> **DSH 0.4.0 升级记录（2026-12-27）**：本节以下历史验收记录保留在 DSH `0.3.0-rc.4` 环境；新一轮自动化与加载验证见文末 §10（DSH `0.4.0-rc.1`）。
>
> 使用方式：`[x]` = 已自动验证通过；`[ ]` = 待验收；`[~]` = 可选 / 自动化已覆盖但未在真实 QQ 上点按。
>
> **流程约定**：HITL 工具调用会阻塞等待决策。每次先由验收人收到“下一条测什么 + 怎么操作”的说明，再回复“开始”触发请求；不要先点面板后看说明。

## 0. 启动与安装（先做这一组）

- [x] **0.1 自动化测试**
  `npm test`：196 个用例全部通过（49 suites），其中 `tests/mobile.test.js` 19 个用例覆盖配置、纯文本/Markdown 摘要、截断/查看全文、按钮与自由文本映射、官方 `user-questions` 桥接、失败关闭、同会话排队。
- [x] **0.2 语法检查**
  `node --check index.js client.js lib/*.js` 通过。
- [x] **0.3 本地安装**
  `~/.dsh/profiles/web/package.json` 中 `dsh-hitl` 已是 `link:/home/yunpeng/.dsh-qqbot/workspace/dsh-hitl`；`node_modules/dsh-hitl` 指向本地目录；从 profile 中 `import('dsh-hitl')` 解析到本地 `index.js`。
- [x] **0.4 组合配置**
  `dsh --profile web --dump-config` 包含 `hitl`、`knowledge-tree`、`knowledge-tree-skills` 三行，退出码 0。
- [x] **0.5 打包内容**
  `npm pack --dry-run` 包含 `lib/mobile.js` 与 `tests/mobile.test.js`，共 23 个文件。
- [x] **0.6 重启 DSH 后加载**
  重启 DSH（宿主半需要重启才会加载本地 `index.js`），刷新一次 Web 页面。
  实际：插件加载成功，`clients` 连接正常，仍 `protecting` 6 个 knowledge-tree 工具；额外发现重启后 `im-qqbot` 没有注册工具，已用插件管理器重新加载 `im-qqbot` 恢复 QQ 入站通道。
- [x] **0.7 Web 不出现双卡**
  在 Web 会话触发一个 HITL 请求。
  实际：刷新页面后只看到完整的 HITL 自定义面板，不出现第二个官方 user-questions 面板，也没有遮挡。

## 1. 移动端基本链路（QQ）

下面每条都由我在 QQ 会话里触发一个 knowledge-tree 工具请求（使用临时测试树 `knowledge-trees/hitl-acceptance-test.md`），你在 QQ 里点击或回复后告诉我结果。

- [x] **1.1 简单卡片**
  触发 `append_leaf`（短内容）。
  实际：
  - QQ 收到一条纯文本问题（不是 HTML，也不依赖 Markdown 表格/并排 diff）
  - 有标题、工具名、字段摘要
  - 选项显示为 `1. 同意` / `2. 拒绝`；QQ 适配器的内联按钮发送失败，自动降级为编号文本回复（HITL 内容完整、回复 `2` 可正确拒绝）
  - 刷新网页后同会话出现完整 HITL 面板
- [x] **1.2 QQ 同意**
  在 QQ 卡片回复 `1`。
  实际：工具执行成功，测试树追加了内容；网页面板关闭；Agent 收到工具结果；桥接诊断 `phase: answered`。
- [x] **1.3 QQ 拒绝**
  触发另一个请求后回复 `2`。
  实际：工具不执行；Agent 收到 `HITL: the user rejected tool "append_leaf" and it did not run.`；测试文件无变化。
- [x] **1.4 自由文本作为拒绝原因**
  触发请求后直接回复例如“太危险，先别动”。
  实际：本次调用不执行；Agent 收到 `HITL: the user rejected tool "append_leaf" and it did not run. User feedback: 太危险，先别动`；QQ 问题结束，不继续等待。
- [x] **1.5 带“拒绝”前缀的自由文本**
  回复“拒绝 先别动这个文件”。
  实际：仍为拒绝；Agent 收到的原因正是“先别动这个文件”（前缀已去掉）。

## 2. 内容呈现、截断与全文

- [x] **2.1 长内容截断 + 查看全文**
  触发 `append_leaf`，正文超过 600 字或 12 行。
  实际：
  - 第一条 QQ 问题末尾显示 `…`，并且有第三个按钮【查看全文】
  - 点【查看全文】后收到第二条问题，内容明显更长，只有【同意】【拒绝】
  - 桥接诊断 `mobile.asks` 两轮递增（7 → 9），最终结算发生在第二轮 `questionId:1`；文件未被写入
- [x] **2.2 短内容不出现【查看全文】**
  短内容请求只应有【同意】【拒绝】两个按钮。
  实际：此前短内容卡片只显示 `1. 同意` / `2. 拒绝` 两个选项，没有【查看全文】。
- [x] **2.3 diff 摘要**
  触发 `update_index` 或 `organize_tree`。
  实际：QQ 卡片显示 `change knowledge-trees/index.md (+1 -0)` 和新增行；回复 `2` 拒绝后索引文件未变化，`mobile.asks` 增加到 10。
- [x] **2.4 Markdown 被压成纯文本**
  字段里带 `**粗体**`、`[链接](url)`、表格、代码块。
  实际：查看全文后确认粗体/斜体/删除线标记变成普通文字，链接只显示文字，表格变成普通文本行，代码块内容可读；两轮展开链路均正常（`mobile.asks` 11 → 13，最终第二轮 `:1` 拒绝）。

## 3. 网页端 vs 移动端同步与并发

- [x] **3.1 QQ 先答**
  同时打开网页 HITL 面板和 QQ 卡片，点 QQ 按钮。
  实际：QQ 回复 `1` 后工具成功执行（写入“验收测试 13”）；`mobile.asks = 14`、`phase: answered`；用户确认网页面板马上关闭、没有残留官方问题面板。
- [x] **3.2 网页先答**
  同一个请求在网页上点同意/拒绝。
  实际：网页面板点同意后工具成功执行（写入“验收测试 14”）；桥接诊断 `phase: aborted / ASK_ABORTED`，QQ 侧问题被 abort；`pending` 清空、没有残留面板。
- [~] **3.3 同会话排队**
  若容易触发同一会话的两个 pending 请求：
  预期：QQ 一次只收到最早的一个；第一个结算后才收到第二个。网页仍能看到队列提示。（自动化测试已覆盖此逻辑）
- [x] **3.4 决策只结算一次**
  网页和 QQ 同时存在时，无论哪边先答，另一次迟到的操作都不能重复执行工具或把已结算请求重新打开。
  实际：3.1 / 3.2 两次跨端测试均只执行一次；`pending` 立即清空，自动化测试覆盖 settle-once 与迟到决策。
- [ ] **3.4 决策只结算一次**
  网页和 QQ 同时存在时，无论哪边先答，另一次迟到的操作都不能重复执行工具或把已结算请求重新打开。

## 4. 可用性与失败关闭

- [x] **4.1 没有网页连接也能用 QQ 答**
  关闭所有 DSH Web 页面（确保 `/dsh-hitl/status` 的 `clients: 0`），再从 QQ 触发请求。
  实际：`clients = 0` 时触发请求，QQ 卡片仍正常出现；回复 `1` 后工具成功执行并写入“验收测试 15”，`mobile.asks = 16`、`phase: answered`；没有因为无浏览器被提前拒绝。
- [~] **4.2 子代理请求只走网页**
  子代理里的受保护工具请求不出现在 QQ（官方 `userQuestions.ask` 限制 subagent），网页仍可见并可处理；若不易构造可暂时跳过。
- [~] **4.3 无任何决策入口时失败关闭**
  自动化覆盖：没有浏览器且没有移动端 answerer 时返回 `HITL_UNAVAILABLE`。真实环境临时停用 QQ 适配器较麻烦，可选。
- [~] **4.4 `mobile.enabled: false`（可选配置）**
  在 profile 的 `hitl` 行增加 `config.mobile.enabled: false` 并重启：QQ 不再收到问题，网页面板正常；测完恢复。

## 5. 原有 Web 面板回归

- [x] **5.1 Markdown 表格**
  包含 GFM 表格的字段在 Web 预览中渲染为真正的表格，支持列对齐、表头、转义竖线。
- [x] **5.2 新增行内格式**
  任务列表、删除线、自动链接、图片（不安全链接被丢弃）在 Web 预览中正常。
- [x] **5.3 视图切换锚点**
  在长提案中滚动后切换【预览】/【编辑】/【并排】，不跳回顶部。
- [x] **5.4 并排同步滚动**
  并排模式下滚动左侧源码，右侧预览跟随同一源码行，反方向同理。
- [x] **5.5 常规 Web 决策**
  5.5a 修改：编辑正文后点【修改】，工具未执行，Agent 收到完整修订文本。
  5.5b 拒绝反馈：点【拒绝】并填写“测试拒绝原因”，工具未执行，Agent 收到 `User feedback: 测试拒绝原因`。
  多字段卡片显示正常；倒计时由既有自动化测试覆盖，本次未单独配置真实倒计时。

## 6. 收尾

- [x] **6.1 清理测试文件**
  验收完成后删除 `knowledge-trees/hitl-acceptance-test.md`（以及任何临时测试数据）。
  实际：已删除 `hitl-acceptance-test.md`、测试用 `index.md` 以及空的 `knowledge-trees` 目录。
- [x] **6.2 回滚路径确认**
  如需退回已发布版本：
  `dsh plugin --profile web add dsh-hitl@0.4.0`，然后重启 DSH。
  回滚命令已确认，本次未实际执行回滚。
- [x] **6.3 发布决定**
  版本已从 `0.4.0` 升到 `0.5.0` 并发布到 npm；tag `v0.5.0`、提交 `b1ee052`；发布工作流 196 个测试通过。

---

## 7. 附加验收：移动端 Markdown 富文本

- [x] **7.1 QQ Markdown 渲染能力验证**
  通过官方 `ask_user_question` 发送 Markdown 测试问题，确认 QQ 能渲染标题、粗体、斜体、行内代码、列表、链接和代码块；内联按钮仍因 QQ 平台按钮权限/模板限制降级为编号文本回复。
- [x] **7.2 HITL 移动端 `format: markdown`**
  在 `web` profile 的 `hitl.mobile.format` 启用 `markdown`，重启并刷新 Web 页面后验证：QQ 卡片标题、粗体、斜体、行内代码、列表、链接正常渲染；截断/查看全文两轮链路正常；同意/拒绝决策正常。
- [x] **7.3 Web 端不出现重复面板**
  刷新页面后，网页端只出现完整 HITL 面板，没有官方 user-questions 卡片；QQ 端富文本卡片正常。

---

## 8. 本次踩过的坑与回归要点（发布前必读）

1. **QQ 群聊不会主动发起回合**：QQ 群会话里的消息必须真的从 QQ 群进入（消息来源带 `[用户 (...)]` 文本、`source.kind = user`、没有 `rpcId`），`im-qqbot` 才会把这一轮当作 QQ 回合，官方的 `user-questions/request` 才有目标把卡片推到群里。  
   如果从 Web/桌面给同一个群会话发消息，这一轮会被当作 external；默认 `proactiveDelivery.externalTurns: c2c` 不会把问题推到群聊。验收移动端卡片时，请在 **QQ 群里发“开始”**。若确实需要网页发起的群聊回合也推送，要在 `im-qqbot` 配置里把 `proactiveDelivery.externalTurns` 设为 `all`。
2. **DSH 重启后必须刷新 Web 页面**：HITL 决策 token 每进程重新生成，旧页面不会注入新的 `window.__DSH_HITL__`，连不上 HITL 客户端时就只剩宿主自带的官方 user-questions 面板。刷新后才会恢复完整 HITL 面板、不出现双卡。
3. **`im-qqbot` 重启后可能“active 但没工作”**：本次遇到插件状态 active、但 Agent 工具列表里没有 `qqbot_send_file` / `qqbot_describe_image`，QQ 消息也没走 QQ 入站路径。处理方式：用插件管理器重新加载 `im-qqbot`（`set_plugin` enabled true）或重启 DSH；恢复后 Agent 工具列表重新出现 QQ 工具。
4. **怎么判断消息来源**：看当前 session 的 `user/message` 事件——`source` 里有 `rpcId` / `clientTimeZone` 通常是 Web/API 输入；纯文本前带 `[用户名 (openid)]`、`source.kind = user` 且无 `rpcId` 通常是 QQ 机器人入站。
5. **QQ 内联按钮会降级**：QQ 群聊里按钮/键盘可能因平台按钮模板或权限限制发送失败，`dsh-qqbot` 会自动降级为“回复编号选择”的纯文本（`1. 同意`、`2. 拒绝`、截断时 `3. 查看全文`）。这属于 QQ 适配器/平台限制；验收时以编号回复能完成任务为准，不要把“没有按钮”误判成 HITL 失败。
6. **HITL 工具调用会阻塞当前回合**：不要在同一个回合里先触发工具再发验收说明；先单独发说明，等“开始”再触发。否则用户先看到面板、点完才看到说明。
7. **跨端结算后的移动端旧消息**：网页端先答后，QQ 里那条问题消息可能仍显示成待处理（现无编辑/撤回或回发“已处理”的通知，已记为 Wish Issue #6）；桥接诊断会显示 `mobile.last.phase = aborted / ASK_ABORTED`。这不代表工具被重复执行。
8. **`mobile.format` 默认 `plain`**：`plain` 把 Markdown 压平成文本，兼容不能渲染富文本的平台；QQ 可在 profile 的 `hitl.mobile.format` 设为 `markdown` 获取富文本（本次已在本机开启并验收通过）。HTML 标签会被去掉，不安全链接只保留文字。
9. **移动端诊断**：`/dsh-hitl/status` 的 `mobile` 字段可看 `enabled` / `service` / `active` / `queued` / `asks` / `last`；`asks` 每轮问题递增，`last.phase` 为 `answered` / `aborted` / `error`，`last.questionId` 末尾 `:1` 表示“查看全文”的第二轮。
10. **每次验收后清理测试数据**：`knowledge-trees/hitl-acceptance-test.md`、测试用 `index.md` 和空目录不要留在工作区。

---

## 9. 文件保护（`fileProtect`）验收

> 环境：本地 `main`（文件保护提交 `448a4bb`，卡片字段精简 `2f5cf98`，统一只读 `77551ec`），profile `web`，DSH 宿主重启后刷新 Web 页面。
> 受保护路径：`/home/yunpeng/.dsh-qqbot/workspace/redvelvet_finale`

- [x] **9.1 宿主加载新代码**
  `/dsh-hitl/status` 返回 `fileProtect`，包含 `enabled: true`、`bash: true`，以及 `source: config` 的 `redvelvet_finale` 规则；宿主重启时间晚于本地提交时间。
- [x] **9.2 只读不触发**
  用 `read` 读取 `redvelvet_finale/render_preview.py` 成功；`mobile.asks` 未增加，`pending` 为空。
- [x] **9.3 受保护写入触发 HITL 面板并同意**
  用 `write` 创建 `redvelvet_finale/file-protect-test.tmp`；Web 端出现 HITL 自定义面板，点击同意后文件创建成功，内容正确。`mobile.last` 为 `phase: aborted / ASK_ABORTED`，证明是 Web 的 HITL 面板先回答，而不是 DSH 自带的官方问题卡片。
- [x] **9.4 shell 命令启发式命中与拒绝**
  一条包含受保护路径的 `bash` 命令（`ps`/`ls`）被保守扫描命中并弹卡；拒绝后命令没有执行。第一次验收时因 Web 页面是重启前的旧页面，看到的是 DSH 自带 user-questions 选项卡；刷新后恢复 HITL 面板（见 9.6）。
- [x] **9.5 受保护删除命令与清理**
  用 `bash` 执行 `rm -f .../file-protect-test.tmp` 再次触发 HITL 卡片；同意后命令执行，临时文件已删除，`read` 确认 `not found`，`pending` 为空。
- [x] **9.6 重启后的旧页面回退**
  重启 DSH 后如果不刷新正在看的 Web 页面，会先看到 DSH 自带的 user-questions 选项卡；刷新同一页面后 HITL 自定义面板恢复，点击同意/拒绝走 HITL。验收时应先刷新实际操作的标签页。
- [x] **9.7 清理与状态**
  临时文件已删除；`/status` 的 `fileProtect.paths` 保留配置规则，`pending` 为空；`mobile.asks` 最终为 4，最后一次 `phase` 为 `aborted / ASK_ABORTED`（HITL 面板先答）。
- [x] **9.8 受保护卡片字段精简（中间版本）**
  重启加载 `2f5cf98` 后，用 `bash` 执行带受保护路径的 `wc -c` 命令触发卡片；Web HITL 面板显示受保护路径，只有 `command` 可编辑，`description` 已隐藏，`workdir` 等元数据只读；你确认界面符合预期。同意后命令执行成功，`mobile.asks` 为 1、`last.phase` 为 `aborted / ASK_ABORTED`。后续反馈认为卡片内编辑作用有限，见 9.9。
- [~] **9.9 文件保护卡片统一只读**
  提交 `77551ec` 后默认所有字段只读：`bash` 只读显示 `command` 并隐藏 `description`；`edit` / `str_replace_editor` 字面修改只显示只读 old → new diff，不再显示旧 / 新文本字段；`write` / `apply_patch` 的内容只读；显式 `fields` 仍可覆盖默认。自动化 230 个用例覆盖该策略。测试保护配置已从 profile 移除，未再在真实 Web 上单独验收最终只读卡片。

---

## 自动检查记录

命令：`cd dsh-hitl && npm run check`

```
ℹ tests 196
ℹ suites 49
ℹ pass 196
ℹ fail 0
```

本地解析检查：`import.meta.resolve('dsh-hitl')` →
`file:///home/yunpeng/.dsh-qqbot/workspace/dsh-hitl/index.js`

文件保护功能追加后的自动检查：

```
ℹ tests 230
ℹ suites 55
ℹ pass 230
ℹ fail 0
```

---

## 10. DSH 0.4.0 兼容验收（2026-12-27）

> 环境：本地 `main`，DSH `0.4.0-rc.1`，profile `web`（`dsh-hitl` 仍是本地目录链接）。
> 本轮验证针对 DSH `0.4.0` 的取消/中断语义与 IM 渠道变更；未改动 `dsh-hitl` 的公开 API。

- [x] **10.1 自动化检查**
  `npm run check` 通过：233 个用例（55 个 suite），其中新增 3 个移动端桥接用例覆盖「信号已取消不再弹卡/提问」「异步计算字段期间取消」「`ASK_CANCELLED` 视为正常撤回」。
- [x] **10.2 0.4.0 配置加载**
  使用 DSH `0.4.0-rc.1` 的 `--dump-config`（临时 `DSH_HOME` 避免改写本机 profile）退出码 0，组合包含 `hitl`、`knowledge-tree`、`knowledge-tree-skills`，无兼容性跳过告警。
- [x] **10.3 0.4.0 运行态**
  当前 `web` profile 在 DSH `0.4.0-rc.1` 上运行，`curl -s http://127.0.0.1:3080/dsh-hitl/status` 返回 `ok: true`、`clients: 1`、`mobile.service: true`，`protecting` 列出 knowledge-tree 的 6 个受保护工具；另用临时 `DSH_HOME` 与独立端口启动 DSH `0.4.0-rc.1`，加载本轮修改后的本地 `dsh-hitl` 与 `dsh-knowledge-tree`，`/dsh-hitl/status` 同样返回 `ok: true` 并列出 6 个挂载。
- [x] **10.4 取消/中断边界**
  `tools/pre-execute` 在 `exec.signal` 已取消时直接返回 `{ kind: 'cancel' }`，不广播失效请求、不发起移动端问题；异步计算字段解析完成后也会重新检查信号。
- [x] **10.5 官方问答错误码**
  `userQuestions.ask` 返回 `ASK_CANCELLED`（DSH 0.4.0 中关闭无工具调用 ID 的官方问题卡）时，移动端桥接静默结束，不记入 `mobile.lastError`；HITL 自身卡片继续等待浏览器/移动端或倒计时结算。
- [~] **10.6 真实 QQ / 飞书 0.4.0 IM 回归**
  需在 DSH `0.4.0-rc.1` 上先刷新 Web 页面，再按 §1–§4 重新走一遍 `append_leaf` 的移动端卡片、查看全文、跨端先答和同会话排队；DSH 0.4.0 的 IM 渠道修复主要影响官方 IM 输出流的续写/按钮，HITL 使用的 `user-questions/request` 契约未改名或移除。
- [ ] **10.7 DSH 0.4.0 宿主重启与中断来源回归**
  在 HITL 卡片等待期间分别执行「用户停止」和「宿主重启」，确认模型侧收到规范取消/`TOOL_OUTCOME_UNKNOWN`（或对应恢复结果），旧卡片失效且不会在重启后错误地继续执行。
