# 配置与接口参考

本文是 [README](../README.zh.md) 的详细参考，覆盖安装后的配置、服务 API、全部挂载选项与决策语义。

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

