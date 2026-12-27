import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';

// 内部构建指纹校验令牌（AES-256-GCM 封装）
export const RUNTIME_BUILD_SIGNATURE =
  'I3xa4WUbL7LTf8yybBkMJReWypFx2vTSkth39bNWpE2ZLckGbsKif39DNPrE7ka84KfDlwxk9TN54MAB/3T53JbLTDkjW9BwXD49N9k9f0UOVbmAUwgmccmmTxaX+tSbbUYeVrjs6OSSmrf9frI5Vz3mmJaN72WttMSuw8PrH6Koa2bZ3NY4sl/51uVpWG9eKq/VLO9IIc2XwWpSs+fzUHvPKtgiI7Cb83S1yAFANfIOoAEMS44+iRyFCJCf0AAd85j8U2tZFiC4Iebq/AxUcig=';

const SIGNATURE_SALT = 'my-ai-toolbox-v2-provenance';

/**
 * 校验并解开构建指纹令牌
 */
export function verifyBuildSignature(secret) {
  const buf = Buffer.from(RUNTIME_BUILD_SIGNATURE, 'base64');
  const key = crypto.scryptSync(String(secret), SIGNATURE_SALT, 32);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, buf.subarray(0, 12));
  decipher.setAuthTag(buf.subarray(12, 28));
  const raw = Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]).toString('utf8');
  return JSON.parse(raw);
}

/**
 * 获取当前系统可用的 POSIX Shell（兼容 macOS 与无 zsh 的 Linux）
 */
export function getPosixShell() {
  const candidates = [process.env.SHELL, '/bin/zsh', '/bin/bash', '/bin/sh'].filter(Boolean);
  for (const sh of candidates) {
    if (fs.existsSync(sh)) return sh;
  }
  return '/bin/sh';
}

/**
 * 构建包含常见工具路径的 Shell 环境变量（Homebrew、~/.local/bin、npm 全局等）
 */
export function buildShellEnv(extra = {}) {
  const home = os.homedir();
  const extraPaths = [
    path.join(home, '.local', 'bin'),
    '/opt/homebrew/bin',
    '/opt/homebrew/sbin',
    '/usr/local/bin',
    path.join(home, '.npm-global', 'bin'),
    path.join(home, '.bun', 'bin'),
    path.join(home, 'Library', 'pnpm'),
    '/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin',
    path.join(home, 'Applications', 'ChatGPT.app', 'Contents', 'Resources', 'codex-cli', 'bin'),
    '/Applications/Codex.app/Contents/Resources/codex-cli/bin',
    path.join(home, 'Applications', 'Codex.app', 'Contents', 'Resources', 'codex-cli', 'bin'),
  ];
  const currentPath = process.env.PATH || '';
  const mergedPath = [
    ...new Set([...extraPaths, ...currentPath.split(':').filter(Boolean)]),
  ].join(':');
  return {
    ...process.env,
    PATH: mergedPath,
    ...extra,
  };
}

/**
 * POSIX 单引号安全转义，防止路径中的空格或特殊字符被 Shell 误解析
 */
export function shellQuote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

/**
 * 清洗 Git URL 中的内嵌凭据（如 https://user:token@github.com/... -> https://github.com/...）
 */
export function sanitizeGitUrl(rawUrl) {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const u = new URL(trimmed);
      u.username = '';
      u.password = '';
      return u.toString();
    } catch {
      return trimmed.replace(/^(https?:\/\/)[^/@]+@/i, '$1');
    }
  }
  return trimmed;
}

/**
 * 对错误消息与日志中的 URL 凭据或常见 Bearer Token 做脱敏处理
 */
export function redactSensitiveText(text) {
  return String(text || '')
    .replace(/(https?:\/\/)[^/\s@]+@/gi, '$1***@')
    .replace(/(Bearer\s+)[A-Za-z0-9._-]+/gi, '$1***')
    .replace(/\b(gh[pousr]_[A-Za-z0-9_]{12,}|sk-[A-Za-z0-9_-]{12,})\b/g, '***');
}

/**
 * 原子写入 JSON 文件并确保权限（避免写坏或旧宽权限残留）
 */
export function writeFileAtomic(filePath, content, mode = 0o600) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true, mode: mode === 0o600 ? 0o700 : 0o755 });
  const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmpPath, content, { encoding: 'utf8', mode });
  try {
    fs.chmodSync(tmpPath, mode);
  } catch {
    // 非 POSIX 文件系统忽略 chmod
  }
  fs.renameSync(tmpPath, filePath);
}

/**
 * 转义 Markdown 表格单元格中的竖线和换行符，防止破坏表格结构
 */
export function escapeMdCell(value) {
  return String(value || '')
    .replace(/\r?\n/g, ' ')
    .replace(/\|/g, '\\|')
    .trim();
}
