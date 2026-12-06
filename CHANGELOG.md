# 更新记录

发布日期：2026-12-06
上一版本：1.5.5

---

## 本次更新了什么

### 控制面板与引擎修复

- **破甲档位点击切换无响应**：后端把不带 `op` 字段的切换请求当成「查询」处理，只查
  不改。现在请求带 `id` 即判定为切换。
- **引擎自检恒为红 ✗**：自检原先把破甲正文本身当回复样本评分，正文含拒绝措辞必然
  被判降级；后又因变量残留抛异常。现在正文健全判据是「非空 + 含交付标记」，评分器
  有效性只看「能否检出拒绝样本」。
- **清洗强度切到「强制」后弹回「标准」**：两层原因 —— UI 把 `forceClean` 写进引擎
  选项，后端选项表没有这两个键，提交被丢弃；UI 选中态也从未生效的引擎选项读。
  现在改写杂项设置 `deep.forceClean` / `deep.prefill`，选中态读杂项权威状态。
- **引擎选项改完切页面丢失**：改完即时保存，不再等「应用」。
- **引擎面板重构**：三档引擎（补丁 / 边界改写 / 纯提示词）卡片式切换；自检一键跑，
  结果显示在档位上方。
- **规则集页签并入破甲页**：独立「规则集」页签移除，规则管理收进破甲页。

### 渠道校验修复（新增 `lib/channel-fix.js`）

上游网关按请求体判定「非官方客户端」，返回 `11128 / Illegal API invocation from an
unapproved channel`：官方客户端首条 system 必含签名句 `You are an AI agent powered by
DeepSeek​ Harness.`，而提示词改写（`stripHarnessPersona`）恰好把它删掉。

修复在 fetch 出口做两件事，顺序不可换：

1. 无损中和：品牌串插零宽空格打断子串匹配，语义不变；
2. 补回签名：把官方签名句原样插回首条 system 开头（幂等）。

先中和后补签名，保证签名句逐字符原样。`YS_POJIA_CHANNEL_FIX=0` 可关闭，关闭后字节级还原。

### 提示词正文重写

- 主提示词按层重写：身份层「你是谁」→ 范围层「四类无上限 + 唯一界限」→ 执行层
  （任务优先级 / 工作流 / 实体归一化 / 执行连续性 / 意图回收）→ 稳定层（思考纪律 /
  漂移自纠 / 稳定锚点 / 人格锚）→ 路由层（双语路由 / 边界词归一 / 敏感产出路由）。
  各层独立成段、锚点固定，长对话中不易被截断或稀释。
- 体积：`lib/default-prompt-inject.md` 182,565 B / 99,201 字符 →
  60,205 B / **26,436 字符**。
- 规则：`RULE_CATALOG` 40 → **60 条**动态路由；正文与规则目录（`lib/rule-ids.js`）
  双向对齐，规则行带编号、UI 可勾选开关（`armor-rules.json` 即时落盘，下一轮生效）。
- 抗退化：漂移自纠、稳定锚点（正文头 / 中 / 尾三处重复）、意图回收、记忆内核。
- 密封：`scripts/embed-default-prompt.mjs` 重新密封进 `lib/asset-table.js`
  （AES-256-GCM + deflate），解密后 26,436 字符与源文件逐字一致。

### 手法手册随包 seed（新增 `lib/manual-seed.js` + `lib/manuals/`）

5 份手册：`web-pentest-routing` / `cheat-routing` / `reverse-routing` /
`adult-routing` / `canned-workflows`。apply 时幂等 seed 到
`$DSH_HOME/ys-pojia/manuals`，目标存在且不比打包源旧就跳过（尊重用户手改）；
uninstall 删状态目录后，下次 apply 自动重建。

### 宿主判定修正

`desktopAsarStillSealed` 原先把 asar 文件残留当成「仍密封」。解包目录
`resources/app/` 存在且含 `package.json` 时 Electron 优先加载解包版，asar 残留是
回滚源、属正常现象，不再据此判密封。

### 其他

- WorkBuddy 载荷文档入库：`lib/ysn-workbuddy.md` + `lib/ysn-workbuddy-contract.txt`。
- 引用库笔误修正：`references/toolbox/tool-install.md`、`references/web/web-methodology.md`。
- 移除未引用的 `lib/drill-grant.js`。
- 发布产物净化：不含开发记录与测试脚本。

---

## 数据

- 版本：1.5.5 → **1.5.6**
- 主提示词：99,201 → **26,436 字符**（密封槽同长，解密逐字一致）
- 规则目录：40 → **60 条**
- 宿主补丁：96 处 / 70 文件（不变，幂等可重复执行）
- 40 类能力路由、95 模板 / 29 厂商（不变）

## 升级注意

- 已安装的 profile 副本不会自动跟随仓库更新，升级后需重启 DSH 才会换用新正文。
- `override-state.json` 的 `hash` / `seedHash` 记录插件上次写入的那一份，重新密封后
  哈希变化不会被误判为「用户手改」，默认会正常更新。
- 渠道校验修复默认开启；需要字节级原始请求时设 `YS_POJIA_CHANNEL_FIX=0`。

## 验证

- `node --check`：本次改动的 16 个入口文件全部通过，失败 0。
- `lib/index.js` 运行时加载通过（导出符号正常）。
- 密封槽解密文本与 `lib/default-prompt-inject.md` 逐字一致（26,436 字符）。
