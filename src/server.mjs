import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { exec } from 'node:child_process';
import { getDataPaths, getSafeConfigForClient, loadConfig, saveConfig } from './config.mjs';
import {
  getDataGitStatus,
  initOrBindDataRepo,
  pullDataRepo,
  syncDataRepoToGit,
} from './git-sync.mjs';
import {
  aiAnalyzeGithubTool,
  aiAssistInstall,
  detectAvailableAiClis,
  testAiConfig,
} from './ai.mjs';
import { inspectLocalSkill, registerLocalSkill } from './local-skill.mjs';
import { syncRouterFile, syncSharedSkillSymlinks } from './router.mjs';
import {
  REPO_ROOT,
  detectToolStatus,
  discoverOrcaBots,
  discoverWorkspaceProjects,
  fetchGithubRepoMeta,
  getToolById,
  loadLocalState,
  loadTools,
  saveTool,
} from './registry.mjs';
import { resolveInstallPlan, runInstall } from './installer.mjs';
import { syncDataReadme } from './docs.mjs';

const UI_DIR = path.join(REPO_ROOT, 'ui');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(JSON.stringify(payload));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 2 * 1024 * 1024) {
        reject(new Error('Request body too large'));
      }
    });
    req.on('end', () => {
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON payload'));
      }
    });
    req.on('error', reject);
  });
}

function serveStatic(res, reqPath) {
  const safePath = reqPath === '/' ? '/index.html' : reqPath;
  const fullPath = path.resolve(UI_DIR, '.' + safePath);
  if (!fullPath.startsWith(UI_DIR) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
    return;
  }
  const ext = path.extname(fullPath);
  res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
  fs.createReadStream(fullPath).pipe(res);
}

/**
 * 启动本地可视化面板和 REST API 服务（仅监听 127.0.0.1 保障本机安全）
 */
export function startServer({ port = 4173, openBrowser = true } = {}) {
  const server = http.createServer(async (req, res) => {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      });
      res.end();
      return;
    }

    const url = new URL(req.url, `http://127.0.0.1:${port}`);
    const pathname = url.pathname;

    try {
      // 1. 获取全部工具 + 实时本机检测状态 + 个人数据仓 Git 状态 + 当前安全配置
      if (req.method === 'GET' && pathname === '/api/tools') {
        const cfg = loadConfig();
        const localState = loadLocalState();
        const tools = loadTools(cfg).map((tool) => ({
          ...tool,
          status: detectToolStatus(tool, localState),
        }));
        sendJson(res, 200, {
          tools,
          projects: discoverWorkspaceProjects(cfg),
          bots: discoverOrcaBots(),
          git: getDataGitStatus(cfg),
          config: getSafeConfigForClient(),
          generatedAt: new Date().toISOString(),
        });
        return;
      }

      // 2. 配置管理（本机 ~/.ai-toolbox/config.json）
      if (req.method === 'GET' && pathname === '/api/config') {
        const { routerFile, storeSkillsDir } = getDataPaths();
        sendJson(res, 200, {
          config: getSafeConfigForClient(),
          availableClis: detectAvailableAiClis(),
          routerFile,
          storeSkillsDir,
        });
        return;
      }

      // 2b. 手动重建自动路由表与共享 Skill 软链
      if (req.method === 'POST' && pathname === '/api/router/sync') {
        const symlinks = syncSharedSkillSymlinks();
        const router = syncRouterFile();
        sendJson(res, 200, {
          ok: true,
          routerFile: router.routerFile,
          toolCount: router.count,
          symlinkCount: symlinks.length,
        });
        return;
      }

      // 2c. 解析与收录本机自建 Skill（读取 SKILL.md，支持软链原目录或托管进共享库）
      if (req.method === 'GET' && pathname === '/api/local-skill') {
        const inputPath = url.searchParams.get('path') || '';
        const meta = inspectLocalSkill(inputPath);
        sendJson(res, 200, meta);
        return;
      }

      if (req.method === 'POST' && pathname === '/api/tools/local') {
        const body = await readJsonBody(req);
        const resLocal = registerLocalSkill({
          sourcePath: body.sourcePath,
          storageMode: body.storageMode || 'link',
          id: body.id,
          name: body.name,
          category: body.category,
          summary: body.summary,
          triggers: body.triggers,
          tags: body.tags,
          notes: body.notes,
        });
        sendJson(res, 201, {
          ...resLocal.tool,
          status: detectToolStatus(resLocal.tool),
          router: resLocal.router,
          symlinks: resLocal.symlinks,
        });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/config') {
        const body = await readJsonBody(req);
        saveConfig(body);
        sendJson(res, 200, {
          ok: true,
          config: getSafeConfigForClient(),
          git: getDataGitStatus(),
        });
        return;
      }

      // 3. 个人数据仓 Git 绑定、拉取、推送同步
      if (req.method === 'GET' && pathname === '/api/git-status') {
        sendJson(res, 200, getDataGitStatus());
        return;
      }

      if (req.method === 'POST' && pathname === '/api/git-init') {
        const body = await readJsonBody(req);
        const result = initOrBindDataRepo({
          remoteUrl: body.remoteUrl,
          branch: body.branch,
        });
        sendJson(res, 200, result);
        return;
      }

      if (req.method === 'POST' && pathname === '/api/git-pull') {
        const result = pullDataRepo();
        sendJson(res, 200, result);
        return;
      }

      if (req.method === 'POST' && pathname === '/api/git-sync') {
        syncDataReadme();
        const result = syncDataRepoToGit();
        sendJson(res, result.ok ? 200 : 400, result);
        return;
      }

      // 4. 获取本机可安装目标
      if (req.method === 'GET' && pathname === '/api/targets') {
        sendJson(res, 200, {
          projects: discoverWorkspaceProjects(),
          bots: discoverOrcaBots(),
        });
        return;
      }

      // 5. 获取单个工具详情
      if (req.method === 'GET' && pathname.startsWith('/api/tools/')) {
        const id = decodeURIComponent(pathname.slice('/api/tools/'.length));
        const tool = getToolById(id);
        if (!tool) {
          sendJson(res, 404, { error: `Tool not found: ${id}` });
          return;
        }
        sendJson(res, 200, { ...tool, status: detectToolStatus(tool) });
        return;
      }

      // 6. GitHub 快速规则解析（零模型）
      if (req.method === 'GET' && pathname === '/api/github-meta') {
        const repo = url.searchParams.get('repo') || '';
        const meta = fetchGithubRepoMeta(repo);
        const cleanMeta = { ...meta };
        delete cleanMeta._readmeSnippet;
        sendJson(res, 200, cleanMeta);
        return;
      }

      // 7. AI 引擎：测试连通 / 深度解析 / AI 辅助安装与排障
      if (req.method === 'POST' && pathname === '/api/ai/test') {
        const result = await testAiConfig();
        sendJson(res, 200, result);
        return;
      }

      if (req.method === 'POST' && pathname === '/api/ai/analyze') {
        const body = await readJsonBody(req);
        const repo = body.repo || '';
        const lang = body.lang || loadConfig().language || 'zh-CN';
        const baseMeta = fetchGithubRepoMeta(repo);
        const enhanced = await aiAnalyzeGithubTool({
          baseMeta,
          readmeSnippet: baseMeta._readmeSnippet || '',
          lang,
        });
        delete enhanced._readmeSnippet;
        sendJson(res, 200, enhanced);
        return;
      }

      // 7b. 流式解析接口（SSE：实时推送阶段进度 + AI 实时输出流 + 最终结构化卡片）
      if (req.method === 'POST' && pathname === '/api/ai/analyze-stream') {
        const body = await readJsonBody(req);
        const repo = body.repo || '';
        const useAi = Boolean(body.useAi);
        const lang = body.lang || loadConfig().language || 'zh-CN';

        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'Access-Control-Allow-Origin': '*',
        });

        const emit = (event, data) => {
          if (res.writableEnded) return;
          res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        };

        try {
          emit('stage', {
            message: lang === 'en'
              ? `Reading GitHub repository metadata & README via gh (${repo})...`
              : `正在通过本机 gh 读取仓库元信息、目录与 README（${repo}）...`,
          });

          // 让事件循环先把首条 SSE 刷到浏览器，再执行同步拉取
          await new Promise((r) => setTimeout(r, 20));
          const baseMeta = fetchGithubRepoMeta(repo);
          const starsStr = baseMeta.stars ? `★ ${Number(baseMeta.stars).toLocaleString()}` : '';
          const verStr = baseMeta.latestVersion ? ` · ${baseMeta.latestVersion}` : '';
          emit('stage', {
            message: lang === 'en'
              ? `Fetched ${baseMeta.nameWithOwner} (${starsStr}${verStr}, ${baseMeta.targets.length} recipe(s))`
              : `已读取 ${baseMeta.nameWithOwner}（${starsStr}${verStr}，提取到 ${baseMeta.targets.length} 个基础配方）`,
          });

          if (!useAi) {
            const cleanMeta = { ...baseMeta };
            delete cleanMeta._readmeSnippet;
            emit('result', cleanMeta);
            res.end();
            return;
          }

          const enhanced = await aiAnalyzeGithubTool({
            baseMeta,
            readmeSnippet: baseMeta._readmeSnippet || '',
            lang,
            onStage: (msg) => emit('stage', { message: msg }),
            onChunk: (text) => emit('chunk', { text }),
          });
          delete enhanced._readmeSnippet;
          emit('stage', {
            message: lang === 'en' ? 'AI deep analysis complete.' : 'AI 深度解析完成，已生成中英双语卡片。',
          });
          emit('result', enhanced);
          res.end();
        } catch (err) {
          emit('error', { error: err.message || 'Analysis failed' });
          res.end();
        }
        return;
      }

      if (req.method === 'POST' && pathname === '/api/ai/install') {
        const body = await readJsonBody(req);
        const plan = resolveInstallPlan({
          toolId: body.toolId,
          targetId: body.targetId,
          projectDir: body.projectDir,
          botName: body.botName,
        });
        const result = await aiAssistInstall({
          tool: plan.tool,
          target: plan.target,
          targetLocation: plan.locationPath === 'global' ? '' : plan.locationPath,
          errorContext: body.errorContext || '',
          lang: body.lang || loadConfig().language || 'zh-CN',
        });
        sendJson(res, result.ok ? 200 : 500, {
          ...result,
          status: detectToolStatus(plan.tool),
        });
        return;
      }

      // 8. 注册或更新工具到本机个人数据目录
      if (req.method === 'POST' && pathname === '/api/tools') {
        const body = await readJsonBody(req);
        if (!body.id || !body.name || !body.summary) {
          sendJson(res, 400, { error: 'Tool id, name and summary are required.' });
          return;
        }
        const tool = {
          id: String(body.id).trim().toLowerCase(),
          name: String(body.name).trim(),
          type: body.type || 'cli-tool',
          sourceType: body.sourceType || (body.repo ? 'github' : 'custom'),
          deliveryMode:
            body.deliveryMode ||
            (body.type === 'sdk-package' || body.type === 'template' ? 'project' : 'shared'),
          category: body.category || 'AI Tools',
          tags: Array.isArray(body.tags)
            ? body.tags
            : String(body.tags || '')
                .split(/[,，]/)
                .map((s) => s.trim())
                .filter(Boolean),
          summary: String(body.summary).trim(),
          repo: String(body.repo || '').trim(),
          homepage: String(body.homepage || '').trim(),
          license: String(body.license || '').trim(),
          latestVersion: String(body.latestVersion || '').trim(),
          addedAt: body.addedAt || new Date().toISOString().slice(0, 10),
          applicableTo:
            Array.isArray(body.applicableTo) && body.applicableTo.length
              ? body.applicableTo
              : ['ade'],
          canEmbedInProject: Boolean(body.canEmbedInProject),
          projectIntegrationNote: String(body.projectIntegrationNote || '').trim(),
          businessIntegration: body.businessIntegration || undefined,
          targets:
            Array.isArray(body.targets) && body.targets.length
              ? body.targets
              : [
                  {
                    id: 'default',
                    label: body.targetLabel || 'Default Install',
                    scope: body.targetScope || 'global',
                    env: body.targetEnv || 'ade',
                    detectCmd: String(body.detectCmd || '').trim() || undefined,
                    installCmd: String(body.installCmd || `git clone ${body.repo || ''}`).trim(),
                    notes: String(body.targetNotes || '').trim() || undefined,
                  },
                ],
          usage: Array.isArray(body.usage) ? body.usage : [],
          notes: String(body.notes || '').trim(),
          ...(body.i18n && typeof body.i18n === 'object' ? { i18n: body.i18n } : {}),
        };
        saveTool(tool);
        syncDataReadme();
        syncSharedSkillSymlinks();
        syncRouterFile();
        sendJson(res, 201, { ...tool, status: detectToolStatus(tool) });
        return;
      }

      // 9. 标准一键安装或 Dry Run 预演
      if (req.method === 'POST' && pathname === '/api/install') {
        const body = await readJsonBody(req);
        const result = await runInstall({
          toolId: body.toolId,
          targetId: body.targetId,
          projectDir: body.projectDir,
          botName: body.botName,
          dryRun: Boolean(body.dryRun),
        });
        sendJson(res, result.ok ? 200 : 500, result);
        return;
      }

      if (req.method === 'GET') {
        serveStatic(res, pathname);
        return;
      }

      sendJson(res, 404, { error: 'Not Found' });
    } catch (err) {
      sendJson(res, 400, { error: err.message || 'Request failed' });
    }
  });

  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => {
      const url = `http://127.0.0.1:${port}`;
      console.log(`我的AI工具箱 (My AI Toolbox) 已启动：${url}`);
      console.log(`Embed Mode: ${url}/?embed=1&lang=zh-CN`);
      resolve(server);
    });
  });
}
