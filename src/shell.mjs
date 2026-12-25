import path from 'node:path';
import os from 'node:os';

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
