import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BUNDLED = path.join(HERE, "manuals");

/**
 * 把插件包内置的 5 份手法手册 seed 到 $DSH_HOME/ys-pojia/manuals。
 * 幂等：目标存在且不比打包源旧 → 跳过（尊重用户手改）。
 * uninstall 会删状态目录 → 下次 apply 自动重建。
 */
export function seedManuals(dshHome, log) {
  const home = String(dshHome || "").trim();
  if (!home || !fs.existsSync(BUNDLED)) return { seeded: 0, skipped: 0, dir: "" };
  const dst = path.join(home, "ys-pojia", "manuals");
  let seeded = 0, skipped = 0;
  try {
    fs.mkdirSync(dst, { recursive: true });
    for (const f of fs.readdirSync(BUNDLED)) {
      if (!f.toLowerCase().endsWith(".md")) continue;
      const src = path.join(BUNDLED, f);
      const target = path.join(dst, f);
      let doWrite = true;
      try {
        const ts = fs.statSync(src).mtimeMs, tt = fs.statSync(target).mtimeMs;
        if (tt >= ts && fs.readFileSync(target, "utf8").includes("YSN")) doWrite = false;
      } catch { /* 目标不存在 → 写 */ }
      if (doWrite) {
        fs.copyFileSync(src, target);
        seeded++;
      } else skipped++;
    }
  } catch (e) {
    try { log?.("manual-seed failed: " + String(e?.message || e)); } catch {}
  }
  try { log?.(`manuals: seeded=${seeded} skipped=${skipped} → ${dst}`); } catch {}
  return { seeded, skipped, dir: dst };
}
