import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { loadConfig } from './config.mjs';
import { buildShellEnv, getPosixShell, redactSensitiveText, shellQuote } from './shell.mjs';
import { syncRouterFile, syncSharedSkillSymlinks } from './router.mjs';

const MAX_CLI_BYTES = 512 * 1024;

function listCursorAgentCandidates() {
  const home = os.homedir();
  const found = [path.join(home, '.local', 'bin', 'cursor-agent')];
  const versionsDir = path.join(home, '.local', 'share', 'cursor-agent', 'versions');
  try {
    const versions = fs.readdirSync(versionsDir).sort().reverse();
    for (const version of versions) {
      found.push(path.join(versionsDir, version, 'cursor-agent'));
    }
  } catch {
    // ignore missing Cursor Agent install dir
  }
  return found;
}

const KNOWN_CLIS = [
  {
    id: 'codex',
    label: 'Codex CLI (OpenAI)',
    bins: ['codex'],
    versionArgs: ['--version'],
    extraPaths: () => {
      const home = os.homedir();
      return [
        path.join(home, '.local', 'bin', 'codex'),
        path.join(home, '.codex', 'bin', 'codex'),
        '/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex',
        path.join(home, 'Applications', 'ChatGPT.app', 'Contents', 'Resources', 'codex-cli', 'bin', 'codex'),
        '/Applications/Codex.app/Contents/Resources/codex-cli/bin/codex',
        path.join(home, 'Applications', 'Codex.app', 'Contents', 'Resources', 'codex-cli', 'bin', 'codex'),
      ];
    },
  },
  {
    id: 'cursor',
    label: 'Cursor Agent CLI',
    bins: ['cursor-agent'],
    versionArgs: ['--version'],
    extraPaths: listCursorAgentCandidates,
  },
  {
    id: 'antigravity',
    label: 'Antigravity CLI',
    bins: ['agy', 'antigravity'],
    versionArgs: ['--version'],
    extraPaths: () => {
      const home = os.homedir();
      return [path.join(home, '.local', 'bin', 'agy'), path.join(home, '.local', 'bin', 'antigravity')];
    },
  },
  { id: 'claude', label: 'Claude Code CLI', bins: ['claude'], versionArgs: ['--version'] },
  { id: 'pi', label: 'Pi Coding Agent CLI', bins: ['pi'], versionArgs: ['--version'] },
  { id: 'gemini', label: 'Gemini CLI', bins: ['gemini'], versionArgs: ['--version'] },
];

function isExecutableFile(filePath) {
  try {
    fs.accessSync(filePath, fs.constants.X_OK);
    const stat = fs.statSync(filePath);
    return stat.isFile() || stat.isSymbolicLink();
  } catch {
    return false;
  }
}

function lookupBinOnPath(bin, env) {
  try {
    const resolved = execFileSync('/bin/sh', ['-c', `command -v ${shellQuote(bin)}`], {
      env,
      encoding: 'utf8',
      timeout: 2000,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (!resolved || resolved.includes('\n') || !resolved.includes('/')) return '';
    return isExecutableFile(resolved) ? resolved : '';
  } catch {
    return '';
  }
}

function resolveCliBinary(item, env) {
  for (const bin of item.bins || []) {
    const onPath = lookupBinOnPath(bin, env);
    if (onPath) return onPath;
  }
  const extras = typeof item.extraPaths === 'function' ? item.extraPaths() : item.extraPaths || [];
  for (const candidate of extras) {
    if (candidate && isExecutableFile(candidate)) return candidate;
  }
  return '';
}

function readCliVersion(binPath, versionArgs, env) {
  try {
    return execFileSync(binPath, versionArgs, {
      env,
      encoding: 'utf8',
      timeout: 3000,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .trim()
      .split('\n')[0];
  } catch {
    return '';
  }
}

/**
 * 扫描本机已安装的 AI CLI 运行时，供设置页下拉选择。
 * 除 PATH 外，还会检查 ChatGPT/Codex 应用内置 CLI、Cursor Agent 与 Antigravity 常见安装位置。
 */
export function detectAvailableAiClis() {
  const env = buildShellEnv();
  return KNOWN_CLIS.map((item) => {
    const binPath = resolveCliBinary(item, env);
    const version = binPath ? readCliVersion(binPath, item.versionArgs, env) : '';
    return {
      id: item.id,
      label: item.label,
      bin: (item.bins || [])[0] || item.id,
      versionArgs: item.versionArgs,
      available: Boolean(binPath),
      path: binPath,
      version,
    };
  });
}

function resolveRuntimeBinary(cliRuntime) {
  const found = detectAvailableAiClis().find((item) => item.id === cliRuntime);
  return found?.path || '';
}

/**
 * 通过 OpenAI 兼容接口调用大模型（支持流式 SSE 回调、超时与 AbortSignal 取消）
 */
async function callOpenAiCompatibleApi({
  baseUrl,
  model,
  apiKey,
  systemPrompt,
  userPrompt,
  onChunk,
  signal,
  timeoutMs = 90000,
}) {
  if (!baseUrl || !model || !apiKey) {
    throw new Error('请先在设置中完整填写 API Base URL、Model 与 API Key。');
  }
  const endpoint = `${baseUrl.replace(/\/+$/, '')}/chat/completions`;
  const useStream = typeof onChunk === 'function';
  const timeoutController = new AbortController();
  const timer = setTimeout(() => timeoutController.abort(new Error('Model API request timed out')), timeoutMs);
  const onAbort = () => timeoutController.abort(signal?.reason || new Error('Cancelled'));
  if (signal) {
    if (signal.aborted) {
      clearTimeout(timer);
      throw new Error('Request cancelled');
    }
    signal.addEventListener('abort', onAbort, { once: true });
  }

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      signal: timeoutController.signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        stream: useStream,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
    });

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(redactSensitiveText(data?.error?.message || `API 请求失败（HTTP ${res.status}）`));
    }

    if (!useStream || !res.body) {
      const data = await res.json().catch(() => ({}));
      return data?.choices?.[0]?.message?.content || '';
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf8');
    let buffer = '';
    let fullText = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const payload = trimmed.slice(5).trim();
        if (!payload || payload === '[DONE]') continue;
        try {
          const chunk = JSON.parse(payload);
          const delta = chunk?.choices?.[0]?.delta?.content || '';
          if (delta) {
            fullText += delta;
            onChunk(delta);
          }
        } catch {
          // 忽略半包
        }
      }
    }
    return fullText;
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

/**
 * 通过本机已登录 AI CLI 执行单次提示（支持 AbortSignal 立即终止子进程、输出上限与流式回调）
 */
function runLocalAiCli({
  cliRuntime,
  customCliTemplate,
  prompt,
  cwd,
  allowWrite = false,
  timeoutMs = 120000,
  onChunk,
  signal,
}) {
  const env = buildShellEnv();
  const safeCwd = cwd || os.homedir();
  let cmd = '';

  if (cliRuntime === 'custom' && customCliTemplate) {
    if (!customCliTemplate.includes('{{PROMPT}}')) {
      throw new Error('自定义 CLI 模板必须包含 {{PROMPT}} 占位符。');
    }
    cmd = customCliTemplate
      .replaceAll('{{PROMPT}}', shellQuote(prompt))
      .replaceAll('{{CWD}}', shellQuote(safeCwd));
  } else {
    const binPath = resolveRuntimeBinary(cliRuntime);
    if (!binPath) {
      throw new Error(`本机未找到 ${cliRuntime} 命令，请先安装或切换到其他可用 CLI。`);
    }
    const bin = shellQuote(binPath);
    if (cliRuntime === 'codex') {
      const sandboxFlag = allowWrite ? '--sandbox workspace-write' : '--sandbox read-only';
      cmd = `${bin} exec ${sandboxFlag} --skip-git-repo-check -C ${shellQuote(safeCwd)} ${shellQuote(prompt)}`;
    } else if (cliRuntime === 'claude') {
      const permFlag = allowWrite ? '--permission-mode acceptEdits' : '';
      cmd = `${bin} -p ${permFlag} ${shellQuote(prompt)}`;
    } else if (cliRuntime === 'pi') {
      cmd = `${bin} -p ${shellQuote(prompt)}`;
    } else if (cliRuntime === 'gemini') {
      cmd = `${bin} -p ${shellQuote(prompt)}`;
    } else if (cliRuntime === 'cursor') {
      const modeFlag = allowWrite ? '--force' : '--mode ask';
      cmd = `${bin} -p ${modeFlag} --trust --workspace ${shellQuote(safeCwd)} ${shellQuote(prompt)}`;
    } else if (cliRuntime === 'antigravity') {
      const modeFlag = allowWrite
        ? '--mode accept-edits --dangerously-skip-permissions'
        : '--mode plan';
      cmd = `${bin} -p ${modeFlag} --add-dir ${shellQuote(safeCwd)} ${shellQuote(prompt)}`;
    } else {
      throw new Error(`未配置的本机 AI CLI 运行时：${cliRuntime}`);
    }
  }

  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve({ ok: false, exitCode: -1, command: cmd, output: 'Cancelled' });
      return;
    }

    let settled = false;
    const finish = (res) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve(res);
    };

    const child = spawn(getPosixShell(), ['-c', cmd], {
      cwd: safeCwd,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const killChild = () => {
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
    };

    const timer = setTimeout(killChild, timeoutMs);
    const onAbort = () => killChild();
    if (signal) signal.addEventListener('abort', onAbort, { once: true });

    let stdout = '';
    let stderr = '';
    const pushBuf = (current, chunk) => {
      const text = chunk.toString('utf8');
      if (typeof onChunk === 'function') onChunk(text);
      if (current.length < MAX_CLI_BYTES) {
        return current + text.slice(0, MAX_CLI_BYTES - current.length);
      }
      return current;
    };

    child.stdout.on('data', (chunk) => {
      stdout = pushBuf(stdout, chunk);
    });
    child.stderr.on('data', (chunk) => {
      stderr = pushBuf(stderr, chunk);
    });

    child.on('error', (err) => {
      finish({ ok: false, exitCode: -1, command: cmd, output: redactSensitiveText(err.message) });
    });

    child.on('close', (code) => {
      const combined = redactSensitiveText(stdout || stderr).trim();
      finish({
        ok: code === 0,
        exitCode: code,
        command: cmd,
        output: combined,
        stderr: redactSensitiveText(stderr).trim(),
      });
    });
  });
}

function extractJsonObject(text) {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : text.trim();
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) {
    throw new Error('AI 返回内容未包含有效 JSON，请重试或改用规则解析。');
  }
  return JSON.parse(candidate.slice(start, end + 1));
}

/**
 * 测试 AI 配置连通性（支持传入临时草稿配置，不强行覆盖已保存配置；严禁空响应假通过）
 */
export async function testAiConfig(draftAiOverride = null, savedCfg = loadConfig()) {
  const savedAi = savedCfg.ai || {};
  const ai = draftAiOverride
    ? {
        ...savedAi,
        ...draftAiOverride,
        // 如果草稿勾选清除 Key 或更换了 apiBaseUrl 且未传新 apiKey，绝不复用旧 Key 测试（P1.4）
        apiKey: draftAiOverride.clearApiKey
          ? ''
          : draftAiOverride.apiKey && String(draftAiOverride.apiKey).trim()
            ? String(draftAiOverride.apiKey).trim()
            : draftAiOverride.apiBaseUrl !== undefined &&
                String(draftAiOverride.apiBaseUrl).trim().replace(/\/+$/, '') !==
                  String(savedAi.apiBaseUrl || '').trim().replace(/\/+$/, '')
              ? ''
              : savedAi.apiKey || '',
      }
    : savedAi;

  if (ai.mode === 'none') {
    return { ok: true, mode: 'none', message: '当前为纯规则模式（不调用大模型）。' };
  }
  if (ai.mode === 'cli') {
    const clis = detectAvailableAiClis();
    if (ai.cliRuntime === 'custom') {
      const tpl = String(ai.customCliTemplate || '').trim();
      if (!tpl || !tpl.includes('{{PROMPT}}')) {
        throw new Error('自定义 CLI 模板不能为空，且必须包含 {{PROMPT}} 占位符。');
      }
      return { ok: true, mode: 'cli', message: '自定义 CLI 模板校验通过（含 {{PROMPT}}）。' };
    }
    const found = clis.find((c) => c.id === ai.cliRuntime);
    if (!found || !found.available) {
      throw new Error(`本机未找到 ${ai.cliRuntime} 命令，请先安装或切换到其他可用 CLI。`);
    }
    return {
      ok: true,
      mode: 'cli',
      message: `${found.label} 已发现（${found.version || found.path}）`,
    };
  }
  if (ai.mode === 'api') {
    const reply = await callOpenAiCompatibleApi({
      baseUrl: ai.apiBaseUrl,
      model: ai.apiModel,
      apiKey: ai.apiKey,
      systemPrompt: 'Reply with OK only.',
      userPrompt: 'ping',
      timeoutMs: 25000,
    });
    if (!reply || !reply.trim()) {
      throw new Error('模型 API 返回了空内容，请检查模型名与接口兼容性。');
    }
    return {
      ok: true,
      mode: 'api',
      message: `API 连通正常（模型 ${ai.apiModel} 回复：${reply.trim().slice(0, 40)}）`,
    };
  }
  throw new Error(`未知 AI 模式：${ai.mode}`);
}

/**
 * 使用配置的 AI 引擎深度分析仓库，生成中英双语卡片并自动对齐 deliveryMode（支持 AbortSignal 取消）
 */
export async function aiAnalyzeGithubTool(
  { baseMeta, readmeSnippet, lang = 'zh-CN', onChunk, onStage, signal },
  cfg = loadConfig()
) {
  const ai = cfg.ai || {};
  if (ai.mode === 'none') {
    throw new Error('当前未启用 AI 引擎。请先在右上角「设置」中配置本机 AI CLI 或 API 模型。');
  }

  const isEn = String(lang).toLowerCase().startsWith('en');
  const systemPrompt =
    'You are a bilingual (Simplified Chinese + English) developer tool registry analyst. Output ONLY a valid JSON object matching the requested schema, with no extra markdown commentary. Never include markdown links like [text](url) inside text fields; use clean plain prose only. Never wrap {{TARGET_DIR}} or {{SHARED_SKILLS_DIR}} in quotes.';

  const userPrompt = `Analyze this GitHub repository and return a bilingual JSON object with fields:
{
  "name": "display name",
  "type": "one of: skill | cli-tool | sandbox-agent | mcp | sdk-package | template",
  "category": "简短中文分类",
  "summary": "1-2 句简洁中文纯文本（无 markdown 链接）",
  "applicableTo": ["ade", "business"],
  "canEmbedInProject": true or false,
  "projectIntegrationNote": "简洁中文纯文本，说明本机共用一份还是按项目集成",
  "businessIntegration": { "mode": "short-key", "summary": "简洁中文纯文本" },
  "targets": [
    {
      "id": "kebab-case-id",
      "label": "中文安装方式名",
      "scope": "shared | global | project | bot",
      "env": "ade | business | both",
      "detectCmd": "optional safe check like command -v xxx >/dev/null 2>&1",
      "installCmd": "real shell install command (unquoted {{TARGET_DIR}} or {{SHARED_SKILLS_DIR}})"
    }
  ],
  "usage": [{ "title": "中文用法标题", "command": "..." }],
  "i18n": {
    "en": {
      "category": "Short English category",
      "summary": "1-2 concise plain English sentences",
      "projectIntegrationNote": "Concise plain English note",
      "businessIntegrationSummary": "Concise plain English note",
      "targets": { "<target.id>": { "label": "English install option label" } },
      "usage": [{ "title": "English usage title" }]
    }
  }
}

Repository metadata:
${JSON.stringify(
    {
      id: baseMeta.id,
      name: baseMeta.name,
      repo: baseMeta.repo,
      description: baseMeta.summary,
      license: baseMeta.license,
      latestVersion: baseMeta.latestVersion,
      tags: baseMeta.tags,
      rootFiles: baseMeta.rootFiles,
      ruleTargets: baseMeta.targets,
    },
    null,
    2
  )}

README excerpt:
${String(readmeSnippet || '').slice(0, 6000)}`;

  let rawText = '';
  if (ai.mode === 'api') {
    if (typeof onStage === 'function') {
      onStage(
        isEn
          ? `Streaming bilingual analysis via API (${ai.apiModel})...`
          : `正在调用模型 API（${ai.apiModel}）流式生成双语卡片...`
      );
    }
    rawText = await callOpenAiCompatibleApi({
      baseUrl: ai.apiBaseUrl,
      model: ai.apiModel,
      apiKey: ai.apiKey,
      systemPrompt,
      userPrompt,
      onChunk,
      signal,
    });
  } else if (ai.mode === 'cli') {
    if (typeof onStage === 'function') {
      onStage(
        isEn
          ? `Running local ${ai.cliRuntime} CLI for streaming analysis...`
          : `正在启动本机 ${ai.cliRuntime} CLI 流式解析仓库...`
      );
    }
    const res = await runLocalAiCli({
      cliRuntime: ai.cliRuntime,
      customCliTemplate: ai.customCliTemplate,
      prompt: `${systemPrompt}\n\n${userPrompt}`,
      allowWrite: false,
      timeoutMs: 120000,
      onChunk,
      signal,
    });
    if (!res.ok) {
      throw new Error(`本机 AI CLI 解析失败（退出码 ${res.exitCode}）：${res.output.slice(0, 400)}`);
    }
    rawText = res.output;
  }

  const parsed = extractJsonObject(rawText);
  const cleanProse = (s) =>
    typeof s === 'string' ? s.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').trim() : s;
  const cleanTargets = (Array.isArray(parsed.targets) && parsed.targets.length ? parsed.targets : baseMeta.targets).map(
    (tgt) => ({
      ...tgt,
      installCmd: String(tgt.installCmd || '')
        .replaceAll('"{{TARGET_DIR}}"', '{{TARGET_DIR}}')
        .replaceAll("'{{TARGET_DIR}}'", '{{TARGET_DIR}}')
        .replaceAll('"{{SHARED_SKILLS_DIR}}"', '{{SHARED_SKILLS_DIR}}'),
    })
  );
  const finalType = parsed.type || baseMeta.type;
  const deliveryMode =
    finalType === 'sdk-package' || finalType === 'template' ? 'project' : 'shared';

  const cleanI18n = parsed.i18n ? { ...parsed.i18n } : baseMeta.i18n;
  if (cleanI18n?.en) {
    cleanI18n.en = {
      ...cleanI18n.en,
      summary: cleanProse(cleanI18n.en.summary),
      projectIntegrationNote: cleanProse(cleanI18n.en.projectIntegrationNote),
      businessIntegrationSummary: cleanProse(cleanI18n.en.businessIntegrationSummary),
    };
  }

  return {
    ...baseMeta,
    name: parsed.name || baseMeta.name,
    type: finalType,
    deliveryMode,
    category: parsed.category || baseMeta.category,
    summary: cleanProse(parsed.summary) || baseMeta.summary,
    applicableTo: Array.isArray(parsed.applicableTo) && parsed.applicableTo.length ? parsed.applicableTo : baseMeta.applicableTo,
    canEmbedInProject: typeof parsed.canEmbedInProject === 'boolean' ? parsed.canEmbedInProject : baseMeta.canEmbedInProject,
    projectIntegrationNote: cleanProse(parsed.projectIntegrationNote) || baseMeta.projectIntegrationNote,
    businessIntegration: parsed.businessIntegration
      ? { ...parsed.businessIntegration, summary: cleanProse(parsed.businessIntegration.summary) }
      : baseMeta.businessIntegration,
    targets: cleanTargets,
    usage: Array.isArray(parsed.usage) && parsed.usage.length ? parsed.usage : baseMeta.usage,
    i18n: cleanI18n,
    analyzedBy: ai.mode === 'cli' ? `CLI:${ai.cliRuntime}` : `API:${ai.apiModel}`,
  };
}

/**
 * AI 辅助安装 / 排障（复用 resolveInstallPlan 已展开的真实命令与工作目录；CLI 成功后同步软链与路由）
 */
export async function aiAssistInstall(
  { plan, errorContext = '', lang = 'zh-CN', dryRun = false },
  cfg = loadConfig()
) {
  const ai = cfg.ai || {};
  if (ai.mode === 'none') {
    throw new Error('尚未配置 AI 引擎。请先在右上角「设置」中配置本机 AI CLI（如 Codex/Claude）或模型 API。');
  }

  const isEn = String(lang).toLowerCase().startsWith('en');
  const redactedErr = redactSensitiveText(errorContext).slice(0, 4000);
  const workingDir = plan.workingDir || os.homedir();

  const prompt = isEn
    ? `Please install and verify the tool "${plan.tool.name}" (${plan.tool.repo}) on this ${process.platform} (${process.arch}) machine.
Selected install recipe: ${plan.target?.label || 'default'} (scope: ${plan.target?.scope || 'global'})
Working directory: ${workingDir}
Resolved command: ${plan.command || 'Check repository README'}
${redactedErr ? `Previous install output / error:\n${redactedErr}\nPlease diagnose and fix it.` : ''}
Execute only what is necessary to install this tool, verify installation, and summarize concisely.`
    : `请在当前 ${process.platform} (${process.arch}) 机器上安装并验证工具「${plan.tool.name}」（仓库：${plan.tool.repo}）。
选定的安装配方：${plan.target?.label || '默认'}（范围：${plan.target?.scope || 'global'}）
工作目录：${workingDir}
已展开参考命令：${plan.command || '请参考仓库 README'}
${redactedErr ? `上一次安装的报错/输出如下，请先定位原因并修复后完成安装：\n${redactedErr}` : ''}
请只执行完成安装所必需的步骤，安装后核验是否成功，并用简短中文汇报结果。`;

  if (dryRun) {
    return {
      ok: true,
      dryRun: true,
      mode: ai.mode,
      runtime: ai.mode === 'cli' ? ai.cliRuntime : ai.apiModel,
      output: `[Dry Run · AI ${ai.mode}]\nWorking Dir: ${workingDir}\nPrompt:\n${prompt}`,
    };
  }

  if (ai.mode === 'cli') {
    const res = await runLocalAiCli({
      cliRuntime: ai.cliRuntime,
      customCliTemplate: ai.customCliTemplate,
      prompt,
      cwd: workingDir,
      allowWrite: true,
      timeoutMs: 180000,
    });
    if (res.ok) {
      try {
        syncSharedSkillSymlinks();
        syncRouterFile();
      } catch {
        // ignore
      }
    }
    return {
      ok: res.ok,
      executed: true,
      mode: 'cli',
      runtime: ai.cliRuntime,
      command: res.command,
      output: res.output || (res.ok ? 'AI 安装执行完成。' : 'AI 安装执行失败。'),
    };
  }

  const advice = await callOpenAiCompatibleApi({
    baseUrl: ai.apiBaseUrl,
    model: ai.apiModel,
    apiKey: ai.apiKey,
    systemPrompt: isEn
      ? 'You are a pragmatic DevOps and AI tooling engineer. Provide concise, exact shell commands to install or troubleshoot the tool.'
      : '你是一名务实的研发效率工程师。请给出针对当前系统和报错的精准、可直接复制执行的安装与排障命令，简明扼要。',
    userPrompt: prompt,
  });

  return {
    ok: true,
    executed: false,
    mode: 'api',
    runtime: ai.apiModel,
    output: advice,
  };
}
