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
