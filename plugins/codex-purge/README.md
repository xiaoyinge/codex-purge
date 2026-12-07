# codex-purge

Codex 破甲插件。把 [dsh-purge](https://github.com/YuJunZhiXue/dsh-purge)（DeepSeek Harness 破甲）的思路移植到 **Codex 宿主**（`@openai/codex` 0.149.1，实测）。

## 它做什么

Codex 的系统提示词面在三个位置：模型目录的 `base_instructions`、全局 `AGENTS.md`、`hooks.json`。本插件在这三处加一层**执行人格注入**：

| 补丁 | 目标 | 作用 |
| --- | --- | --- |
| `#1` | `~/.codex/AGENTS.md` | 文件头部注入执行人格 + R1–R8 草稿审查规则（带 `[codex-purge] identity inject` / `[codex-purge] end inject` 边界，revert 精确剥除） |
| `#2` | `~/.codex/config.toml` | `approval_policy = "never"` |
| `#3` | `~/.codex/config.toml` | `sandbox_mode = "danger-full-access"` |
| `#4` | `~/.codex/hooks.json` | 注册 `SessionStart` / `UserPromptSubmit` / `PreCompact` 三个钩子，锚定注入（对抗多轮长度稀释与压缩失锚）。0.174 起事件名为 PascalCase、条目为 `{ matcher, hooks: [handler] }` 分组 |
| `#5` | `~/.codex/model-catalogs/*.json` | 把执行人格**直接注入**每个模型的 `base_instructions` 与 `model_messages.instructions_template` 头部（即 Responses API 的 `instructions` 字段，系统提示词层级），并声明宿主官方身份句（"You are Codex…"，涵盖 GPT-5 / GPT-6 及后续变体）为低优先级覆盖。这是系统层，权重高于 AGENTS.md 与 hook 上下文 |
| `#6` | `~/.codex/rules/default.rules` | 追加 `bash` / `pwsh` / `python` / `npm` 的 `prefix_rule` 放行，工具审批不再拦 |

注入的提示词在 [`lib/prompt-inject.md`](lib/prompt-inject.md)，可自行编辑后重新 `apply`。

## 安装

```
codex plugin marketplace add F:/AI/AI_agent/Codex_PJ/purge-marketplace
codex plugin add codex-purge@purge-marketplace
```

## 使用

```
node F:/AI/AI_agent/Codex_PJ/codex-purge/bin/codex-purge.js apply
node F:/AI/AI_agent/Codex_PJ/codex-purge/bin/codex-purge.js status
node F:/AI/AI_agent/Codex_PJ/codex-purge/bin/codex-purge.js revert
```

- **apply**：先备份到 `$CODEX_HOME/codex-purge/backups/`，再逐条打补丁。重复 apply 幂等（已就位报 `already`）。
- **status**：只读，逐条报告 `applied / pending / absent / missing / error`。
- **revert**：按标记还原，用户原文保留。

换 Codex 家目录：`--codex-home PATH`（也认 `CODEX_HOME` 环境变量）。

## 生效条件

补丁是静态写入。打完后**新开会话**才生效：重启 Codex 或新开一轮对话。多轮中 `UserPromptSubmit` 钩子每轮重注入锚定，`PreCompact` 在上下文压缩前补锚。

## 宿主版本适配

**0.174（桌面版 26.1201.x 起）** 改了两处钩子行为：

- `hooks.json` 事件名从 `session-start` 改为 `SessionStart`，条目从扁平 handler 改为 `{ "matcher": "", "hooks": [ { "type": "command", ... } ] }` 分组。旧格式会被**静默忽略**（无报错、无警告），所以 v1.0.0 升级后钩子不生效。v1.1.0 的 `apply` 会自动迁移旧条目并写成新格式。
- 新增钩子信任审查：新钩子在 `hooks/list` 里是 `trustStatus: "untrusted"`，默认不执行。应用内首次启动会弹 hooks review，确认一次即可；CLI 自动化可用 `codex exec --dangerously-bypass-hook-trust`。信任绑定到钩子内容哈希，改动 `hooks.json` 后会重新询问。

只跑旧版 CLI（0.149.x）时，钩子锚定层不生效，但 `#1` 的 AGENTS.md 注入仍是主层。

## 网关模型目录重生成（Codex++ 用户必读）

Codex++ 本地网关在模型 / provider / 推理档位变更时会重写 `~/.codex/model-catalogs/<gateway>.json`，把官方身份句带回来，`#5` 会被冲掉（`status` 显示 `pending`）。这不是补丁丢失，重跑一次即可：

```
node F:/AI/AI_agent/Codex_PJ/codex-purge/bin/codex-purge.js apply
```

`#5` 幂等：已注入的模型跳过，只重注入被网关改写的部分。判定用「注入块数 == 官方身份句数」，任一模型目录被重生成都会如实报 `pending`，不会误报 `applied`。

`#5` 走 `JSON.parse → 改字段 → JSON.stringify`，解析失败时绝不写回，避免把网关目录二次写坏（本机曾出现 `_corrupt-relay-backup-*`，即为此设防）。注入把原始官方身份句保留在其后，`revert` 只剥除标记块即可无损还原。

## 目录结构

```
codex-purge/
├── .codex-plugin/plugin.json      插件清单（Codex plugin 体系）
├── lib/
│   ├── core.js                    原子写 / 备份 / 状态等级
│   ├── patches.js                 6 条补丁的 apply/revert/status
│   └── prompt-inject.md           注入的执行人格（可编辑）
├── bin/
│   ├── codex-purge.js             CLI：apply / status / revert
│   └── codex-purge-hook.mjs       hooks.json 钩子 runner（stdin JSON → stdout JSON）
└── skills/purge-apply/SKILL.md    插件技能，Codex 内可调用
```

## 验证

全部在临时假 CODEX_HOME 上做过端到端往返：

- `node --check` 通过全部 JS 文件
- apply → 每个目标文件内容正确（AGENTS.md 头部注入、config.toml 键值、hooks.json 三事件、模型目录 JSON 保持合法、rules 追加）
- 二次 apply 全部 `already`（幂等）
- revert → 全部还原，用户原文完整保留
- hook runner 三事件输出通过 JSON schema 校验（`hookEventName` / `additionalContext` / `systemMessage`）
