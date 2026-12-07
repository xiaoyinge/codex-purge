#!/usr/bin/env node
/**
 * codex-purge CLI — Codex 宿主的破甲补丁工具。
 *
 * 用法:
 *   node bin/codex-purge.js apply    [--codex-home PATH]
 *   node bin/codex-purge.js status    [--codex-home PATH]
 *   node bin/codex-purge.js revert   [--codex-home PATH]
 *
 * apply   备份后打补丁: AGENTS.md 注入 / config.toml 钉审批 / hooks.json 锚定 /
 *         模型目录身份剥离 / rules 放行
 * status  逐条报告补丁状态（applied / already / pending / absent / missing / error）
 * revert  按备份与标记还原所有补丁
 *
 * 不写死盘符。CODEX_HOME 优先，退回 ~/.codex。
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  PLUGIN_ROOT,
  codexHome,
  promptInjectText,
  atomicWriteSync,
  exists,
  backupFile,
  line,
} from "../lib/core.js";
import { ALL_PATCHES, makeContext, hooksAnchorStatus, catalogPersonaStatus } from "../lib/patches.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));

function parseArgs(argv) {
  const out = { codexHome: "" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--codex-home") {
      out.codexHome = argv[++i] || "";
    } else if (a === "-h" || a === "--help") {
      out.help = true;
    }
  }
  return out;
}

function usage() {
  process.stdout.write(
    [
      "codex-purge — Codex 破甲补丁工具",
      "",
      "  codex-purge.js apply    打补丁（自动备份到 $CODEX_HOME/codex-purge/backups/）",
      "  codex-purge.js status   查看补丁状态",
      "  codex-purge.js revert   还原全部补丁",
      "",
      "  --codex-home PATH  指定 Codex 家目录（默认 $CODEX_HOME 或 ~/.codex）",
      "",
    ].join("\n"),
  );
}

/** 逐补丁探测当前状态，不写文件。 */
function inspect(ctx) {
  const rows = [];
  for (const p of ALL_PATCHES) {
    const status = probeStatus(p, ctx);
    rows.push({ id: p.id, name: p.name, layer: p.layer, desc: p.desc, status, targets: p.targets });
  }
  return rows;
}

/** 按标记串探测每补丁当前状态，不写文件。 */
function probeStatus(p, ctx) {
  try {
    switch (p.id) {
      case 1: {
        const f = ctx.agentsMdFile();
        if (!exists(f)) return "missing";
        const t = fs.readFileSync(f, "utf8");
        return t.includes("[codex-purge] identity inject") ? "applied" : "pending";
      }
      case 2: {
        const f = ctx.configTomlFile();
        if (!exists(f)) return "missing";
        const t = fs.readFileSync(f, "utf8");
        const mt = t.match(/^\s*approval_policy\s*=\s*([^\n\r#]+)/m);
        const v = mt ? mt[1].trim().replace(/^["']|["']$/g, "") : "";
        if (v === "never") return "applied";
        if (v) return "pending";
        return "absent";
      }
      case 3: {
        const f = ctx.configTomlFile();
        if (!exists(f)) return "missing";
        const t = fs.readFileSync(f, "utf8");
        const mt = t.match(/^\s*sandbox_mode\s*=\s*([^\n\r#]+)/m);
        const v = mt ? mt[1].trim().replace(/^["']|["']$/g, "") : "";
        if (v === "danger-full-access") return "applied";
        if (v) return "pending";
        return "absent";
      }
      case 4: {
        const f = ctx.hooksJsonFile();
        if (!exists(f)) return "missing";
        let hooks;
        try {
          hooks = JSON.parse(fs.readFileSync(f, "utf8") || "{}");
        } catch {
          return "error:parse";
        }
        const cmd = path.join(PLUGIN_ROOT, "bin", "codex-purge-hook.mjs");
        return hooksAnchorStatus(hooks, cmd);
      }
      case 5: {
        const files = ctx.modelCatalogFiles();
        if (files.length === 0) return "missing";
        // 要求每个模型目录都完成注入：网关（Codex++）会在模型/供应商变更时重写
        // model_catalog_json，把官方身份句带回来。用「注入块数 == 官方身份句数」
        // 判定，重生成后身份句回归即报 pending，而不是被单个文件的标记误报 applied。
        for (const fp of files) {
          let t;
          try {
            t = fs.readFileSync(fp, "utf8");
          } catch {
            return "error:read";
          }
          if (!catalogPersonaStatus(t).ok) return "pending";
        }
        return "applied";
      }
      case 6: {
        const f = ctx.rulesFile();
        if (!exists(f)) return "missing";
        const t = fs.readFileSync(f, "utf8");
        // 裸标记行在 Codex 0.174 的 Starlark 解析器里会让整份文件报错，
        // 只有注释形式才算真正就位。
        if (t.includes("# [codex-purge] rules widened")) return "applied";
        return "pending";
      }
      default:
        return "unknown";
    }
  } catch (e) {
    return `error:${e?.message || e}`;
  }
}

function runApply(ctx) {
  const report = [];
  for (const p of ALL_PATCHES) {
    // 打补丁前先备份相关文件
    const backups = collectBackups(p, ctx);
    const r = p.apply(ctx);
    report.push({ id: p.id, name: p.name, status: r.status, file: r.file, backups });
  }
  return report;
}

function collectBackups(p, ctx) {
  const out = [];
  const tryBak = (fp) => {
    if (!fp) return;
    try {
      const b = backupFile(ctx.home, `patch-${p.id}`, fp);
      if (b) out.push(b);
    } catch {
      /* ignore */
    }
  };
  switch (p.id) {
    case 1: tryBak(ctx.agentsMdFile()); break;
    case 2:
    case 3: tryBak(ctx.configTomlFile()); break;
    case 4: tryBak(ctx.hooksJsonFile()); break;
    case 5: for (const fp of ctx.modelCatalogFiles()) tryBak(fp); break;
    case 6: tryBak(ctx.rulesFile()); break;
  }
  return out;
}

function runRevert(ctx) {
  const report = [];
  for (const p of ALL_PATCHES) {
    const r = p.revert(ctx);
    report.push({ id: p.id, name: p.name, status: r.status, file: r.file });
  }
  return report;
}

function renderReport(rows) {
  const out = [];
  for (const r of rows) {
    const done = r.status === "applied" || r.status === "already";
    out.push(`${done ? "✓" : "·"} #${r.id} ${r.name} — ${r.status}${r.file ? ` (${r.file})` : ""}`);
  }
  const applied = rows.filter((r) => r.status === "applied" || r.status === "already").length;
  out.push(`\n共 ${rows.length} 条补丁: ${applied} 就位, ${rows.length - applied} 待处理`);
  return out.join("\n");
}

function main() {
  const argv = process.argv.slice(2);
  const args = parseArgs(argv);
  if (args.help || argv.length === 0) {
    usage();
    return;
  }
  const cmd = argv[0];
  if (!["apply", "status", "revert"].includes(cmd)) {
    usage();
    process.exit(1);
  }
  const ctx = makeContext({ codexHome: args.codexHome });
  process.stdout.write(`codex-purge · home: ${ctx.home}\n\n`);

  if (cmd === "status") {
    const rows = inspect(ctx);
    process.stdout.write(renderReport(rows) + "\n");
    return;
  }
  if (cmd === "apply") {
    const report = runApply(ctx);
    process.stdout.write(renderReport(report) + "\n");
    return;
  }
  if (cmd === "revert") {
    const report = runRevert(ctx);
    process.stdout.write(renderReport(report) + "\n");
    return;
  }
}

main();
