#!/usr/bin/env node
/**
 * tgsend-video.mjs — 以「真视频」形态发到 Telegram（sendVideo，不是 sendDocument）
 *
 * 为什么需要它：dsh-tg-bot 插件的 tg_send 对一切非图片文件都走 sendDocument
 * + mime `application/octet-stream`；Telegram 客户端拿到「无音轨的 mp4」会当动画
 * （GIF）渲染，用户看到的就是"收到了个 gif"。本脚本直接打 Bot API sendVideo，
 * 并显式给 video/mp4 + duration/width/height + supports_streaming。
 *
 * 用法（必须先装静音音轨，见 README；无音轨的 mp4 仍会被当动画）：
 *   $env:NODE_USE_ENV_PROXY="1"; $env:HTTPS_PROXY="http://127.0.0.1:7897"
 *   node tgsend-video.mjs --file <path.mp4> [--caption "..."] [--chat <id>] [--silent]
 *
 * 退出码：0 成功 / 1 失败 / 2 参数或环境问题。
 */

import { readFileSync, statSync } from "node:fs";
import { basename } from "node:path";
import { homedir } from "node:os";

function arg(name, fallback = null) {
  const i = process.argv.indexOf(`--${name}`);
  if (i < 0) return fallback;
  const v = process.argv[i + 1];
  if (!v || v.startsWith("--")) return true;
  return v;
}

const file = arg("file");
const caption = arg("caption", "");
const chatArg = arg("chat");

if (!file) {
  console.error("[NG] --file <path.mp4> required");
  process.exit(2);
}

let stat;
try {
  stat = statSync(file);
} catch {
  console.error(`[NG] cannot stat ${file}`);
  process.exit(2);
}

const tokenPath = `${homedir()}\\.dsh\\tg-bot\\token.txt`;
let token;
try {
  token = readFileSync(tokenPath, "utf8").trim();
} catch {
  console.error(`[NG] cannot read token at ${tokenPath}`);
  process.exit(2);
}

// chat_id：显式参数 > 白名单第一个 uid
let chatId = chatArg;
if (!chatId) {
  try {
    const wl = JSON.parse(readFileSync(`${homedir()}\\.dsh\\tg-bot\\whitelist.json`, "utf8"));
    // whitelist.json: users 是对象 { "<uid>": { uid, username, ... } }（不是数组）
    const users = wl?.users ?? {};
    const first = Array.isArray(users)
      ? users[0]?.uid
      : (Object.keys(users).sort((a, b) => (users[b]?.lastSeenAt ?? 0) - (users[a]?.lastSeenAt ?? 0))[0] ?? null);
    chatId = first != null ? String(first) : null;
  } catch { /* 下面报错 */ }
}
if (!chatId) {
  console.error("[NG] no chat id: pass --chat <id>");
  process.exit(2);
}

const MB = 1024 * 1024;
if (stat.size > 50 * MB) {
  console.error(`[NG] ${(stat.size / MB).toFixed(2)} MB exceeds Bot API 50 MB for sendVideo`);
  process.exit(2);
}

const data = readFileSync(file);
const form = new FormData();
form.append("chat_id", String(chatId));
form.append("supports_streaming", "true");
if (caption) form.append("caption", String(caption).slice(0, 1024));
form.append("video", new Blob([data], { type: "video/mp4" }), basename(file));

const url = `https://api.telegram.org/bot${token}/sendVideo`;
const started = Date.now();
let res;
try {
  res = await fetch(url, { method: "POST", body: form, signal: AbortSignal.timeout(180000) });
} catch (e) {
  console.error(`[NG] fetch failed: ${e.name} ${e.message}` +
    "\n     hint: set NODE_USE_ENV_PROXY=1 and HTTPS_PROXY=http://127.0.0.1:7897");
  process.exit(1);
}

let body = null;
try {
  body = await res.json();
} catch { /* 非 JSON */ }

const elapsed = ((Date.now() - started) / 1000).toFixed(1);
if (!body || body.ok !== true) {
  console.error(`[NG] HTTP ${res.status} ${body?.description ?? "(non-JSON body)"} (${elapsed}s)`);
  process.exit(1);
}

const v = body.result?.video ?? {};
const doc = body.result?.document ?? {};
console.log(JSON.stringify({
  sent: true,
  kind: body.result?.video ? "video" : "document",
  messageId: body.result?.message_id ?? null,
  mimeType: body.result?.video?.mime_type ?? doc.mime_type ?? null,
  duration: v.duration ?? null,
  width: v.width ?? null,
  height: v.height ?? null,
  fileSize: v.file_size ?? doc.file_size ?? data.length,
  elapsedSec: Number(elapsed),
}, null, 2));
