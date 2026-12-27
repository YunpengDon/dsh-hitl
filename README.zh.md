# dsh-hitl · 给任意工具挂上人工决策（Human-in-the-loop）

[![npm version](https://img.shields.io/npm/v/dsh-hitl)](https://www.npmjs.com/package/dsh-hitl) [![license](https://img.shields.io/npm/l/dsh-hitl)](LICENSE) [![官网](https://img.shields.io/badge/%E5%AE%98%E7%BD%91-4c566a)](https://yunpengdon.github.io/dsh-hitl-landing/) [![Wiki](https://img.shields.io/badge/Wiki-4c566a)](https://yunpengdon.github.io/dsh-hitl-wiki/)

[English](README.md) | 中文

> **让 Agent 在动手之前，先问你一句。**
> 一行配置、一行 API，就能把任意工具调用变成一张等你点头的卡片：看清它要做什么，然后同意、改一改，或者拒绝并留下意见。

`dsh-hitl` 是 DeepSeek Harness (DSH) 的可安装插件（bundle）：**零依赖、零构建**——`index.js`（宿主半）+ `client.js`（浏览器半）+ `lib/`
全是可直接加载的纯 JS，装上刷新一次页面就能用。

**[访问网站](https://yunpengdon.github.io/dsh-hitl-landing/)**

## 主要功能

- **一句话挂载**：其他工具 / 插件用一行 API 或一行配置，把自己的工具挂进 HITL 流程；
- **执行前的决策卡**：工具真正运行之前，DSH Web 界面里出现 **标题 + 待决策提案 + 决策按钮**；
- **多种形式显示提案**：**左右分栏 diff（只读）**、**纯文本输入框**、**可编辑 + 可渲染的 markdown 输入框**；文本与 markdown 字段支持只读与编辑两种模式的呈现。
- **修改模式**：编辑过提案文本后，主按钮从【同意】变成【修改】——改动作为修订意见交回 Agent；
- **带反馈文本的拒绝**：【拒绝】可以带一个**反馈栏**，在反馈栏中写下的意见会随拒绝一起交给 Agent——它知道"不要做"，也知道"为什么不要做"；
- **支持倒计时配置**：可配置**倒计时**与三种结局（**自动同意 / 自动拒绝 / 把超时事件反馈给 Agent**）；
- **移动端 / IM 可用**：每个待决策请求还会通过 DSH 官方的 `user-questions/request` 通道发成一条紧凑的纯文本问题；QQ、飞书/Lark 等实现了官方问答接口的适配器会把它发到会话绑定的聊天窗口并带内联按钮——本插件内部没有任何平台专用代码。
- **按路径保护文件**：`fileProtect.paths` 或 `ctx.hitl.protectPath()` 可以保护文件、文件夹或 glob；会修改这些路径的工具调用（`write` / `edit` / `apply_patch` / `str_replace_editor` / shell 命令 / 自定义工具）都复用同一张决策卡。默认只保护变更，读取不触发；shell 命令扫描是保守启发式，见 §4。


## 兼容性

本插件不 import 任何 DSH 包，因此刻意不声明 `engines.dsh` 和 `@deepseek-ai/dsh-*` peer，不该被宿主版本门禁挡住。

已在 DSH `0.4.0-rc.1` 上验证插件加载、`tools/pre-execute` 门禁、`userQuestions` 移动端桥接和 Web 客户端连接；并按 `0.4.0` 的取消语义处理了两种边界：调用信号已取消时不再弹卡或发起移动端提问，`ASK_CANCELLED` 只表示官方问题被正常撤回，不记为移动端失败。

## 在插件页查看

在 DSH 侧栏打开「插件 → 人工审核」：

- **概述**页显示这个插件的用途、截图和使用说明；
- **设置**页显示当前受保护的工具、受保护的文件和 QQ / 飞书等移动端状态。这块目前是只读摘要；要增删受保护的工具或文件，请与 AI 对话，让它帮你修改 DSH 配置里的 `hitl` 项。

## 为DSH定制的适配

**子代理穿透：子代理里的工具调用也会触发主对话的批准请求。** 同进程子代理（`spawn` / `fork`）里的每一次工具调用都走同一道门禁——
请求会**同时**挂到"发起它的子会话"和"你正在看的会话"上：无论你在哪个对话里，卡片都支持弹出，并标着
「来自子代理会话 xxx」+【前往该会话】。
（跨进程后端不进这道门禁，见 §6.1。）

[在 landing page 上看这张卡 →](https://yunpengdon.github.io/dsh-hitl-landing/)

**不在对话界面上时，支持弹出迷你批准请求** 切到插件页、打开设置、甚至没选会话时，页面顶部会浮出一条提醒事项，减少用户不在对话页时HITL对流程的阻塞。
（条数、工具名、来源会话、剩余时间 +【同意】【拒绝】【前往该会话】）。

[在 landing page 上看这条浮层 →](https://yunpengdon.github.io/dsh-hitl-landing/)

---

## 1. 安装

```sh
# 从 npm 装（推荐方式）
dsh plugin --profile <你的 profile> add dsh-hitl

# 直接从 GitHub 装（无需构建）
dsh plugin --profile <你的 profile> add github:YunpengDon/dsh-hitl

# 目录方式（开发期最方便：改了代码重启 dsh 即可）
dsh plugin --profile <你的 profile> add /path/to/dsh-hitl

# 或用 GUI：设置 → 插件 → 安装 bundle
```

装上之后：

1. **刷新一次页面**（重要）。插件的令牌通过 index 注入到页面（`window.__DSH_HITL__`）。
   已经打开的页面即使被 HMR 热加载了客户端半，也拿不到这个注入值——所以第一次安装后必须刷新页面，
   之后的每次重启都不需要再刷。
2. 在 `cordis.patch.yml` 里给 `hitl` 这一行写上要保护的工具（见下一节），或让其他插件调用 `ctx.hitl.protect(...)`。

> 卸载：`dsh plugin --profile <profile> remove dsh-hitl`（会自动移除它带来的配置层）。

---

## 2. 三十秒上手

### 2.1 实现方案1:通过配置实现（不改目标工具代码）

`cordis.patch.yml`：

```yaml
- id: hitl
  name: 'dsh-hitl'
  config:
    protect:
      - tool: bash                      # 工具名；支持 'mcp__*' 这类通配
        title: 执行命令前确认            # 面板标题（粗体、自动换行）
        countdown: { seconds: 30, action: reject }
        reject: { feedback: true }      # 拒绝时显示反馈栏
    mobile:                              # 可选：移动端 / IM 推送（官方问答通道）
      enabled: true
      format: markdown                   # plain（默认）| markdown；QQ 能渲染富文本 Markdown
      maxChars: 600                      # 紧凑纯文本上限
      maxLines: 12
      expandedMaxChars: 4000             # 点【查看全文】后的上限
      expandedMaxLines: 200
      labels: { approve: 同意, reject: 拒绝, full: 查看全文 }
    fileProtect:                         # 可选：按路径保护文件/文件夹/glob（只拦变更）
      enabled: true
      bash: true                         # false = 不扫描 shell 命令
      paths:
        - path: ~/notes/**               # 文件、目录、glob；目录会保护整个子树
          label: 我的笔记                # 卡片里显示的保护项名称
          title: 修改笔记前确认
          countdown: { seconds: 120, action: reject }
          reject: { feedback: true }
```

> patch 覆盖某一行时替换的是**整份 config**：改这一行就要把所有键重述一遍。

### 2.2 实现方案2:在目标插件代码中挂载HITL

```js
export const name = 'my-plugin'
export const inject = ['hitl']            // 等 hitl 服务就绪后再 apply

export function apply(ctx) {
  // 第三个参数传自己的 ctx = 把挂载的生命周期绑到本插件
  ctx.hitl.protect('bash', {
    title: '这条命令要执行吗？',
    countdown: { seconds: 30, action: 'reject' },
    reject: { feedback: true },
  }, ctx)

  ctx.hitl.protect(['write', 'edit'], {   // 数组、通配、RegExp、函数谓词都可以
    title: '改动前确认',
    diff: { path: 'file_path', before: 'old_string', after: 'new_string' },  // 自动折成并排 diff
    countdown: null,                     // 不设倒计时 = 一直等（仍可被中断）
  }, ctx)
}
```

> **`owner` 决定这次挂载的"撤销权"记在谁账上。** 它是调用方插件的 Cordis 上下文，通常就是你
> `apply` 收到的 `ctx`：传了它，`hitl` 会把这次挂载的解绑登记在调用方插件的 fiber 上，
> 该插件被卸载 / 禁用 / 重载时，挂载自动移除。
> 挂载本身是记在 `hitl` 插件里的状态，不是你的插件状态——所以不传 owner 时，`protect()` 返回的
> disposer 就是唯一的解绑手段，而"从 `apply` 里 return 一个函数"
> **不算生命周期**：实测过，插件行被卸载后挂载仍然生效，那个工具会被永久拦下去。
> 另一种等价写法是把它包进你自己的 effect：
> `ctx.effect(() => ctx.hitl.protect('bash', {...}), 'my-plugin: hitl mount')`。
> 万一留下了残留挂载，用 `ctx.hitl.list()` 看一眼，`ctx.hitl.unprotect('bash')` 清掉；
> 或者把 `hitl` 这一行在插件页里关掉再打开（等价于重建插件状态）。

### 2.3 服务 API

| 成员 | 说明 |
|---|---|
| `protect(matcher, options?, owner?)` | 挂载一个工具，返回 disposer。`owner` 需传入调用方自己的 ctx，用于把这次挂载的解绑登记到调用方插件的生命周期上：调用方被卸载 / 禁用 / 重载时自动移除；不传则挂载会活过调用方 |
| `unprotect(matcher)` | 按 matcher 描述移除挂载，返回移除数量 |
| `protectPath(path, options?, owner?)` | 保护一个文件、目录或 glob；`options` 与挂载选项相同，并支持 `label`。返回 disposer；`owner` 的语义与 `protect()` 相同 |
| `unprotectPath(path)` | 按 `path` 原文移除受保护路径规则，返回移除数量 |
| `listPaths()` | 当前所有受保护路径规则（诊断用） |
| `list()` | 当前所有挂载（诊断用） |
| `pending()` | 当前所有等待人类决策的请求（诊断用） |

> 签名上 `owner` 是可选的，因为还有另一条入口：`config.protect` 那些行天然归 `hitl` 自己管
> （它们随 `hitl` 这一行卸载而清空），不需要 owner。但用 `ctx.hitl.protect()` 这个 API 时，
> 它就是必需的——不传不是"一种合法的简化"，而是一个坑。

`matcher`：工具名 / 含 `*` 的通配串 / `RegExp` / 上面几者的数组 / `(exec) => boolean`。
同一个工具被挂载多次时，**后挂载的覆盖先挂载的**（配置行先注册，插件后注册，所以插件可以覆盖配置）。

---

## 3. 默认提案规则

不配置 `fields` 时，提案就是**本次调用的全部 parameters**：

- 字段标题 = `parameter` 的 key（工具 schema 里给了 `title` 就用 schema 的）；
- 字段值 = `parameter` 的 value，**统一用 markdown 输入框渲染**（非字符串值渲染成缩进 JSON 文本）；
- 可编辑性：`markdown` / `text` 默认可编辑，`diff` / `json` / `hidden` 永远只读；
- 参数为空对象或非对象时（例如只有一个标量参数），显示一个只读的 `(arguments)` 字段；
- 面板标题缺省为 `请确认 <toolName> 的执行方案`（跟随界面语言）。

---

## 4. 挂载选项（`protect()` 的第二个参数 / 配置行的每个条目）

| 键 | 类型 | 默认 | 说明 |
|---|---|---|---|
| `tool` / `matcher` | string \| RegExp \| array \| function | 必填 | 要保护的工具 |
| `title` | string | 见 §3 | 面板标题（粗体、自动换行） |
| `layout` | `stacked` \| `split` | `stacked` | 提案区排布：纵向堆叠 / 左右分栏 |
| `labels` | string[] | `[]` | 面板级标签（0 到多个） |
| `buttons` | `{approve?, modify?, reject?}` | 跟随语言 | 按钮文案覆盖 |
| `fields` | `FieldSpec[]` | 全部参数 | 要展示哪些参数、怎么展示 |
| `diff` | `{path?, before, after}` | 无 | 把两个参数折成一个并排只读 diff |
| `countdown` | `{seconds, action, freezeOnInteract?}` \| `null` \| `false` | `null` | 倒计时与超时行为；`null`/`false` = 不限时 |
| `reject.feedback` | boolean | `false` | 是否显示拒绝反馈栏 |
| `reject.feedbackPrompt` | string | 内置文案 | 反馈栏 placeholder |
| `reject.requireFeedback` | boolean | `false` | 反馈必填（为空时拒绝按钮会提示） |
| `modify.mode` | `revise-request` \| `allow-and-inform` | `revise-request` | 用户改了文本后点【修改】的语义，见 §5 |
| `whenUnavailable` | `reject` \| `wait` | `reject` | 没有任何决策入口（没有已连接浏览器，也没有移动端 answerer）时的行为：`reject` = fail-closed；`wait` = 一直等，**务必配 `countdown`**，否则那次调用会挂到会话结束（挂载时宿主会给 `dsh-hitl:` 警告），见 §7.1 |
| `enabled` | boolean \| `(exec) => boolean` | `true` | 临时关闭 / 条件挂载 |
| `maxFieldChars` | number | `20000` | 单字段渲染上限，超出会截断并提示 |
| `resolveTimeoutMs` | number | `5000` | 单个**计算字段**的解析上限；超时或抛错只让那个字段显示失败，不阻断这次调用 |

### 文件保护（`fileProtect`）

`protect` 按**工具名**拦；`fileProtect` 按**路径**拦。两者共用同一套待决策面板、倒计时、拒绝反馈、修改语义、移动端桥接和失败关闭策略：只要一次调用会改动受保护路径上的文件，就会出现决策卡。

```yaml
- id: hitl
  config:
    fileProtect:
      enabled: true                    # 省略时：有 fileProtect 对象就默认开启
      bash: true                       # false = 不扫描 shell 命令（控制台/命令里的路径不会被启发式检查）
      paths:
        - path: /home/me/notes         # 目录：保护整棵子树
          label: 我的笔记
          title: 修改笔记前确认
          countdown: { seconds: 120, action: reject }
          reject: { feedback: true }
        - path: ~/secrets/*.env        # 支持 ~ / ~/、相对会话 cwd 的路径、glob
          whenUnavailable: wait
          countdown: { seconds: 300, action: reject }
```

`paths` 的每一项可以是路径字符串，也可以是对象：对象里的 `path` 必填，`label` 用于卡片里的受保护路径提示，其余键（`title` / `layout` / `labels` / `buttons` / `fields` / `diff` / `countdown` / `reject` / `modify` / `whenUnavailable` / `enabled` / `maxFieldChars` / `resolveTimeoutMs`）与 §4 的挂载选项完全一致。默认标题是 `修改受保护文件前确认`；有 `label` 时是 `修改「<label>」前确认`。卡片最前面会多一个只读的**受保护路径**字段，列出本次命中的路径和规则。

默认卡片是一张**只读确认卡**：所有字段都只读，只提供同意 / 拒绝（及拒绝反馈）。文件修改通常是大段改动，在卡片里改一个字段作用有限；需要修改时直接拒绝，再和 Agent 继续对话更自然。

- **shell（`bash` / `pwsh` 等）**：只读显示 `command`；`description` 是说明文字，默认隐去；`workdir`、`run_in_background` 等元数据只读。
- **已知文件工具（`write` / `edit` / `apply_patch` / `str_replace_editor`）**：路径字段如果已经出现在受保护路径提示中会隐去，未命中的路径只读；`edit` / `str_replace_editor` 的字面修改显示一条只读的**变更预览**（old → new），不再单独显示旧文本和新文本字段，避免重复；`write` 的 `content`、`apply_patch` 的 patch 文本等只读预览。
- **未知工具**：默认全部只读。

确实需要让用户在卡片上直接改内容时，在路径规则里显式配置 `fields`；显式 `fields` 会覆盖上述默认，也仍然保留受保护路径提示。即使显式字段可编辑，默认的 `modify.mode: revise-request` 下点【修改】也不会执行工具，而是把修订交回 Agent 重新发起调用（见 §5）。

匹配与拦截范围：

- **只保护变更，不保护读取**：`write` / `edit` / `apply_patch` / `str_replace_editor` 等工具的 `presentCall` 若返回 `diff` 卡，或 `generic` 卡的 `kind` 是 `edit` / `delete` / `move`，就算变更；`read` / `search` 卡直接忽略。没有可用 presenter 的自定义工具，会按工具名里的变更动词（`write` / `edit` / `delete` / `move` / `patch` / `replace` / `create` / ...）加上参数里的路径字段（`path` / `file_path` / `target` / `source` / `destination` / ...）保守识别。
- **路径规则**：文件路径精确匹配；目录和非 glob 路径会匹配自身及整个子树；glob 支持 `*`、`**`、`?` 和字符类。`~` / `~/` 展开当前用户 home；相对规则按**会话当前工作目录**解析。已存在的路径会做 `realpath`，通过符号链接改到受保护目录也会命中（受保护路径本身是符号链接时，保护的是它指向的目标）。
- **shell 命令**：`bash` / `pwsh` / `shell` 等终端卡和带 `command` 参数的 shell 工具会额外扫描命令字符串。它会认 `~/...`、绝对路径、相对路径、`$HOME` / `${HOME}` / `$PWD` / `${PWD}`、常见重定向和 `cd` / `pushd` / `popd` 造成的目录变化，并检查命令里是否出现受保护路径的绝对前缀。这是**保守启发式**：命令里只要出现受保护路径就会问，哪怕它其实是 `cat` 之类的读取；工作目录本身就在受保护目录里时，任何 shell 命令也会问。需要减少打扰时设 `bash: false`。
- **文件系统 intent 兜底**：除了 `tools/pre-execute`，还会包装 `fs/write-intent` / `fs/edit-intent` / `fs/delete-intent`。没有有用 presenter 的工具、或直接通过 `ctx.fs` intent 写文件的插件，只要调用里带着 Agent / Session（能路由决策），也会在真正落盘前弹卡。已经由 `tools/pre-execute` 弹过卡的同一次调用不会在 intent 层再问一次。
- **同一次调用只出一张卡**：普通 `protect` 工具挂载与 `fileProtect` 同时命中时，普通挂载优先；它已经问过就不再叠加路径卡。一次调用命中多条路径规则时，卡片使用**最新注册**的那条规则的选项，但受保护路径字段会列出所有命中的路径。
- **与普通策略的关系**：HITL 同意后仍会继续调用下游的 `tools/pre-execute` 策略、guard 和审批；反过来，下游策略拒绝时工具也不会执行。`fs/*-intent` 监听器会先调用 `next()` 保留部署自己的策略（例如先读后写守卫），再包装 HITL 决策。

**边界**：`fileProtect` 是“动手前多问一句”的守卫，不是安全沙箱。它只能看到自己能拿到的路径：`presentCall` / 参数 / shell 命令字符串 / fs intent。诸如不经过 fs intent、参数里也不含路径、直接做文件 I/O 的第三方插件，或者命令里用变量拼出来、启发式识别不了的路径，都拦不住。跨执行主机（`exec.host` 存在）的调用不参与本机路径匹配。读取不触发这一点也是设计选择，不是遗漏。

### FieldSpec

```js
{ param: 'content', title: '新内容', description: '会写入文件的内容',
  render: 'markdown',        // markdown | text | diff | json | hidden
  editable: true,            // 覆盖默认可编辑性
  labels: ['不可撤销'],       // 字段级标签
  value: '固定文案',          // 该字段的文本：字面量，或 (exec) => string | Promise<string>
  diff: { before: 'old_string', after: 'new_string', path: 'file_path' } }   // render: 'diff' 时用
```

- `render` 缺省时：能配出 diff 就渲染 diff，否则渲染 markdown 输入框。
- `fields` 给定时**只显示**列出的字段（未列出的参数不会出现在面板里）。
- 配置行里可以简写成字符串：`fields: ['command', { param: 'cwd', title: '工作目录' }]`。

### 计算字段：把参数之外的东西放进卡里

`diff.before` / `diff.after` / `diff.path` 平时填的是**参数名**（宿主取 `args[名字]`）。它们与字段的 `value` 一样，也可以填**函数**：宿主在弹卡前用这次调用的 `exec` 调它，把返回值当作文本。

```js
ctx.hitl.protect('update_index', {
  title: '更新知识树索引',
  fields: [
    { param: 'content', title: '新索引正文', render: 'markdown' },
    { param: 'index', title: '索引文件的变化', render: 'diff', editable: false,
      // before 读磁盘上的旧索引，after 由新正文推出来——两者都不在参数里
      diff: { path: 'index.md',
              before: async exec => readIndexFile(exec),
              after: exec => `# 知识树索引\n\n${exec.arguments.content}` } },
  ],
})
```

- 字符串形式的 `diff.path` 若**不是**某个参数名，就当作字面路径使用：被改的文件常常不是这次调用的参数。
- 函数可以是 async；每个字段的解析上限是 `resolveTimeoutMs`（默认 5s）。
- **解析失败不阻断**：函数抛错或超时，只会把**那个字段**变成一行 `⚠️ 无法解析该字段：…`，卡照常弹出、人照常决策。整个解析过程坏掉时，提案退回到"参数原样"，而不是拒绝调用。
- wire 格式与浏览器半都没有变化：diff 的两侧本来就在帧里，前端只是照常渲染。
- diff 的每一侧超过 `maxDiffLines`（2000 行）会被截断并标注，避免整文件 diff 变成无上限的一帧。

### 倒计时的三种结局

`countdown.action` 决定倒计时归零后宿主怎么判：

| action | 工具是否执行 | Agent 看到 |
|---|---|---|
| `approve` | 执行 | 无额外消息（工具正常返回） |
| `reject` | 不执行 | `Error: HITL: no human decision arrived within Ns, so tool "x" did not run (timeout policy: reject).` |
| `notify` | 不执行 | `Error: HITL: no human decision arrived within Ns, so tool "x" did not run. Tell the user this call timed out and wait for an explicit instruction before running it.` |

`freezeOnInteract`（默认 `true`）：用户一旦聚焦或编辑任何输入框，客户端会请求宿主**暂停倒计时**；
失焦即恢复。暂停有上限（插件配置 `holdGraceMs`，默认 5 分钟），防止关掉页面把工具永久卡住。

超时不是用户做的决定，所以面板**不会在归零瞬间消失**：它会停约 5 秒，倒计时 chip 转成「已超时，等待宿主处理」、
按钮与输入框置灰、底部显示「已按超时策略处理」，然后才收起——否则你只会看到卡片凭空不见了。
用户自己点的那三个按钮则是立刻收起（那是他自己按的）。

---

## 5. 决策语义（用户点了什么，Agent 收到什么）

| 用户动作 | 工具是否执行 | Agent 收到 |
|---|---|---|
| 【同意】 | 执行 | 工具正常结果 |
| 改了文本后【修改】（默认 `modify.mode: revise-request`） | **不执行** | `Error: HITL: the user revised the proposal, so tool "x" did not run. Re-issue the call with these changes:` + 每个改动字段的 `- param: 新文本` |
| 改了文本后【修改】（`allow-and-inform`） | 执行 | 工具正常结果 + 一条紧随其后的 user 消息，内容是用户改后的文本 |
| 【拒绝】 | 不执行 | `Error: HITL: the user rejected tool "x" and it did not run.`；填了反馈栏则是 `… User feedback: <原文>` |
| 倒计时 / 无决策端 / 请求被撤回 | 见 §4 与 §7 | 上表里的对应文案；撤回时返回的是 DSH 的规范取消结果 |

> **为什么【修改】默认不让工具执行？** DSH 目前不允许在执行前改写工具参数
> （`PreToolDecision` 只有 `allow` / `deny` / `cancel` / `ask`，改写参数仍是 proposed 状态的设计）。
> 所以「修改」是把用户改后的内容**交回 Agent**，让 Agent 用新参数重新发起调用——语义最诚实、日志也自洽。
> 如果你的工具本来就能接受"先执行、再被告知修改"（例如只是记录/展示类），把 `modify.mode` 设为 `allow-and-inform`。

所有拒绝/修改文案都带 `HITL:` 前缀，方便在会话记录里检索；错误码分别是
`HITL_REJECTED` / `HITL_REVISED` / `HITL_TIMEOUT` / `HITL_UNAVAILABLE`。

---

## 6. 面板行为

- **落点**：会话输入区（composer）座位，和 DSH 自带的审批面板、提问面板同一个位置——这是"agent 卡住等你决定"的既有位置。
- **折叠**：标题右侧的「收起 / 展开」按钮把**整个待决策提案**收起来，只留标题、倒计时和决策按钮（图标按"可收/可展"的方向：展开时 ∨、收起时 ∧），
  这样面板不会挡住上面的会话上下文。折叠是**会记住的**：收起一次，后面的请求也默认收起；
  折叠状态下按【拒绝】而该挂载配了反馈栏时，面板会先展开并把焦点放到反馈框，不会丢掉你的话。
- **优先级**：HITL 决策优先于审批/提问面板；同一会话里同时有多个待决策时，**最早的先显示**，面板右上角提示"另有 N 项待决策"。
- **倒计时**：位于**底部按钮行左侧**（和【拒绝】【同意】同一行，顶到最左），是一枚**醒目的 chip**（不是浅灰小字）：
  正常态实底 + 加粗等宽数字，剩余 ≤10 秒转为警示色并轻微脉动（遵循 `prefers-reduced-motion`），
  暂停态弱化样式，超时态错误色并显示「已超时，等待宿主处理」。归零后按钮禁用，
  面板再停留约 5 秒并写出「已按超时策略处理」，然后才收起。
- **倒计时永远是宿主的数字**：每一帧（新请求、重连 snapshot、client 模块热重载后的重发）携带的都是
  宿主**当下**算出的剩余时间（宿主半的 `liveRequest()` 投影 + 前端每次收到都重新基准化时钟）。
  所以刷新页面、切标签页、热重载都不会让倒计时"退回满值"，也不会出现
  「界面还剩 10 秒、宿主已经判超时」的错位。
- **交互即暂停**：聚焦/编辑任何输入框时客户端向宿主申请**冻结倒计时**，宿主同意后才显示「已暂停（交互中）」——
  显示与宿主时钟一致，剩余时间真的停住；失焦即恢复，并受 `holdGraceMs`（默认 5 分钟）上限保护。
  重连后宿主下发的 snapshot 会带上 `countdown.held`，暂停状态不会因为刷新而假装还在暂停。
- **markdown 字段**：**默认停在【预览】**（决策面板先给人看结果，源码是次一级的信息），
  `预览 / 编辑 / 并排` 三个视图可切换。渲染器是本插件自带的受控子集
  （GFM 表格与列对齐、任务列表、标题、列表、引用、围栏代码、行内代码、粗斜体、删除线、链接、自动链接、图片、分割线、段落），
  行内代码与配色对齐宿主 markdown（沿用 `--dsw-alias-markdown-inline-code`、`--ds-font-family-code`）。
  **先转义再生成标签**，源文本里的 HTML 不会变成标签；`javascript:` 之类的链接 / 图片目标会被丢弃。
- **字段头说的就是控件现在能做到的事**：字段标题旁的小字标「可编辑 / 只读」，它由**和渲染区同一个判断**得出
  （`isFieldEditable`）——字段自己说 `editable: true`，但面板正在提交 / 已提交 / 已超时时，渲染区已经变成只读块，
  小字也同步变成「只读」，不会出现"标着可编辑、点不动"的状态。
- **只读字段**：`editable: false` 的字段**不会**渲染成可输入控件——`text` 渲染成块状只读区，
  `markdown` 只保留 `预览 / 并排` 且**页签里没有【编辑】**，标题旁标「只读」。
  【并排】左边的源码窗格是**块状只读区（可选中、可复制）**，不是 `disabled` 的输入框——
  浏览器里 disabled 框里的字既选不中也复制不了，那等于把内容摆出来又不让人拿走。
- **输入框自适应**：单行内容只占一行高，随内容长高，到 320px 封顶后框内滚动；从不在面板里铺满一大片空白。
  增高发生在**绘制之前**（layout effect），否则会有一帧"1 行高"把提案区撑矮、被浏览器把滚动位置夹回顶部。
- **切视图不丢位置**：点【编辑】/【预览】/【并排】共享同一个**源码行锚点**（切换前记录、绘制前在所有可见窗格还原），
  同时保留提案区外层滚动位置，长提案在中间切换视图不会跳回顶部。
  **并排时同步滚动**：滚动任意一侧，另一侧会跟到同一源码行（渲染块带 `data-line`，折行的源码行用隐藏的排版镜像测量）。
- **diff 字段**：左右分栏、只读、行号对齐，新增/删除分别用 `--dsw-alias-code-diff-added` / `-deleted` 着色；
  任一侧超过 2000 行时不做对齐，改为左右原文对照并提示。
- **多窗口**：所有打开的标签页都会收到同一请求；**先决策者生效**，其他标签页收到 settled 帧后自动收起面板。
- **刷新/断线**：页面重连后宿主会下发一次 snapshot，待决策项重新出现，不会丢。
- **样式**：只用 DSH 主题令牌（`--dsw-alias-*`），跟随明暗主题；面板自带 error boundary，出错时降级成一行提示而不是把输入区弄白。

### 6.1 子代理（subagent）调用的落点

子代理调用的工具**同样会被拦**（同进程子代理，见下表），但那一次调用发生在**子会话**里，
而 DSH 的待决策值是**按会话归属**的：只有"你正在看的那个会话"有请求，面板才会接管它的输入区。
所以本插件给每个请求做**两份归属**：

| 归属 | 作用 |
|---|---|
| 发起调用的会话 | 你点进那个子代理会话（对话里的子代理卡片 → 打开子会话）时，面板就在那里 |
| **你当前正在看的会话** | 无论你在看哪个会话，面板都出现在你眼前的输入区；标题行标出「来自子代理会话 4e05464d5b7d」并给一个【前往该会话】 |

- 两份归属是**同一个请求**：在哪一处决策都结算同一次调用，先答的先算；面板里的「另有 N 项待决策」按全部待决策计算。
- 你切换会话时，这份"跟随"归属会自动迁移（客户端订阅宿主的 main-view 绑定源），不需要刷新页面。
- 为什么必须做：DSH 侧栏那一行的状态点只认内置的 `approval / plan-review / question` 三种种类，
  本插件的 `kind: 'hitl'` 不在其中，所以**子会话那一行不会有任何红点**；
  没有"跟随"归属时，一个子代理的挂载调用会静默等到倒计时结束。

**会触发吗？**（在本机 profile 实测过一次，2026-04）

| 子代理后端 | 是否触发 | 说明 |
|---|---|---|
| `spawn` / `fork`（同进程，`subagent-in-process-driver`） | **会** | 子代理就是同进程里的另一个 agent，工具流水线是同一条；本插件的监听器没有 agent 作用域标签，按 `scopeTarget` 的规则"未打标签的监听器一律放行" |
| `dsh-sdk` / `acp` / `claude-code` / `codex`（跨进程） | **不会** | 它们的工具调用在**另一个进程**里发生，根本不经过 DSH 的 `tools/pre-execute`；只有 `subagent` 这个**调用本身**能被挂载拦住 |

**触发之后会发生什么**：子代理那一次调用停在门禁上（它的 turn 卡住），父代理的 `subagent` 调用在等子代理，
于是**整轮对话一起停**——你在界面上看到的可能只是"子代理还在跑"。
等待期间可以在面板上作答；超时按该挂载的 `countdown.action` 结算，子代理会收到一条工具错误，形如

```
Error: HITL: no human decision arrived within 75s, so tool "glob" did not run. Tell the user this call timed out and wait for an explicit instruction before running it.
```

（事件里带 `error: {name:'HitlTimeout', code:'HITL_TIMEOUT'}`），之后由它自己决定汇报还是重试。
**建议给可能被子代理调用的挂载配 `countdown`**：没有倒计时就是无限等，而子代理那边没有人会替你点。

### 6.2 帧级兜底提示（`shell.overlay`）

输入区座位并不是"挂载了就能被看到"：没选会话、主面板切到了插件页、被更高优先级的宿主面板占用、
**或者被一个全屏模态盖住**（设置面板就是：它是一个 `z-index:1000` 的 body portal，
而对话和输入区**仍然挂在后面**，并没有卸载）——这些情况下请求都需要另一个落点。
本插件另外注册了一个 **root 作用域的浮层**（`shell.overlay` 里的 `dsh-hitl.notice`，加法式注册，不替换任何内置条目）：

- 出现条件 = 有可决策的请求，**且**（没有输入区座位 **或** 座位上的面板已经够不着了）。
  "够不着"由面板自己**每秒做一次命中测试**得出（`document.elementFromPoint` 打到面板之外 = 被盖住/被裁剪/滚出视口），
  而不是靠猜会话状态；面板一旦真的在眼前，浮层立刻让位，绝不双份显示。
- **能被盖住也看得见**：浮层会用 `popover="manual"` + `showPopover()` 提升到浏览器的 **top layer**，
  于是 `z-index:1000` 的模态也压不住它（不支持该 API 的环境退化成 shell 浮层里的固定定位，此时模态仍会盖住它）。
- 显示条数、工具名、来源（本会话 / 子代理会话）和宿主倒计时；最多列 3 条，其余收成「另有 N 条」。
- 直接提供【同意】【拒绝】这两条不需要编辑的路径 +【前往该会话】；
  「修改」和带原因的拒绝仍然在会话面板里做。
- 自身包在 error boundary 里，且 failure 时**渲染 null**：一个盖在全帧上的组件坏掉时必须消失，而不是留一个空盒子。

### 6.3 界面语言

面板跟随**应用当前语言**，不是"跟着挂载方"也不是"写死中文"：

- **当前语言从哪来**：先看用户在 设置 → 通用 → 语言 里的选择（持久化在 DSH 设置里，跨浏览器生效）；
  没选过就看浏览器——`navigator.languages` 里第一个能匹配**已注册语言**的标签（先整串匹配，再退回主语言标签，
  所以 `zh-CN`、`zh-TW`、`zh-Hans` 都命中 `zh`），都不匹配就用 **English**（DSH 的 `FALLBACK_LOCALE`，
  理由是"没点名任何已注册语言的读者最不可能读中文"）。所以：**中文浏览器→中文面板，其它语言（日/德/法/…）→英文面板。**
- **键级回退链**：当前语言字典 → 各语言的 `fallback`（语言包声明）→ `en` → 公共命名空间 → 最后才是**键名本身**。
  本插件的 zh / en 字典**键集完全一致**（有测试锁住），所以不会漏出键名；
  即使装了第三种语言包（界面本身变成日文等），本插件的文案也会落到**英文**，而不是显示 `label.countdown` 这种东西。
- **切换语言立即生效**，不需要刷新页面（slot 的 locale 绑定与字典注册都会推进 revision，已渲染的座位会重取文案）。
- **插件列表里的名字/简介**走 DSH 的另一条通道：包里的 `locale/<语言>.json`，形状必须是
  `{"meta":{"title":…,"description":…}}`，且 `exports` 里要有 `./locale/*.json`、`files` 里要有 `locale`。
  缺任一项，卡片标题就静默退回包名 `dsh-hitl`（本仓库有测试盯着这件事）。
- **不会被本地化的东西**：`protect()` 的 `title`、`labels`、字段 `title`/`description`（那是挂载方自己的文案）、
  工具名，以及提案里的**参数原文**。想给中英双语标题，目前只能由挂载方按语言分别传字符串。
- **宿主半给模型看的文本固定英文**（拒绝理由、超时提示、修订说明），与 DSH 其它执行前策略一致——
  它进的是模型的上下文，不是人的界面。

### 6.4 移动端 / IM 审批：走官方问答通道

只要组合里有 DSH 官方的 `userQuestions` 服务，每个待决策请求还会被发成一条普通的
`user-questions/request` 问题；本插件里没有平台专用代码。

- **一条紧凑的卡片**：`mobile.format` 选择发送的文本格式。默认 `plain` 把 markdown 子集压平成纯文本，
  适合不能渲染富文本的平台；`markdown` 保留受控的 Markdown 渲染（标题、强调、列表、表格、行内代码、代码块、链接），
  适合 QQ 这类把问题按 Markdown 消息发送的适配器。HTML 标签会被去掉，不安全链接只保留文字。
  diff 压成
  `change path (+N -M)` 加变更行，再对整个消息做上限控制（`mobile.maxChars` / `maxLines`，默认 600 / 12）。
  被截断时卡片末尾带 `…`，并多出【查看全文】选项（`mobile.labels.full`）；选中后会按放大后的预算
  （`expandedMaxChars` / `expandedMaxLines`）重新发一次同一请求。内联按钮仍取决于适配器/平台
  （QQ 群聊可能降级为编号文本回复）。
- **动作**：选项是【同意】和【拒绝】（挂载的 `buttons` 覆盖标签，没设的取 `mobile.labels`）。
  选中后与网页面板走同一个 pending 请求、同一套恰好一次的结算；直接回复文字会作为拒绝反馈交给模型。
  修改字段仍然在网页面板里做。
- **任意适配器都能接**：问题携带发起会话的 agent，哪个适配器拥有该会话绑定的聊天窗口
  （QQ 机器人、飞书/Lark 适配器等），就由它带着自己的内联按钮发出去并把官方答案带回来。
  本插件不保存聊天 id，也不知道平台名字。
- **同一会话一次一个问题**：一个会话里同时有多个 pending 时，最早的先拿到移动端问题，前一个结算后才发下一个；
  网页面板仍显示整个队列。
- **跨端结算**：网页作答会 abort 官方问题（适配器撤回或忽略自己的卡片）；移动端作答会结算 HITL 请求并让网页面板关闭。
  DSH `0.4.0` 起，用户直接关闭没有工具调用 ID 的官方问题卡会以 `ASK_CANCELLED` 拒绝该问题；HITL 把它当作正常撤回而不是错误，自己的待决策卡继续等待浏览器/移动端或倒计时结算。
  倒计时、hold 与超时策略仍然只有 HITL 宿主的一个计时器，问题的 `signal` 跟随请求结算。
- **失败关闭不变**：`whenUnavailable: reject` 现在只在**没有任何**决策入口（没有已连接浏览器，也没有移动端 answerer）时拒绝；
  如果官方问题调用在 answerer 接受前就失败且没有浏览器连接，这次调用以 `HITL_UNAVAILABLE` 拒绝。
- **子代理请求**：官方 `userQuestions.ask` 不接受 subagent 调用者，所以子代理发起的 HITL 请求只在网页面板里处理；
  组合里没有 `userQuestions` 服务时，这条桥接自然不存在。

---

## 7. 安全模型与失败关闭

- 面板与宿主之间是**本插件自己的一条同源 HTTP 通道**：`GET <endpoint>/events`（SSE 下行，连接即收 snapshot）
  + `POST <endpoint>/decide`（JSON 上行）；插件设置页另外读 `GET <endpoint>/config`（当前保护的工具与文件摘要）。
  默认 `endpoint = /dsh-hitl`。
- 通道由**每进程一个随机令牌**保护：令牌通过 DSH 的结构化 index 注入行
  （`webserver/index-inject` 的 `{kind:'global'}`）写进页面 `window.__DSH_HITL__`，不写日志、不落盘。
- 服务端还会校验：来源必须是回环地址；POST 必须带 `content-type: application/json` 与
  `Origin`（有的话）与 Host 同源；请求体上限 256 KiB；令牌比较用 `timingSafeEqual`。
  这些检查挡的是"本机别的网页"（CSRF / DNS rebinding），不是本机进程——本机进程本来就能读 `~/.dsh`。
- **没有任何决策入口时默认 fail-closed**：既没有已连接浏览器、也没有移动端 answerer 时，挂载在 HITL 上的工具会被拒绝，
  模型看到 `Error: HITL: no browser or mobile answerer is connected to decide, so tool "x" did not run (fail-closed).`。
  想让它在无人值守时一直等，把 `whenUnavailable` 设为 `wait`。
- 插件在没有任何 Web 服务的组合里（headless/TUI）**仍然激活并继续拦**——"没有 UI 就不拦"不是本插件的语义。

### 7.1 安全边界：HITL 拦得住什么、拦不住什么

- **它拦的是"这一次调用在真正执行之前"，不是世界状态。** 如果工具在自己的执行层已经产生了副作用（并发竞态、异步落盘、
  已经发出去的外部请求），拒绝只能阻止"接下来"，回滚不了"已经"——**HITL 不是事务，也不是沙箱**。
- 所以实际安全程度取决于两件事：**① 你的 matcher 覆盖了多危险的操作；② 工具是否把不可逆动作放在最后一刻。**
  把 `bash` / `write` / `edit` 这类"入口即危险"的工具挂上是对的；若某个工具的风险要到执行中途才出现，HITL 只能替你决定"要不要开始"。
- **用户的同意 ≠ 越权**：同意之后沙箱、guard、hooks、审批照常随后生效（§8）；反过来，别的执行前策略也可能**先于**本插件拒绝——
  实测过一次：`fs-observation-policy` 在用户点【同意】之前就把调用挡了，HITL 连面板都没弹（见 §8）。
- **`whenUnavailable: wait` 是 fail-open**：没有任何决策入口时会一直等，没配 `countdown` 就是等到会话结束。
  想让"无人值守也不卡死"，用默认的 `reject`，或者 `wait` + `countdown`（挂载时宿主会对这种组合给出警告）。
- **本机信任边界**：决策通道、`/config` 与 `/status` 都只认回环地址；`/config` 还需要页面令牌。同机任意进程可以读 `/status`，它只含**挂载列表**与**待决策的
  工具名 / 会话 id / 剩余毫秒 / 是否暂停**——**没有工具参数，也没有令牌**。要把这个口子量准：同机进程本来就能读
  `~/.dsh/sessions/**` 的会话日志，而那里有完整的工具参数，所以 `/status` 的暴露面是它严格更小的子集。
  这个口子是有意保留的：没有它，在终端里回答"HITL 现在拦着什么"就只能靠翻页面。

---

## 8. 与其他执行前策略的关系

- 本插件用 `tools/pre-execute` 且 `prepend: true`，也就是**先问人**；用户同意后，
  沙箱、guard、hooks、审批等其它策略照常随后生效。**用户的同意不等于越权**。
- 因此可能出现"用户同意了，但工具仍被沙箱/守卫拒绝"——这是设计使然，不是 bug。
- **反过来也成立**：别的执行前策略可能在**本插件之前**就拒绝，此时 HITL 面板根本不会出现——所以"没弹面板就直接执行了/就失败了"
  两种现象都要先看别的策略。实测过一次：`fs-observation-policy` 要求"重写已删除文件前先重读"，
  它在用户点【同意】**之后**把调用挡了下来（面板照常弹过），也在另一轮里**先于**本插件直接拒绝（面板没弹）。
- 本插件只做"执行前问人"，不改变工具参数、不改变工具结果。

---

## 9. 已知限制

- **不能改写工具参数**（见 §5），所以【修改】默认走"拒绝并交回修改内容"。
- **HITL 不是副作用边界**（见 §7.1）：它拦的是"调用开始之前"，回滚不了已经发生的副作用；安全性取决于 matcher 覆盖面与工具自身的设计。
- **`fileProtect` 也不是沙箱**（见 §4）：它只认 `presentCall`、路径参数、shell 命令启发式和 fs intent 能暴露的路径；不经过这些通道的插件、用变量拼出的命令路径、跨执行主机调用都不在覆盖范围内。它默认只保护变更，不保护读取。
- **挂载文案不本地化**：`title` / `labels` / 字段标题都是挂载方给的字符串，本插件不翻译，也不接受 `{zh, en}` 映射（见 §6.3）。
- **不写会话审计事件**：DSH 不允许插件追加新的事件类型，决策痕迹只存在于工具结果（和 `allow-and-inform` 的那条 user 消息）里。
- **完整面板只有 Web 端有**：IM/QQ/飞书/Lark 适配器通过 DSH 官方的 `user-questions/request` 通道拿到紧凑的纯文本问题
  （同意、拒绝、查看全文、直接回复文字作为拒绝原因）；修改字段和并排 markdown 编辑仍然需要 Web 面板。
  官方问答服务不接受子代理调用者，所以子代理发起的请求不会推到移动端。
- **只支持 Web 界面同源部署**（页面与插件路由同一个 `dsh web` 地址）；Desktop 的 worker 形态未验证。
- `allow-and-inform` 模式下的那条 user 消息是按 `createUserMessage` 的形状手工构造的
  （`{id, role:'user', source:{kind:'user'}, content}`），因为纯 JS 插件不能 import 宿主工厂。
- 面板不注册全局快捷键（避免抢宿主 Enter/Esc）；请用鼠标点按钮。
- **跨进程子代理不受本插件管辖**（见 §6.1）：`dsh-sdk` / `acp` / `claude-code` / `codex` 后端里的工具调用不经过
  `tools/pre-execute`，只有 `subagent` 调用本身能被挂载拦住。
- **帧级浮层不是完整面板**：它只能【同意】/【拒绝】（不带原因），「修改」和「带原因的拒绝」需要在会话面板里做。
- **子代理请求会让父代理一起等**：这不是本插件能改的——父代理在等子代理返回，子代理在等你的决策。

---

## 10. 故障排查

| 症状 | 原因 / 处理 |
|---|---|
| 工具直接被拒绝，提示 `no browser ... connected to decide` | 页面没连上决策通道，且没有移动端适配器接手官方问题：装完插件后**刷新一次页面**，或确认该会话的 IM 适配器已启用；确认浏览器控制台没有 401 |
| 面板一直不出现，工具一直卡着 | 该请求的会话不是你当前正在看的会话。本插件会把请求同时挂到你正在看的会话上（§6.1），所以正常情况下不会发生；真的没出现时，看帧级浮层（§6.2），或切到发起会话 |
| 子代理的调用没人管 / 子代理卡住整轮对话 | 预期行为：同进程子代理的调用会真的拦下来，父代理一起等（§6.1）。给它配 `countdown`，或在面板/浮层上作答 |
| 跨进程子代理里的工具完全不拦 | 预期行为（§6.1）：那些工具在别的进程里跑，不经过 `tools/pre-execute` |
| 侧栏子会话那一行没有红点 | 预期行为：DSH 的侧栏状态点是编译期闭集（`approval/plan-review/question`），本插件的 `kind: 'hitl'` 不在其中。用输入区面板或帧级浮层 |
| `countdown` 不生效 | 检查 `seconds` 是正整数、`action` 是三个取值之一；非法配置会在宿主日志里给出 `dsh-hitl:` 警告并退化成"不限时" |
| 改了配置没反应 | patch 覆盖是**整份 config 替换**；确认 `id: hitl` 这一行的 config 完整 |
| 装了插件但宿主半没起来 | 看 dsh 的 stderr：行加载失败不会让 dsh 退出，日志里会出现 `dsh-hitl: ...` 或行 id 的报错 |
| 升级插件版本后行为没变 | 替换已安装包需要**重启 dsh**（插件管理器不会让新版本就地生效） |
| 改了插件代码但行为没变 | **浏览器半**（`client.js`）会被客户端热重载自动拾取；**宿主半**（`index.js`、`lib/`）受 Node 的 ESM 模块缓存影响，`禁用→启用` 这一行**不会**重新加载代码，必须**重启 dsh** |
| 文件保护没生效 | 先看 `/status` 里的 `fileProtect`：`enabled` 是否打开、`paths` 是否列出规则、`source` 是 `config` 还是 `api`。再确认触发的是**变更**而不是读取；shell 命令里用变量拼出的路径或直接做文件 I/O、不经过 fs intent 的插件可能看不到；跨执行主机调用不参与本机路径匹配 |
| 想一眼看清宿主状态 | `curl -s http://127.0.0.1:3081/dsh-hitl/status`（仅回环、无需令牌、只读）：返回当前连接的浏览器数、本进程签发过的令牌数、正在挂载的工具、`fileProtect`（`enabled`、`bash`、`paths`）、待决策列表（含实时剩余毫秒与是否暂停），以及移动端桥接状态（`enabled`、`service`、`active`、`queued`、`asks`、`lastError`）。它不含令牌、不含任何工具参数 |

宿主半的诊断日志统一带 `dsh-hitl:` 前缀（非法挂载、丢连接、通道拒绝等）。

---

## 附录 · 协议（想自己写 UI 的话）

下行（SSE，`data: <json>`）：

```jsonc
{ "type": "snapshot", "version": 1, "requests": [Request, ...] }   // 连接即发
{ "type": "request", "version": 1, "request": Request }            // 新的待决策
{ "type": "settled", "version": 1, "id", "outcome": "user|timeout|abort|host" }
{ "type": "holdAck", "version": 1, "id", "held": true, "expiresAt": 1712 }
```

`Request`：

```jsonc
{ "id", "sessionId", "toolName", "callId?", "title?", "layout", "labels": [],
  "fields": [ { "param", "title", "description?", "render", "editable", "labels": [],
                "value"?, "truncated"?, "diff"? { "path?", "oldText", "newText" } } ],
  "buttons": { "approve"?, "modify"?, "reject"?, "feedback": { "enabled", "prompt"?, "required" } },
  "countdown": { "remainingMs", "action", "freezeOnInteract" } | null,
  "createdAt" }
```

上行（`POST <endpoint>/decide`，`Authorization: Bearer <token>`）：

```jsonc
{ "type": "decide", "id", "decision": { "kind": "approve" } }
{ "type": "decide", "id", "decision": { "kind": "modify", "fields": [{ "param", "text" }] } }
{ "type": "decide", "id", "decision": { "kind": "reject", "feedback"?, } }
{ "type": "hold",   "id", "held": true }
```

应答：`{ ok: true, accepted: true, held?, expiresAt? }` 或
`{ ok: false, code: "unauthorized|bad-payload|unknown-request|already-settled|host-gone", message }`。

---

## 附录 · 文件结构

```text
dsh-hitl/
├── index.js               1209   宿主半：服务 + 门禁 + 文件保护 + 倒计时/持握 + 移动端问题桥接 + SSE/决策路由 + 配置摘要路由 + 令牌注入
├── client.js              2656   浏览器半：决策面板 + 帧级浮层 + 插件设置页保护概览（自包含 classic script，无 import）
├── detail/                       应用内「概述」页文档、截图（随包发布）
│   ├── OVERVIEW.md
│   └── OVERVIEW.zh.md
├── lib/                          宿主半的纯逻辑：不碰 Cordis、不碰 DOM，可单独跑测试
│   ├── protocol.js         195   帧与上行校验、上限、错误码（协议规范的唯一出处）
│   ├── resolve.js          363   matcher 编译（名字/通配/RegExp/谓词）、挂载选项归一化与诊断
│   ├── fields.js           449   默认提案推导、diff 配对、计算字段解析、决策 → 模型可见文本
│   ├── files.js            651   受保护路径归一化、变更路径提取、shell 扫描、glob/符号链接匹配与受保护卡片字段策略
│   ├── mobile.js           362   紧凑移动端视图（纯文本或 Markdown）、diff 摘要、配置与答案映射
│   └── pending.js          217   待决策状态机（可注入时钟）：倒计时、持握、恰好一次的结算
├── locale/                       插件列表里的名字与简介（形状必须是 {"meta":{...}}，见 §6.3）
│   ├── en.json               7
│   └── zh.json               7
├── docs/                         截图源文件，**故意不进 npm 包**：README 改为链接 landing page
├── tests/                        零依赖 Node 测试，共 236 个用例
│   ├── client.test.js      963   （77）浏览器半的纯函数 + store / connection / seat
│   ├── fields.test.js      387   （37）提案推导、计算字段与决策文本
│   ├── files.test.js       741   （34）文件保护配置、路径匹配、受保护卡片字段、宿主门禁与 fs intent 兜底
│   ├── mobile.test.js      450   （22）移动端摘要 + Markdown 模式 + 官方 user-questions 桥接
│   ├── pending.test.js     240   （18）状态机（注入时钟，无真实等待）
│   ├── resolve.test.js     224   （22）matcher 与选项归一化
│   ├── protocol.test.js    117   （16）帧与上行校验
│   ├── docs.test.js        121   （5）两份 README、landing page 链接，以及上面这张表里的每个数字
│   └── manifest.test.js     87   （5）包元数据与 locale 资源形状
├── .github/workflows/release.yml     tag-triggered publish via npm trusted publishing (OIDC)
├── package.json             69   清单：exports / dsh.bundle.patch / dsh.client / icon
├── cordis.patch.yml         18   bundle 的配置层（插入 id 为 hitl 的那一行）
├── icon.svg                  6   插件列表图标
├── LICENSE                       MIT
├── README.md                     本文档（英文版）
└── README.zh.md                  本文档的中文版
```

**改哪个文件，怎么生效**（和 §10 的排错表是同一条规则）：

| 文件 | 属于哪一半 | 改动如何生效 |
|---|---|---|
| `index.js`、`lib/*.js` | 宿主半（Node） | 必须**重启 dsh**。Node 的 ESM 模块缓存不会因为"禁用→启用这一行"而失效 |
| `client.js` | 浏览器半 | **客户端热重载**自动拾取（宿主每 500ms stat 一次各行的 client 产物并广播 `/plugins/events`），不用刷新页面 |
| `locale/*.json` | 插件列表元数据 | 插件管理器重读元数据时生效（打开插件页 / 重启 dsh） |
| `docs/*.png` | 截图源文件 | 只留在仓库里；发布的包里不再包含（见附录说明） |
| `package.json`、`cordis.patch.yml` | 清单与配置层 | 需要重启或重新加载该行；已安装包不会被就地替换 |
| `tests/*.js` | 开发期 | 不参与运行，只由 `npm test` / `node --test` 执行 |

**为什么长这样**（三条约束，改代码前先看）：

- `client.js` **必须**是一个自包含的 classic script。DSH 把它原样作为 `/plugins/dsh-hitl/client.js` 提供给浏览器，
  入口固定是 `window.__ModuleLoader__.load({ id, factory(require) })`，只能从模块表里取 `react`，
  **不能** import 任何 `@deepseek-ai/*` 客户端包（没有打包步骤会替你解析它们）。
  所以 markdown 渲染器、并排 diff、倒计时、面板样式全部写在这一个文件里，CSS 只用 `--dsw-*` 主题令牌。
- `lib/` 是宿主半专用的纯模块。浏览器半**不能** require 它们，宿主半也不在其中引入 Cordis 或 HTTP——
  这样每个模块都能被 `node --test` 直接跑，协议/状态机的行为不依赖运行时。
- `client.js` 的纯逻辑通过工厂返回值的 `__test` 暴露给测试：`tests/client.test.js` 用桩
  `window.__ModuleLoader__` + 桩 React 加载**真实的** `client.js`，所以浏览器半的逻辑改动同样有回归保护
  （markdown 渲染、diff、时钟、落点归属、座位可见性都在里面）。

---

## 开发与自测

```sh
node --check index.js client.js lib/*.js     # 语法
npm test                                     # 236 个纯函数/状态机/通道/文件保护用例，零依赖
npm run check                                # 上面两步合起来（语法 + 全部用例）
```

每个文件的作用、行数、以及"改它之后要不要重启 dsh"见上面的
**附录 · 文件结构**（目录不在下面重复第二遍，避免两处描述走偏）。

本插件的宿主半与浏览器半的约定以 `lib/protocol.js` + `tests/protocol.test.js` 为准。
