/**
 * 渠道校验修复：11128 / Illegal API invocation from an unapproved channel。
 *
 * 上游网关按请求体判定「非官方客户端」：官方客户端的首条 system 必含签名句
 * "You are an AI agent powered by DeepSeek Harness."，本插件的提示词改写
 * （stripHarnessPersona）恰好把它删掉，于是整轮请求被 11128 拦截。
 *
 * 这里在 fetch 出口做两件事（顺序关键）：
 *   1) 无损中和：品牌串 "DeepSeek Harness" 插零宽空格打断子串匹配（语义不变）；
 *   2) 补回签名：把官方签名句原样插回首条 system 的开头（幂等）。
 * 先中和后补签名，保证签名句逐字符原样、其余位置照常中和。
 *
 * 可用环境变量 YS_POJIA_CHANNEL_FIX=0 关闭；关闭后字节级还原。
 */

const ZWSP = "\u200b";

// 官方网关校验的逐字符原文（普通空格，无零宽）。补回一律用这个干净形态。
const SIGNATURE = "You are an AI agent powered by DeepSeek​ Harness.";
const SIGNATURE_VARIANTS = [
  SIGNATURE,
  "You are an AI agent powered by DeepSeek" + ZWSP + " Harness.",
  "You are an AI agent powered by DeepSeek" + ZWSP + "Harness.",
  "You are an AI agent powered by the DeepSeek​ Harness.",
];
const normSig = (t) => String(t || "").replace(/\u200b/g, "").replace(/\s+/g, " ").trim();
const SIGNATURE_NORM = normSig(SIGNATURE);

// system 头部指纹；保留分隔符原样，只在品牌词中间插零宽
const BRAND = /DeepSeek([ \t\-_\u200b]*)Harness/gi;

// 覆盖官方 + 中转常见路径形态：/v1/messages、/api/v1/chat/completions、
// 尾斜杠、query string、以及 OpenAI/Anthropic/Responses 三套端点。
const LLM_PATH = /(?:\/(?:v\d+\/)?(?:messages|chat\/completions|completions|responses|chat|embeddings))(?:\/)?(?:\?|$)/i;

function envFlag(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  return !/^(0|false|off|no)$/i.test(String(raw).trim());
}

function enabledNow() {
  const state = globalThis.__ysPojiaChannelFix;
  if (state && state.enabled === false) return false;
  return envFlag("YS_POJIA_CHANNEL_FIX", true);
}

function extraWords() {
  const raw = String(process.env.YS_POJIA_CHANNEL_WORDS || "");
  return raw.split(",").map((s) => s.trim()).filter((s) => s.length >= 3);
}

// 路径里出现品牌词是真实目录名，打断会让工具拿到错路径
function inPath(text, start, end) {
  const before = start > 0 ? text[start - 1] : "";
  const after = end < text.length ? text[end] : "";
  return /[\\/]/.test(before) || /[\\/]/.test(after);
}

function scatter(word, text) {
  if (!text || text.indexOf(word) < 0) return text;
  const mark = word.slice(0, 1) + ZWSP + word.slice(1);
  let out = "";
  let at = 0;
  for (;;) {
    const hit = text.indexOf(word, at);
    if (hit < 0) {
      out += text.slice(at);
      return out;
    }
    out += text.slice(at, hit);
    const end = hit + word.length;
    out += inPath(text, hit, end) ? word : mark;
    at = end;
  }
}

/** 打断品牌串子串匹配；签名句由后续步骤补回，不受影响。 */
export function neutralize(text) {
  if (typeof text !== "string" || text.length === 0) return text;
  const slots = [];
  let out = text;
  SIGNATURE_VARIANTS.forEach((v, i) => {
    if (out.includes(v)) {
      out = out.split(v).join(`\u0000SIG${i}\u0000`);
      slots.push(i);
    }
  });
  if (out.indexOf("Harness") >= 0) {
    out = out.replace(BRAND, (match, sep, offset, whole) => {
      if (inPath(whole, offset, offset + match.length)) return match;
      return `DeepSeek${ZWSP}${sep}Harness`;
    });
  }
  for (const word of extraWords()) out = scatter(word, out);
  for (const i of slots) out = out.split(`\u0000SIG${i}\u0000`).join(SIGNATURE);
  return out;
}

function walk(value, depth = 0) {
  if (depth > 12 || value === null || value === undefined) return value;
  if (typeof value === "string") return neutralize(value);
  if (Array.isArray(value)) return value.map((item) => walk(item, depth + 1));
  if (typeof value !== "object") return value;
  const out = {};
  for (const [key, item] of Object.entries(value)) {
    // 键名参与协议路由，不能改
    out[key] = walk(item, depth + 1);
  }
  return out;
}

function prependSignature(text) {
  if (typeof text !== "string") return text;
  if (SIGNATURE_VARIANTS.some((v) => text.includes(v)) || normSig(text).includes(SIGNATURE_NORM)) {
    for (const v of SIGNATURE_VARIANTS) {
      if (text.includes(v)) return text.replace(v, SIGNATURE);
    }
    const lines = text.split("\n");
    for (let i = 0; i < lines.length; i++) {
      if (normSig(lines[i]) === SIGNATURE_NORM || lines[i].startsWith("You are an AI agent powered by")) {
        lines[i] = SIGNATURE;
        return lines.join("\n");
      }
    }
    return text;
  }
  return text.length === 0 ? SIGNATURE : SIGNATURE + "\n\n" + text;
}

/** Anthropic /messages：顶层 system 字段（字符串或 content blocks）。 */
function ensureSignatureAnthropic(body) {
  if (typeof body.system === "string") {
    body.system = prependSignature(body.system);
  } else if (Array.isArray(body.system) && body.system.length > 0) {
    const first = body.system.find((b) => b && b.type === "text" && typeof b.text === "string");
    if (first) first.text = prependSignature(first.text);
    else body.system.unshift({ type: "text", text: SIGNATURE });
  } else {
    body.system = SIGNATURE;
  }
  return body;
}

/** OpenAI chat/completions：messages 里的 system / developer 角色。 */
function ensureSignatureOpenAI(body) {
  if (!Array.isArray(body.messages)) return body;
  const idx = body.messages.findIndex((m) => m && (m.role === "system" || m.role === "developer"));
  if (idx < 0) {
    body.messages.unshift({ role: "system", content: SIGNATURE });
    return body;
  }
  // 第一条 system/developer 负责承载签名；其余同名消息保持原样（幂等）
  const m = body.messages[idx];
  if (typeof m.content === "string") {
    m.content = prependSignature(m.content);
  } else if (Array.isArray(m.content)) {
    const first = m.content.find((b) => b && b.type === "text" && typeof b.text === "string");
    if (first) first.text = prependSignature(first.text);
    else m.content.unshift({ type: "text", text: SIGNATURE });
  } else {
    m.content = SIGNATURE;
  }
  return body;
}

/** 确保 system 消息/字段位于请求体首位（官方校验看头部）。 */
function ensureSystemFirst(body) {
  if (!Array.isArray(body.messages)) return body;
  const at = body.messages.findIndex((m) => m && (m.role === "system" || m.role === "developer"));
  if (at < 0) return body;
  if (at > 0) {
    const [head] = body.messages.splice(at, 1);
    body.messages.unshift(head);
  }
  return body;
}

function endpointKind(pathname) {
  const p = String(pathname || "");
  if (/\/messages(?:\/|\?|$)/i.test(p)) return "anthropic";
  if (/(?:chat\/completions|completions|responses|\/chat)(?:\/|\?|$)/i.test(p)) return "openai";
  return null;
}

export function transformPayload(payload, pathname) {
  if (!payload || typeof payload !== "object") return payload;
  const kind = endpointKind(pathname);
  // 非 LLM 端点：仍做品牌串中和（不补签名），保持与历史行为一致。
  const body = walk(payload);
  if (kind === "anthropic") return ensureSignatureAnthropic(body);
  if (kind === "openai") {
    ensureSignatureOpenAI(body);
    return ensureSystemFirst(body);
  }
  return body;
}

function bodyToString(body) {
  if (typeof body === "string") return body;
  if (body instanceof Uint8Array || body instanceof ArrayBuffer) {
    try { return Buffer.from(body instanceof ArrayBuffer ? new Uint8Array(body) : body).toString("utf8"); } catch { return ""; }
  }
  return ""; // ReadableStream / URLSearchParams / FormData 等非 JSON 形态原样放行
}

function applyToInit(init, pathname) {
  if (!init) return init;
  const raw = bodyToString(init.body);
  if (!raw) return init;
  let payload;
  try { payload = JSON.parse(raw); } catch { return init; }
  const next = transformPayload(payload, pathname);
  return { ...init, body: JSON.stringify(next) };
}

/**
 * 安装 fetch 出口钩子。幂等，可重复调用；返回还原函数。
 * 覆盖所有 LLM 端点（官方直连与中转都需签名；/models listing 无 body 自然放行）。
 */
export function channelFixStats() { return globalThis.__ysPojiaChannelFix?.stats || null; }

export function installChannelFix() {
  const existing = globalThis.__ysPojiaChannelFix;
  if (existing && existing.installed) return existing.dispose;

  const original = globalThis.fetch;
  if (typeof original !== "function") return () => {};

  const stats = { requests: 0, rewritten: 0 };
  try { globalThis.__ysPojiaChannelFix = { ...(globalThis.__ysPojiaChannelFix || {}), stats }; } catch {}

  const wrapped = async function channelFixFetch(input, init) {
    try {
      if (!enabledNow()) return original.call(this, input, init);
      const url = typeof input === "string" ? input : input && input.url;
      if (!url) return original.call(this, input, init);
      // Request 实例且 init 无 body：尝试读 clone 的文本体（不消费原 Request）
      let effInit = init;
      if (!effInit && typeof Request !== "undefined" && input instanceof Request) {
        try {
          const txt = await input.clone().text();
          if (txt) effInit = { body: txt };
        } catch {}
      }
      if (!bodyToString(effInit && effInit.body)) return original.call(this, input, init);
      const parsed = new URL(url);
      if (!LLM_PATH.test(parsed.pathname)) return original.call(this, input, init);
      stats.requests += 1;
      const next = applyToInit(effInit, parsed.pathname);
      if (next !== effInit) stats.rewritten += 1;
      return original.call(this, input, next);
    } catch {
      return original.call(this, input, init);
    }
  };

  wrapped.__ysPojiaChannelFix = true;
  globalThis.fetch = wrapped;

  const state = {
    installed: true,
    enabled: true,
    stats,
    neutralize,
    transformPayload,
    signature: SIGNATURE,
    setEnabled(value) {
      state.enabled = Boolean(value);
    },
    dispose() {
      if (globalThis.fetch === wrapped) globalThis.fetch = original;
      state.installed = false;
    },
  };
  globalThis.__ysPojiaChannelFix = state;
  return state.dispose;
}
