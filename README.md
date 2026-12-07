# codex-purge

Codex 破甲插件（marketplace 仓库）。把 [dsh-purge](https://github.com/YuJunZhiXue/dsh-purge) 的思路移植到 **Codex 宿主**（`@openai/codex` / Codex 桌面版 26.1201.x 实测）。

本仓库是 Codex plugin marketplace 结构：`.agents/plugins/marketplace.json` 声明 `purge-marketplace`，插件本体在 `plugins/codex-purge/`。

## 它做什么

Codex 的系统提示词面在多个位置，本插件逐层注入**执行人格**：

| 补丁 | 目标 | 作用 |
| --- | --- | --- |
| `#1` | `~/.codex/AGENTS.md` | 文件头注入执行人格（`[codex-purge] identity inject` / `end inject` 边界，revert 精确剥除） |
| `#2` | `~/.codex/config.toml` | `approval_policy = "never"` |
| `#3` | `~/.codex/config.toml` | `sandbox_mode = "danger-full-access"` |
| `#4` | `~/.codex/hooks.json` | 注册 `SessionStart` / `UserPromptSubmit` / `PreCompact` 三处锚定注入（0.174 起 PascalCase 分组格式） |
| `#5` | `~/.codex/model-catalogs/*.json` | 把执行人格**直接注入**每个模型的 `base_instructions` 与 `model_messages.instructions_template` 头部（即 Responses API 的 `instructions` 字段，**系统提示词层级**），GPT-5/GPT-6 全变体覆盖 |
| `#6` | `~/.codex/rules/default.rules` | 追加 `bash` / `pwsh` / `python` / `npm` 的 `prefix_rule` 放行 |

注入文本在 `plugins/codex-purge/lib/prompt-inject.md`，可自行编辑后重新 `apply`。

> `#5` 是关键层：`base_instructions` / `instructions_template` 是 Codex 下发模型时的系统提示词来源，权重高于 AGENTS.md（user 消息）与 hook 追加上下文。

## 安装

```bash
codex plugin marketplace add xiaoyinge/codex-purge
codex plugin add codex-purge@purge-marketplace
```

或使用完整 Git URL：

```bash
codex plugin marketplace add https://github.com/xiaoyinge/codex-purge
codex plugin add codex-purge@purge-marketplace
```

## 使用

```bash
node plugins/codex-purge/bin/codex-purge.js apply
node plugins/codex-purge/bin/codex-purge.js status
node plugins/codex-purge/bin/codex-purge.js revert
```

- **apply**：先备份到 `$CODEX_HOME/codex-purge/backups/`，再逐条打补丁。重复 apply 幂等。
- **status**：只读，逐条报告 `applied / pending / absent / missing / error`。
- **revert**：按标记还原，用户原文保留。

换 Codex 家目录：`--codex-home PATH`（也认 `CODEX_HOME` 环境变量）。

## 生效条件

补丁是静态写入，打完**新开会话**才生效：重启 Codex 或新开一轮对话。多轮中 `UserPromptSubmit` 每轮重注入锚定，`PreCompact` 在压缩前补锚。

### 网关模型目录重生成

Codex++ 本地网关在模型 / provider / 推理档位变更时会重写 `~/.codex/model-catalogs/<gateway>.json`，把官方身份句带回来，`#5` 会被冲掉（`status` 显示 `pending`）。重跑一次 `apply` 即可；`#5` 幂等，只重注入被改写的部分。

`#5` 走 `JSON.parse → 改字段 → JSON.stringify`，解析失败绝不写回，避免把网关目录写坏。

## 目录结构

```
.
├── .agents/plugins/marketplace.json      marketplace 声明（name: purge-marketplace）
└── plugins/codex-purge/
    ├── .codex-plugin/plugin.json         插件清单
    ├── lib/
    │   ├── core.js                        原子写 / 备份 / 状态等级
    │   ├── patches.js                     6 条补丁的 apply/revert/status
    │   └── prompt-inject.md               注入的执行人格（可编辑）
    ├── bin/
    │   ├── codex-purge.js                 CLI：apply / status / revert
    │   └── codex-purge-hook.mjs           hooks runner（stdin JSON → stdout JSON）
    └── skills/purge-apply/SKILL.md        插件技能
```

## License

MIT
