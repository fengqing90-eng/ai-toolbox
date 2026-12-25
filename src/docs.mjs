import fs from 'node:fs';
import { getDataPaths, loadConfig } from './config.mjs';
import { escapeMdCell, writeFileAtomic } from './shell.mjs';
import { loadTools } from './registry.mjs';

const README_START = '<!-- my-ai-toolbox-registry:start -->';
const README_END = '<!-- my-ai-toolbox-registry:end -->';

/**
 * 为用户的个人数据目录生成或更新受管清单区段（保留用户手写的其他 README 内容，并转义 Markdown 单元格）
 */
export function syncDataReadme(cfg = loadConfig()) {
  const { dataDir, readmeFile } = getDataPaths(cfg);
  const tools = loadTools(cfg);

  const rows = tools.map((t) => {
    const envs = (t.applicableTo || []).join(' / ');
    const mode =
      t.deliveryMode ||
      (t.type === 'sdk-package' || t.type === 'template' ? 'project' : 'shared');
    const link = t.repo ? `[${escapeMdCell(t.name)}](${t.repo})` : escapeMdCell(t.name);
    return `| \`${escapeMdCell(t.id)}\` | ${link} | \`${escapeMdCell(t.type)}\` | ${escapeMdCell(t.category)} | ${escapeMdCell(envs)} | \`${mode}\` | ${escapeMdCell(t.summary)} |`;
  });

  const block = `${README_START}
> 自动生成自本机数据目录中的 \`tools/*.json\`，共收录 **${tools.length}** 项工具。

| ID | Name | Type | Category | Env | Mode | Summary |
|---|---|---|---|---|---|---|
${rows.join('\n') || '| - | 暂无已收录工具 | - | - | - | - | 使用 `toolbox add` 或打开 `toolbox ui` 添加第一个工具 |'}
${README_END}`;

  fs.mkdirSync(dataDir, { recursive: true });
  let next;
  if (fs.existsSync(readmeFile)) {
    const current = fs.readFileSync(readmeFile, 'utf8');
    const s = current.indexOf(README_START);
    const e = current.indexOf(README_END);
    if (s !== -1 && e !== -1 && e > s) {
      next = current.slice(0, s) + block + current.slice(e + README_END.length);
    } else if (current.includes('# 我的AI工具箱 · 个人工具清单') || current.trim() === '' || /^# [^\n]+\s*$/.test(current.trim())) {
      next = `# 我的AI工具箱 · 个人工具清单 (My AI Toolbox Registry)\n\n${block}\n`;
    } else {
      // 保留已有自定义 README 正文，仅在底部追加受管区段
      next = `${current.trimEnd()}\n\n## 已收录工具清单\n\n${block}\n`;
    }
  } else {
    next = `# 我的AI工具箱 · 个人工具清单 (My AI Toolbox Registry)\n\n${block}\n`;
  }

  writeFileAtomic(readmeFile, next, 0o644);
  return readmeFile;
}
