# DeepSeek Harness 人工审核

[![npm version](https://img.shields.io/npm/v/dsh-hitl)](https://www.npmjs.com/package/dsh-hitl) [![license](https://img.shields.io/npm/l/dsh-hitl)](LICENSE)

[English](README.md) | 中文 · [访问网站](https://yunpengdon.github.io/dsh-hitl-landing/) · [Wiki](https://yunpengdon.github.io/dsh-hitl-wiki/)

> 让 AI 在动手之前，先问你一句。

`dsh-hitl` 是 DeepSeek Harness (DSH) 的插件。AI 要改动文件、执行命令或调用其他工具时，如果这一步被保护，它会先停下来弹出一张确认卡：看清要做什么，再选择同意、修改或拒绝。也能在 QQ、飞书等聊天窗口里处理。

## 它能做什么

- **操作前确认**：把任意工具调用挂上人工审核，执行前先看提案。
- **三种决定**：同意执行、修改提案后交回 AI 重新提交，或带原因拒绝。
- **按工具或文件保护**：可以保护工具名、文件、文件夹和通配符路径。
- **移动端可用**：通过 DSH 官方问答通道，把确认卡发到 QQ / 飞书。
- **不会误放行**：没有可用的决策入口时默认拒绝。

## 在插件页查看

在 DSH 侧栏打开「插件 → 人工审核」：

- **概述**页显示这个插件的用途、截图和使用说明；
- **设置**页显示当前受保护的工具、受保护的文件和 QQ / 飞书等移动端状态。这块目前是只读摘要；要增删受保护的工具或文件，请与 AI 对话，让它帮你修改 DSH 配置里的 `hitl` 项。

## 安装

```sh
dsh plugin --profile <你的 profile> add dsh-hitl
```

装好之后**刷新一次 Web 页面**。也可以从 GitHub 安装（`github:YunpengDon/dsh-hitl`）、从本地目录安装，或在 DSH 的插件管理页安装。

## 快速上手

### 在 DSH 配置里保护工具和文件

在 profile 的 `cordis.patch.yml` 中给 `hitl` 这一行配置要保护的内容：

```yaml
- id: hitl
  config:
    protect:
      - tool: bash
        title: 执行命令前确认
        reject: { feedback: true }
    fileProtect:
      enabled: true
      paths:
        - path: ~/notes/**
          label: 我的笔记
```

### 在自己的插件里挂载

```js
export const inject = ['hitl']

export function apply(ctx) {
  ctx.hitl.protect('bash', {
    title: '这条命令要执行吗？',
    reject: { feedback: true },
  }, ctx)
}
```

## 做出决定之后

| 你的操作 | 结果 |
|---|---|
| 同意 | 工具继续执行 |
| 修改 | 本次不执行，修改后的内容交回给 AI 重新提交 |
| 拒绝 | 工具不执行，原因会交给 AI |
| 倒计时结束 | 按配置自动同意、自动拒绝或告知 AI |

## 安全与限制

- 确认卡只负责在操作开始前询问，**不是文件备份或撤销按钮**；同意后沙箱和其他策略仍然生效。
- 文件保护依靠路径参数、shell 命令字符串和文件系统 intent，只是执行前的守卫，不是沙箱。
- 配置页目前只读；修改保护范围请与 AI 对话，让它帮你改 DSH 配置。
- 跨进程子代理的工具调用不经过这道门禁。

## 更多文档

- [完整配置与接口参考](https://github.com/YunpengDon/dsh-hitl/blob/main/docs/config.zh.md)
- [高级使用、移动端、安全与排错](https://github.com/YunpengDon/dsh-hitl/blob/main/docs/advanced.zh.md)
- [协议、文件结构与开发](https://github.com/YunpengDon/dsh-hitl/blob/main/docs/development.zh.md)

## 兼容性与开发

已在 DSH `0.4.0-rc.1` 上验证；插件不 import 任何 DSH 包，不声明 `engines.dsh` 或 DSH peer。

```sh
npm run check   # 语法检查 + 236 个测试
```
