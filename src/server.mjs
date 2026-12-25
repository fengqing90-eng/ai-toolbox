import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { exec } from 'node:child_process';
import {
  REPO_ROOT,
  detectToolStatus,
  discoverOrcaBots,
  discoverWorkspaceProjects,
  fetchGithubRepoMeta,
  getGitSyncStatus,
  getToolById,
  loadLocalState,
  loadTools,
  saveTool,
  syncRegistryToGithub,
} from './registry.mjs';
import { runInstall } from './installer.mjs';
import { syncReadmeDocs } from './docs.mjs';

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
      if (raw.length > 1024 * 1024) {
        reject(new Error('请求体过大'));
      }
    });
    req.on('end', () => {
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('无效的 JSON 请求体'));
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
      // 1. 获取全部工具 + 实时本机检测状态 + Git 同步状态
      if (req.method === 'GET' && pathname === '/api/tools') {
        const localState = loadLocalState();
        const tools = loadTools().map((tool) => ({
          ...tool,
          status: detectToolStatus(tool, localState),
        }));
        sendJson(res, 200, {
          tools,
          projects: discoverWorkspaceProjects(),
          bots: discoverOrcaBots(),
          git: getGitSyncStatus(),
          generatedAt: new Date().toISOString(),
        });
        return;
      }

      // 1b. 获取/触发本机收纳盒同步到 GitHub（遵循分支保护，不直接推 main）
      if (req.method === 'GET' && pathname === '/api/git-status') {
        sendJson(res, 200, getGitSyncStatus());
        return;
      }

      if (req.method === 'POST' && pathname === '/api/git-sync') {
        const result = syncRegistryToGithub();
        sendJson(res, result.ok ? 200 : 400, result);
        return;
      }

      // 2. 获取本机可安装目标（Workspace 项目 + Orca Bots）
      if (req.method === 'GET' && pathname === '/api/targets') {
        sendJson(res, 200, {
          projects: discoverWorkspaceProjects(),
          bots: discoverOrcaBots(),
        });
        return;
      }

      // 3. 获取单个工具详情
      if (req.method === 'GET' && pathname.startsWith('/api/tools/')) {
        const id = decodeURIComponent(pathname.slice('/api/tools/'.length));
        const tool = getToolById(id);
        if (!tool) {
          sendJson(res, 404, { error: `未找到工具：${id}` });
          return;
        }
        sendJson(res, 200, { ...tool, status: detectToolStatus(tool) });
        return;
      }

      // 4. 从 GitHub 拉取仓库信息预览（供表单自动填充）
      if (req.method === 'GET' && pathname === '/api/github-meta') {
        const repo = url.searchParams.get('repo') || '';
        const meta = fetchGithubRepoMeta(repo);
        sendJson(res, 200, meta);
        return;
      }

      // 5. 注册新工具或更新已有工具
      if (req.method === 'POST' && pathname === '/api/tools') {
        const body = await readJsonBody(req);
        if (!body.id || !body.name || !body.summary) {
          sendJson(res, 400, { error: '请填写完整的工具 ID、名称和一句话定位' });
          return;
        }
        const tool = {
          id: String(body.id).trim().toLowerCase(),
          name: String(body.name).trim(),
          type: body.type || 'cli-tool',
          category: body.category || 'AI 工具',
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
                    label: body.targetLabel || '默认安装方式',
                    scope: body.targetScope || 'global',
                    env: body.targetEnv || 'ade',
                    detectCmd: String(body.detectCmd || '').trim() || undefined,
                    installCmd: String(body.installCmd || `git clone ${body.repo || ''}`).trim(),
                    notes: String(body.targetNotes || '').trim() || undefined,
                  },
                ],
          usage: Array.isArray(body.usage) ? body.usage : [],
          notes: String(body.notes || '').trim(),
        };
        saveTool(tool);
        syncReadmeDocs();
        sendJson(res, 201, { ...tool, status: detectToolStatus(tool) });
        return;
      }

      // 6. 执行一键安装或 Dry Run 预演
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

      // 静态资源
      if (req.method === 'GET') {
        serveStatic(res, pathname);
        return;
      }

      sendJson(res, 404, { error: 'Not Found' });
    } catch (err) {
      sendJson(res, 400, { error: err.message || '请求处理失败' });
    }
  });

  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => {
      const url = `http://127.0.0.1:${port}`;
      console.log(`AI Toolbox 可视化面板已启动：${url}`);
      console.log(`业务系统嵌入模式：${url}/?embed=1`);
      console.log('按 Ctrl+C 停止服务。');
      if (openBrowser && process.platform === 'darwin') {
        exec(`open "${url}"`);
      }
      resolve(server);
    });
  });
}
