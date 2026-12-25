import fs from 'node:fs';
import { getDataPaths, loadConfig } from './config.mjs';
import { loadTools } from './registry.mjs';

/**
 * 为用户的个人数据目录自动生成 README.md 总目录（程序仓 README 保持纯通用说明）
 */
export function syncDataReadme(cfg = loadConfig()) {
  const { dataDir, readmeFile } = getDataPaths(cfg);
  const tools = loadTools(cfg);

  const rows = tools.map((t) => {
    const envs = (t.applicableTo || []).join(' / ');
    const embed = t.canEmbedInProject ? 'Yes' : 'External';
    const link = t.repo ? `[${t.name}](${t.repo})` : t.name;
    return `| \`${t.id}\` | ${link} | \`${t.type}\` | ${t.category} | ${envs} | ${embed} | ${t.summary} |`;
  });

  const md = `# 我的AI工具箱 · 个人工具清单 (My AI Toolbox Registry)

> 自动生成自本机数据目录中的 \`tools/*.json\`，共收录 **${tools.length}** 项工具。

| ID | Name | Type | Category | Env | Project Embed | Summary |
|---|---|---|---|---|---|---|
${rows.join('\n') || '| - | 暂无已收录工具 | - | - | - | - | 使用 `toolbox add` 或打开 `toolbox ui` 添加第一个工具 |'}
`;

  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(readmeFile, md, 'utf8');
  return readmeFile;
}
