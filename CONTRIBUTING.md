# 参与贡献 / Contributing to My AI Toolbox

欢迎提交 Issue、建议和 Pull Request！由于个人思想可能局限，非常期待大家集思广益，一起把「我的AI工具箱」做得更好用。

## 你可以贡献什么

- **安装配方与解析规则增强**：支持更多包管理器（Cargo、Go、Docker、MCP Registry 等）和更精准的 README 解析。
- **AI 运行时适配**：扩展更多本地 AI CLI 与模型提供商适配器。
- **前端体验与可视化**：优化交互细节、主题样式、批量操作、标签分类等。
- **多语言与文档**：完善中英文文案、使用案例与集成教程。

## 开发与提交流程

1. Fork 本仓库并从 `main` 创建功能分支（例如 `feat/your-feature`）。
2. 本项目零第三方运行时依赖（Node.js 20+ 原生 ESM），直接运行即可开发调试：
   ```bash
   node ./bin/toolbox.mjs ui --no-open
   ```
3. 提交前确保所有脚本通过语法检查（任一失败即返回非零退出码），并且**不要在通用程序仓中提交任何个人路径、私有工具数据或密钥**：
   ```bash
   set -e
   for f in bin/toolbox.mjs src/*.mjs ui/i18n.js ui/app.js; do node --check "$f"; done
   ```
4. 发起 Pull Request，清晰说明改动背景、测试方式与效果截图。
