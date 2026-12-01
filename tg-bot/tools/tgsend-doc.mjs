#!/usr/bin/env node
/**
 * tgsend-doc.mjs — 以 UTF-8 原文件名发文件（sendDocument），不把中文替换成下划线
 *
 * 为什么需要它：插件里的 tg_send 会把文件名按 [^\w.\-] 清洗，
 * 中文全部变成 "_"（如 "01-高等数学试卷-原题.pdf" → "01-__________-___.pdf"）。
 * 本脚本直接打 Bot API，filename 原样（UTF-8）送出去。
 *
 * 用法：
 *   $env:NODE_USE_ENV_PROXY="1"; $env:HTTPS_PROXY="http://127.0.0.1:7897"
 *   node tgsend-doc.mjs --file <path> [--caption "..."] [--chat <id>] [--name <显示名>]
 *
 * 退出码：0 成功 / 1 失败 / 2 参数或环境问题。
 */

import { readFileSync, statSync } from 'node:fs';
import { basename } from 'node:path';
import { homedir } from 'node:os';

function arg(name, fallback = null) {
  const i = process.argv.indexOf(`--${name}`);
  if (i < 0) return fallback;
  const v = process.argv[i + 1];
  if (!v || v.startsWith('--')) return true;
  return v;
}

const file = arg('file');
const caption = arg('caption', '');
const chatArg = arg('chat');
const displayName = arg('name', null);

if (!file) {
  console.error('[NG] --file <path> required');
  process.exit(2);
}

let stat;
try { stat = statSync(file); } catch {
  console.error(`[NG] cannot stat ${file}`);
  process.exit(2);
}

const tokenPath = `${homedir()}\\.dsh\\tg-bot\\token.txt`;
let token;
try { token = readFileSync(tokenPath, 'utf8').trim(); } catch {
  console.error(`[NG] cannot read token at ${tokenPath}`);
  process.exit(2);
}

let chatId = chatArg;
if (!chatId) {
  try {
    const wl = JSON.parse(readFileSync(`${homedir()}\\.dsh\\tg-bot\\whitelist.json`, 'utf8'));
    const users = wl?.users ?? {};
    chatId = Array.isArray(users)
      ? users[0]?.uid
      : (Object.keys(users).sort((a, b) => (users[b]?.lastSeenAt ?? 0) - (users[a]?.lastSeenAt ?? 0))[0] ?? null);
    if (chatId != null) chatId = String(chatId);
  } catch { /* below */ }
}
if (!chatId) {
  console.error('[NG] no chat id: pass --chat <id>');
  process.exit(2);
}

const MB = 1024 * 1024;
if (stat.size > 50 * MB) {
  console.error(`[NG] ${(stat.size / MB).toFixed(2)} MB exceeds Bot API 50 MB for sendDocument (bot API limit)`);
  process.exit(2);
}

const name = displayName && displayName !== true ? String(displayName) : basename(file);
const data = readFileSync(file);
const form = new FormData();
form.append('chat_id', String(chatId));
if (caption) form.append('caption', String(caption).slice(0, 1024));
form.append('document', new Blob([data], { type: 'application/pdf' }), name);

const url = `https://api.telegram.org/bot${token}/sendDocument`;
const started = Date.now();
let res;
try {
  res = await fetch(url, { method: 'POST', body: form, signal: AbortSignal.timeout(180000) });
} catch (e) {
  console.error(`[NG] fetch failed: ${e.name} ${e.message}` + '\n     hint: set NODE_USE_ENV_PROXY=1 and HTTPS_PROXY=http://127.0.0.1:7897');
  process.exit(1);
}

let body = null;
try { body = await res.json(); } catch { /* non-json */ }

const elapsed = ((Date.now() - started) / 1000).toFixed(1);
if (!body || body.ok !== true) {
  console.error(`[NG] HTTP ${res.status} ${body?.description ?? '(non-JSON body)'} (${elapsed}s)`);
  process.exit(1);
}

const doc = body.result?.document ?? {};
console.log(JSON.stringify({
  sent: true,
  messageId: body.result?.message_id ?? null,
  fileName: doc.file_name ?? null,
  mimeType: doc.mime_type ?? null,
  fileSize: doc.file_size ?? data.length,
  elapsedSec: Number(elapsed),
}, null, 2));
