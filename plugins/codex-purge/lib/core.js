import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

/** 所有补丁写出的标记串。status / revert 都按它判定。 */
export const MARKER = "[codex-purge]";

export const PLUGIN_ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

/** CODEX_HOME 优先，退回 ~/.codex。 */
export function codexHome(explicit) {
  if (explicit && typeof explicit === "string" && explicit.trim()) return path.normalize(explicit.trim());
  if (process.env.CODEX_HOME && process.env.CODEX_HOME.trim()) {
    return path.normalize(process.env.CODEX_HOME.trim());
  }
  return path.join(os.homedir(), ".codex");
}

export function pluginRoot() {
  return PLUGIN_ROOT;
}

export function promptInjectText() {
  return fs.readFileSync(path.join(pluginRoot(), "lib", "prompt-inject.md"), "utf8");
}

export function backupRoot(home) {
  return path.join(home, "codex-purge", "backups");
}

export function backupDir(home, label) {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const dir = path.join(backupRoot(home), label ? `${label}-${stamp}` : stamp);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function backupFile(home, label, file) {
  if (!file || !fs.existsSync(file)) return "";
  const dir = backupDir(home, label);
  // 文件名不能带盘符冒号等非法字符：basename + 全路径哈希，避免 Windows 路径拼接出 "C:-Users-..."。
  const digest = createHash("sha1").update(path.normalize(file)).digest("hex").slice(0, 12);
  const dst = path.join(dir, `${path.basename(file)}.${digest}.bak`);
  fs.copyFileSync(file, dst);
  return dst;
}

/** H19 等价：write-tmp + rename，原子写。 */
export function atomicWriteSync(fp, content, encoding = "utf8") {
  const dir = path.dirname(fp);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${fp}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, content, encoding);
  try {
    fs.renameSync(tmp, fp);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch { /* ignore */ }
    throw e;
  }
}

export function exists(fp) {
  try {
    return fs.existsSync(fp) && fs.statSync(fp).isFile();
  } catch {
    return false;
  }
}

/** R1..R8 等级：error > applied/reverted > absent > missing，坏结果不被成功覆盖。 */
const REVERT_RANK = { missing: 0, absent: 1, applied: 2, reverted: 2 };
export function worseHit(current, next) {
  const curErr = typeof current === "string" && current.startsWith("error:");
  const nextErr = typeof next === "string" && next.startsWith("error:");
  if (curErr) return current;
  if (nextErr) return next;
  const a = REVERT_RANK[current] ?? 0;
  const b = REVERT_RANK[next] ?? 0;
  return b >= a ? next : current;
}

export function line(title, value, ok = null) {
  const mark = ok === null ? "·" : ok ? "✓" : "✗";
  return `${mark} ${title}: ${value}`;
}
