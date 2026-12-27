import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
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
import { redactSensitiveText } from './shell.mjs';

const UI_DIR = path.join(REPO_ROOT, 'ui');
const MAX_BODY_BYTES = 2 * 1024 * 1024;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};

function isAllowedHost(hostHeader, port) {
  if (!hostHeader) return true; // 本地非浏览器 CLI 请求可能省略 Host
  const h = String(hostHeader).trim().toLowerCase();
  return (
    h === `127.0.0.1:${port}` ||
    h === `localhost:${port}` ||
    h === '127.0.0.1' ||
    h === 'localhost' ||
    h === `[::1]:${port}`
  );
}

function isSameOrigin(origin, port) {
  if (!origin) return true;
  const normalized = String(origin).trim().toLowerCase().replace(/\/+$/, '');
  return (
    normalized === `http://127.0.0.1:${port}` ||
    normalized === `http://localhost:${port}`
  );
}

function getNormalizedAllowedOrigins(cfg) {
  const list = Array.isArray(cfg?.allowedOrigins) ? cfg.allowedOrigins : [];
  return list
    .map((o) => String(o || '').trim().replace(/\/+$/, ''))
    .filter((o) => /^https?:\/\/[^/\s]+$/i.test(o));
}

function isTrustedOrigin(origin, port, cfg) {
  if (!origin) return true;
  if (isSameOrigin(origin, port)) return true;
  const normalized = String(origin).trim().toLowerCase().replace(/\/+$/, '');
  const allowed = getNormalizedAllowedOrigins(cfg).map((o) => o.toLowerCase());
  return allowed.includes(normalized);
}

function buildSecurityHeaders(req, port, cfg, extra = {}) {
  const origin = req.headers.origin;
  const headers = {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    ...extra,
  };
  if (origin && isTrustedOrigin(origin, port, cfg)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Vary'] = 'Origin';
    headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Content-Type, X-Toolbox-Token';
  }
  return headers;
}

function buildFrameAncestorsCsp(cfg) {
  const allowed = getNormalizedAllowedOrigins(cfg);
  return `frame-ancestors 'self'${allowed.length ? ' ' + allowed.join(' ') : ''}`;
}

function sendJson(req, res, port, cfg, statusCode, payload) {
  if (res.writableEnded) return;
  res.writeHead(
    statusCode,
    buildSecurityHeaders(req, port, cfg, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    })
  );
  res.end(JSON.stringify(payload));
}

/**
 * 按字节流式读取并解码 JSON 请求体，避免多字节中文被截断及超限后继续缓存（P2.1）
 */
function readJsonBody(req, maxBytes = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;
    let settled = false;

    const fail = (message, statusCode) => {
      if (settled) return;
      settled = true;
      const err = new Error(message);
      err.statusCode = statusCode;
      reject(err);
    };

    req.on('data', (chunk) => {
      if (settled) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buf.length;
      if (totalBytes > maxBytes) {
        req.pause();
        fail(`Request body exceeds limit (${maxBytes} bytes)`, 413);
        return;
      }
      chunks.push(buf);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        const err = new Error('Invalid JSON payload');
        err.statusCode = 400;
        reject(err);
      }
    });

    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      err.statusCode = err.statusCode || 400;
      reject(err);
    });
  });
}

function serveStatic(req, res, reqPath, { sessionToken, cfg }) {
  const safePath = reqPath === '/' ? '/index.html' : reqPath;
  const fullPath = path.resolve(UI_DIR, '.' + safePath);
  if (
    !(fullPath === UI_DIR || fullPath.startsWith(UI_DIR + path.sep)) ||
    !fs.existsSync(fullPath) ||
    fs.statSync(fullPath).isDirectory()
  ) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
    return;
  }

  const ext = path.extname(fullPath);
  const headers = {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'X-Content-Type-Options': 'nosniff',
  };

  // 为同源页面注入进程级会话令牌及 frame-ancestors 策略（P1.1）
  if (fullPath === path.join(UI_DIR, 'index.html')) {
    try {
      const html = fs.readFileSync(fullPath, 'utf8');
      const tokenMeta = `<meta name="toolbox-token" content="${sessionToken}" />`;
      const injected = html.includes('</head>')
        ? html.replace('</head>', `  ${tokenMeta}\n</head>`)
        : `${tokenMeta}\n${html}`;
      headers['Content-Security-Policy'] = buildFrameAncestorsCsp(cfg);
      headers['Cache-Control'] = 'no-store';
      res.writeHead(200, headers);
      res.end(injected);
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Failed to render UI');
    }
    return;
  }

  res.writeHead(200, headers);
  const stream = fs.createReadStream(fullPath);
  stream.on('error', () => {
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Failed to read static asset');
    } else if (!res.writableEnded) {
      res.end();
    }
  });
  stream.pipe(res);
}

function tryOpenBrowser(url) {
  try {
    const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open';
    const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
    const child = spawn(cmd, args, { stdio: 'ignore', detached: true });
    child.on('error', () => {});
    child.unref();
  } catch {
    // 忽略无图形界面环境
  }
}

/**
 * 启动本地可视化面板和 REST API 服务（仅监听 127.0.0.1，启用 Host/Origin 与会话令牌校验）
 */
export function startServer({ port = 4173, openBrowser = true } = {}) {
  const sessionToken = crypto.randomBytes(24).toString('hex');

  const server = http.createServer(async (req, res) => {
    const cfg = loadConfig();
    const actualPort = server.address()?.port || port;

    // 1. 防止 DNS Rebinding：严格校验 Host 头
    if (!isAllowedHost(req.headers.host, actualPort)) {
      res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Forbidden host header' }));
      return;
    }

    const origin = req.headers.origin;
    const isCrossOrigin = Boolean(origin && !isSameOrigin(origin, actualPort));
    const tokenHeader = String(req.headers['x-toolbox-token'] || '');
    const hasValidToken = tokenHeader.length === sessionToken.length &&
      crypto.timingSafeEqual(Buffer.from(tokenHeader), Buffer.from(sessionToken));

    // 2. 跨域白名单校验（默认仅同源，不再返回 *）
    if (origin && !isTrustedOrigin(origin, actualPort, cfg)) {
      res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Forbidden origin. Add it to allowedOrigins in Settings to embed.' }));
      return;
    }

    if (req.method === 'OPTIONS') {
      res.writeHead(204, buildSecurityHeaders(req, actualPort, cfg));
      res.end();
      return;
    }

    const url = new URL(req.url, `http://127.0.0.1:${actualPort}`);
    const pathname = url.pathname;

    // 3. 所有写操作与触发外部执行的 POST 接口必须携带有效会话令牌
    if (req.method === 'POST' && pathname.startsWith('/api/')) {
      if (!hasValidToken) {
        sendJson(req, res, actualPort, cfg, 403, {
          error: 'Forbidden: missing or invalid X-Toolbox-Token session header.',
        });
        return;
      }
    }

    // 4. 跨源只读嵌入来源不得读取敏感本机配置/目录路径接口
    if (
      isCrossOrigin &&
      !hasValidToken &&
      (pathname === '/api/config' || pathname === '/api/targets' || pathname === '/api/local-skill')
    ) {
      sendJson(req, res, actualPort, cfg, 403, {
        error: 'Forbidden: cross-origin read-only clients cannot access local machine configuration.',
      });
      return;
    }

    try {
      // 1. 获取全部工具 + 实时本机检测状态 + 个人数据仓 Git 状态 + 当前安全配置
      if (req.method === 'GET' && pathname === '/api/tools') {
        const localState = loadLocalState();
        const warnings = [];
        const tools = loadTools(cfg, { warnings }).map((tool) => ({
          ...tool,
          status: detectToolStatus(tool, localState),
        }));

        // 跨源嵌入来源仅返回精简工具列表，隐藏本机项目路径、Bot 列表与配置路径（P1.1）
        if (isCrossOrigin && !hasValidToken) {
          sendJson(req, res, actualPort, cfg, 200, {
            readOnly: true,
            tools: tools.map(({ localPath, ...rest }) => rest),
            generatedAt: new Date().toISOString(),
          });
          return;
        }

        sendJson(req, res, actualPort, cfg, 200, {
          tools,
          warnings,
          configCorrupted: Boolean(cfg._corrupted),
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
        const { routerFile, storeSkillsDir } = getDataPaths(cfg);
        sendJson(req, res, actualPort, cfg, 200, {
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
        const conflicts = symlinks.filter((s) => s.action.startsWith('conflict-'));
        sendJson(req, res, actualPort, cfg, 200, {
          ok: true,
          routerFile: router.routerFile,
          toolCount: router.count,
          symlinkCount: symlinks.length,
          conflicts,
        });
        return;
      }

      // 2c. 解析与收录本机自建 Skill
      if (req.method === 'GET' && pathname === '/api/local-skill') {
        const inputPath = url.searchParams.get('path') || '';
        const meta = inspectLocalSkill(inputPath);
        sendJson(req, res, actualPort, cfg, 200, meta);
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
          overwrite: Boolean(body.overwrite),
        });
        sendJson(req, res, actualPort, cfg, 201, {
          ...resLocal.tool,
          status: detectToolStatus(resLocal.tool),
          router: resLocal.router,
          symlinks: resLocal.symlinks,
        });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/config') {
        const prevDataDir = getDataPaths(cfg).dataDir;
        const body = await readJsonBody(req);
        const saved = saveConfig(body);
        const nextDataDir = getDataPaths(saved).dataDir;
        if (prevDataDir !== nextDataDir) {
          syncSharedSkillSymlinks(saved);
          syncRouterFile(saved);
        }
        sendJson(req, res, actualPort, saved, 200, {
          ok: true,
          config: getSafeConfigForClient(),
          git: getDataGitStatus(saved),
        });
        return;
      }

      // 3. 个人数据仓 Git 绑定、拉取、推送同步
      if (req.method === 'GET' && pathname === '/api/git-status') {
        sendJson(req, res, actualPort, cfg, 200, getDataGitStatus(cfg));
        return;
      }

      if (req.method === 'POST' && pathname === '/api/git-init') {
        const body = await readJsonBody(req);
        const result = initOrBindDataRepo({
          remoteUrl: body.remoteUrl,
          branch: body.branch,
        });
        sendJson(req, res, actualPort, cfg, 200, result);
        return;
      }

      if (req.method === 'POST' && pathname === '/api/git-pull') {
        const result = pullDataRepo();
        sendJson(req, res, actualPort, cfg, 200, result);
        return;
      }

      if (req.method === 'POST' && pathname === '/api/git-sync') {
        const result = syncDataRepoToGit();
        sendJson(req, res, actualPort, cfg, result.ok ? 200 : 400, result);
        return;
      }

      // 4. 获取本机可安装目标
      if (req.method === 'GET' && pathname === '/api/targets') {
        sendJson(req, res, actualPort, cfg, 200, {
          projects: discoverWorkspaceProjects(cfg),
          bots: discoverOrcaBots(),
        });
        return;
      }

      // 5. 获取单个工具详情
      if (req.method === 'GET' && pathname.startsWith('/api/tools/')) {
        const id = decodeURIComponent(pathname.slice('/api/tools/'.length));
        const tool = getToolById(id, cfg);
        if (!tool) {
          sendJson(req, res, actualPort, cfg, 404, { error: `Tool not found: ${id}` });
          return;
        }
        sendJson(req, res, actualPort, cfg, 200, { ...tool, status: detectToolStatus(tool) });
        return;
      }

      // 6. GitHub 快速规则解析（零模型）
      if (req.method === 'GET' && pathname === '/api/github-meta') {
        const repo = url.searchParams.get('repo') || '';
        const meta = fetchGithubRepoMeta(repo);
        const cleanMeta = { ...meta };
        delete cleanMeta._readmeSnippet;
        sendJson(req, res, actualPort, cfg, 200, cleanMeta);
        return;
      }

      // 7. AI 引擎：测试连通（支持临时草稿不落盘） / 深度解析 / AI 辅助安装与排障
      if (req.method === 'POST' && pathname === '/api/ai/test') {
        const body = await readJsonBody(req);
        const result = await testAiConfig(body?.ai || null, cfg);
        sendJson(req, res, actualPort, cfg, 200, result);
        return;
      }

      if (req.method === 'POST' && pathname === '/api/ai/analyze') {
        const body = await readJsonBody(req);
        const repo = body.repo || '';
        const lang = body.lang || cfg.language || 'zh-CN';
        const baseMeta = fetchGithubRepoMeta(repo);
        const enhanced = await aiAnalyzeGithubTool({
          baseMeta,
          readmeSnippet: baseMeta._readmeSnippet || '',
          lang,
        });
        delete enhanced._readmeSnippet;
        sendJson(req, res, actualPort, cfg, 200, enhanced);
        return;
      }

      // 7b. 流式解析接口（SSE：支持客户端断连时取消上游请求与子进程）
      if (req.method === 'POST' && pathname === '/api/ai/analyze-stream') {
        const body = await readJsonBody(req);
        const repo = body.repo || '';
        const useAi = Boolean(body.useAi);
        const lang = body.lang || cfg.language || 'zh-CN';

        const ac = new AbortController();
        res.on('close', () => {
          if (!res.writableEnded) ac.abort();
        });

        res.writeHead(
          200,
          buildSecurityHeaders(req, actualPort, cfg, {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache, no-transform',
            Connection: 'keep-alive',
          })
        );

        const emit = (event, data) => {
          if (res.writableEnded || ac.signal.aborted) return;
          res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        };

        try {
          emit('stage', {
            message:
              lang === 'en'
                ? `Reading GitHub repository metadata & README via gh (${repo})...`
                : `正在通过本机 gh 读取仓库元信息、目录与 README（${repo}）...`,
          });

          await new Promise((r) => setTimeout(r, 20));
          if (ac.signal.aborted) return;

          const baseMeta = fetchGithubRepoMeta(repo);
          const starsStr = baseMeta.stars ? `★ ${Number(baseMeta.stars).toLocaleString()}` : '';
          const verStr = baseMeta.latestVersion ? ` · ${baseMeta.latestVersion}` : '';
          emit('stage', {
            message:
              lang === 'en'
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
            signal: ac.signal,
            onStage: (msg) => emit('stage', { message: msg }),
            onChunk: (text) => emit('chunk', { text }),
          });
          delete enhanced._readmeSnippet;
          emit('stage', {
            message:
              lang === 'en'
                ? 'AI deep analysis complete.'
                : 'AI 深度解析完成，已生成中英双语卡片。',
          });
          emit('result', enhanced);
          res.end();
        } catch (err) {
          if (!ac.signal.aborted && !res.writableEnded) {
            emit('error', { error: redactSensitiveText(err.message || 'Analysis failed') });
            res.end();
          }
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
          plan,
          errorContext: body.errorContext || '',
          lang: body.lang || cfg.language || 'zh-CN',
          dryRun: Boolean(body.dryRun),
        });
        sendJson(req, res, actualPort, cfg, result.ok ? 200 : 500, {
          ...result,
          status: detectToolStatus(plan.tool),
        });
        return;
      }

      // 8. 注册或更新工具到本机个人数据目录（保留扩展字段、允许纯收藏空配方、校验冲突）
      if (req.method === 'POST' && pathname === '/api/tools') {
        const body = await readJsonBody(req);
        if (!body.id || !body.name || !body.summary) {
          sendJson(req, res, actualPort, cfg, 400, {
            error: 'Tool id, name and summary are required.',
          });
          return;
        }
        const installCmdTrim = String(body.installCmd || '').trim();
        const repoTrim = String(body.repo || '').trim();
        let targets;
        if (Array.isArray(body.targets)) {
          targets = body.targets;
        } else if (installCmdTrim) {
          targets = [
            {
              id: 'default',
              label: body.targetLabel || 'Default Install',
              scope: body.targetScope || 'global',
              env: body.targetEnv || 'ade',
              detectCmd: String(body.detectCmd || '').trim() || undefined,
              installCmd: installCmdTrim,
              notes: String(body.targetNotes || '').trim() || undefined,
            },
          ];
        } else if (repoTrim) {
          targets = [
            {
              id: 'repo-clone',
              label: 'Clone Repository',
              scope: body.targetScope || 'global',
              env: body.targetEnv || 'ade',
              installCmd: `git clone ${repoTrim}`,
            },
          ];
        } else {
          // 纯收藏条目允许空配方，不再生成坏的 `git clone `
          targets = [];
        }

        const tool = {
          id: String(body.id).trim().toLowerCase(),
          name: String(body.name).trim(),
          type: body.type || 'cli-tool',
          sourceType: body.sourceType || (repoTrim ? 'github' : 'custom'),
          deliveryMode:
            body.deliveryMode ||
            (body.type === 'sdk-package' || body.type === 'template' ? 'project' : 'shared'),
          ...(body.skillName ? { skillName: String(body.skillName).trim() } : {}),
          ...(Array.isArray(body.triggers)
            ? { triggers: body.triggers.map((s) => String(s).trim()).filter(Boolean) }
            : {}),
          category: body.category || 'AI Tools',
          tags: Array.isArray(body.tags)
            ? body.tags
            : String(body.tags || '')
                .split(/[,，]/)
                .map((s) => s.trim())
                .filter(Boolean),
          summary: String(body.summary).trim(),
          repo: repoTrim,
          homepage: String(body.homepage || '').trim(),
          license: String(body.license || '').trim(),
          latestVersion: String(body.latestVersion || '').trim(),
          addedAt: body.addedAt || undefined,
          applicableTo:
            Array.isArray(body.applicableTo) && body.applicableTo.length
              ? body.applicableTo
              : ['ade'],
          canEmbedInProject: Boolean(body.canEmbedInProject),
          projectIntegrationNote: String(body.projectIntegrationNote || '').trim(),
          businessIntegration: body.businessIntegration || undefined,
          targets,
          usage: Array.isArray(body.usage) ? body.usage : [],
          notes: String(body.notes || '').trim(),
          ...(body.i18n && typeof body.i18n === 'object' ? { i18n: body.i18n } : {}),
        };
        saveTool(tool, cfg, { overwrite: Boolean(body.overwrite) });
        syncDataReadme(cfg);
        syncSharedSkillSymlinks(cfg);
        syncRouterFile(cfg);
        sendJson(req, res, actualPort, cfg, 201, { ...tool, status: detectToolStatus(tool) });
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
        sendJson(req, res, actualPort, cfg, result.ok ? 200 : 500, result);
        return;
      }

      if (req.method === 'GET') {
        serveStatic(req, res, pathname, { sessionToken, cfg });
        return;
      }

      sendJson(req, res, actualPort, cfg, 404, { error: 'Not Found' });
    } catch (err) {
      const statusCode =
        Number.isInteger(err?.statusCode) && err.statusCode >= 400 && err.statusCode < 600
          ? err.statusCode
          : err instanceof TypeError || err instanceof ReferenceError
            ? 500
            : 400;
      sendJson(req, res, actualPort, cfg, statusCode, {
        error: redactSensitiveText(err?.message || 'Request failed'),
      });
    }
  });

  server.sessionToken = sessionToken;

  return new Promise((resolve, reject) => {
    server.once('error', (err) => {
      reject(new Error(`Failed to start server on 127.0.0.1:${port}: ${err.message}`));
    });
    server.listen(port, '127.0.0.1', () => {
      const boundPort = server.address()?.port || port;
      const url = `http://127.0.0.1:${boundPort}`;
      console.log(`我的AI工具箱 (My AI Toolbox) 已启动：${url}`);
      console.log(`Embed Mode: ${url}/?embed=1&lang=zh-CN`);
      if (openBrowser) {
        tryOpenBrowser(url);
      }
      resolve(server);
    });
  });
}
