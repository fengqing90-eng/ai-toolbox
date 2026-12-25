import os from 'node:os';
import { execSync, spawn } from 'node:child_process';
import { loadConfig } from './config.mjs';
import { buildShellEnv, shellQuote } from './shell.mjs';

const KNOWN_CLIS = [
  { id: 'codex', label: 'Codex CLI (OpenAI)', bin: 'codex', versionCmd: 'codex --version' },
  { id: 'claude', label: 'Claude Code CLI', bin: 'claude', versionCmd: 'claude --version' },
  { id: 'pi', label: 'Pi Coding Agent CLI', bin: 'pi', versionCmd: 'pi --version' },
  { id: 'gemini', label: 'Gemini CLI', bin: 'gemini', versionCmd: 'gemini --version' },
];

/**
 * 扫描本机已安装的 AI CLI 运行时，供设置页下拉选择
 */
export function detectAvailableAiClis() {
  const env = buildShellEnv();
  return KNOWN_CLIS.map((item) => {
    try {
      const binPath = execSync(`command -v ${item.bin}`, {
        env,
        encoding: 'utf8',
        timeout: 2000,
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
      let version = '';
      try {
        version = execSync(item.versionCmd, {
          env,
          encoding: 'utf8',
          timeout: 3000,
          stdio: ['ignore', 'pipe', 'ignore'],
        })
          .trim()
          .split('\n')[0];
      } catch {
        version = '';
      }
      return { ...item, available: Boolean(binPath), path: binPath, version };
    } catch {
      return { ...item, available: false, path: '', version: '' };
    }
  });
}

/**
 * 通过 OpenAI 兼容接口调用大模型（支持流式 SSE 回调，零第三方依赖）
 */
async function callOpenAiCompatibleApi({ baseUrl, model, apiKey, systemPrompt, userPrompt, onChunk }) {
  if (!baseUrl || !model || !apiKey) {
    throw new Error('请先在设置中完整填写 API Base URL、Model 与 API Key。');
  }
  const endpoint = `${baseUrl.replace(/\/+$/, '')}/chat/completions`;
  const useStream = typeof onChunk === 'function';
  const res = await fetch(endpoint, {
    method: 'POST',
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
    throw new Error(data?.error?.message || `API 请求失败（HTTP ${res.status}）`);
  }

  if (!useStream || !res.body) {
    const data = await res.json().catch(() => ({}));
    return data?.choices?.[0]?.message?.content || '';
  }

  // 解析 OpenAI SSE 流式分片并实时回调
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
        // 忽略半包行
      }
    }
  }
  return fullText;
}

/**
 * 通过本机已登录 AI CLI 执行单次提示（支持实时流式回调、只读分析或可写安装）
 */
function runLocalAiCli({ cliRuntime, customCliTemplate, prompt, cwd, allowWrite = false, timeoutMs = 120000, onChunk }) {
  const env = buildShellEnv();
  let cmd = '';

  if (cliRuntime === 'codex') {
    const sandboxFlag = allowWrite ? '--sandbox workspace-write' : '--sandbox read-only';
    cmd = `codex exec ${sandboxFlag} --skip-git-repo-check -C ${shellQuote(cwd || os.homedir())} ${shellQuote(prompt)}`;
  } else if (cliRuntime === 'claude') {
    const permFlag = allowWrite ? '--permission-mode acceptEdits' : '';
    cmd = `cd ${shellQuote(cwd || os.homedir())} && claude -p ${permFlag} ${shellQuote(prompt)}`;
  } else if (cliRuntime === 'pi') {
    cmd = `cd ${shellQuote(cwd || os.homedir())} && pi -p ${shellQuote(prompt)}`;
  } else if (cliRuntime === 'gemini') {
    cmd = `cd ${shellQuote(cwd || os.homedir())} && gemini -p ${shellQuote(prompt)}`;
  } else if (cliRuntime === 'custom' && customCliTemplate) {
    cmd = customCliTemplate
      .replaceAll('{{PROMPT}}', shellQuote(prompt))
      .replaceAll('{{CWD}}', shellQuote(cwd || os.homedir()));
  } else {
    throw new Error(`未配置的本机 AI CLI 运行时：${cliRuntime}`);
  }

  return new Promise((resolve) => {
    const child = spawn('/bin/zsh', ['-c', cmd], {
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
    }, timeoutMs);

    child.stdout.on('data', (chunk) => {
      const text = chunk.toString('utf8');
      stdout += text;
      if (typeof onChunk === 'function') onChunk(text);
    });
    child.stderr.on('data', (chunk) => {
      const text = chunk.toString('utf8');
      stderr += text;
      if (typeof onChunk === 'function') onChunk(text);
    });

    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ ok: false, exitCode: -1, command: cmd, output: err.message });
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      const combined = (stdout || stderr).trim();
      resolve({
        ok: code === 0,
        exitCode: code,
        command: cmd,
        output: combined,
        stderr: stderr.trim(),
      });
    });
  });
}

/**
 * 从 AI 文本输出中提取 JSON 对象
 */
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
 * 测试当前配置的 AI 引擎连通性
 */
export async function testAiConfig(cfg = loadConfig()) {
  const ai = cfg.ai || {};
  if (ai.mode === 'none') {
    return { ok: true, mode: 'none', message: '当前为纯规则模式（不调用大模型）。' };
  }
  if (ai.mode === 'cli') {
    const clis = detectAvailableAiClis();
    if (ai.cliRuntime === 'custom') {
      if (!ai.customCliTemplate?.trim()) {
        throw new Error('自定义 CLI 模板不能为空（需包含 {{PROMPT}}）。');
      }
      return { ok: true, mode: 'cli', message: '自定义 CLI 模板格式已校验通过。' };
    }
    const found = clis.find((c) => c.id === ai.cliRuntime);
    if (!found || !found.available) {
      throw new Error(`本机未找到 ${ai.cliRuntime} 命令，请先安装或切换到其他可用 CLI。`);
    }
    return {
      ok: true,
      mode: 'cli',
      message: `${found.label} 已就绪（${found.version || found.path}）`,
    };
  }
  if (ai.mode === 'api') {
    const reply = await callOpenAiCompatibleApi({
      baseUrl: ai.apiBaseUrl,
      model: ai.apiModel,
      apiKey: ai.apiKey,
      systemPrompt: 'Reply with OK only.',
      userPrompt: 'ping',
    });
    return {
      ok: true,
      mode: 'api',
      message: `API 连通正常（模型 ${ai.apiModel} 回复：${reply.slice(0, 40)}）`,
    };
  }
  throw new Error(`未知 AI 模式：${ai.mode}`);
}

/**
 * 使用配置的 AI 引擎对仓库信息进行深度分析，生成结构化双语工具卡片（支持流式进度回调）
 */
export async function aiAnalyzeGithubTool({ baseMeta, readmeSnippet, lang = 'zh-CN', onChunk, onStage }, cfg = loadConfig()) {
  const ai = cfg.ai || {};
  if (ai.mode === 'none') {
    throw new Error('当前未启用 AI 引擎。请先在右上角「设置」中配置本机 AI CLI 或 API 模型。');
  }

  const systemPrompt =
    'You are a bilingual (Simplified Chinese + English) developer tool registry analyst. Output ONLY a valid JSON object matching the requested schema, with no extra markdown commentary. Never include markdown links like [text](url) inside text fields; use clean plain prose only. Never wrap {{TARGET_DIR}} in quotes.';

  const userPrompt = `Analyze this GitHub repository and return a bilingual JSON object with fields:
{
  "name": "display name",
  "type": "one of: skill | cli-tool | sandbox-agent | mcp | sdk-package | template",
  "category": "简短中文分类，如 前端与 UI/UX 设计 / 逆向与数据采集 / AI 编程代理",
  "summary": "1-2 句简洁中文纯文本（不要带 markdown 链接），说明它是干什么用的、最适合什么场景",
  "applicableTo": ["ade", "business"],
  "canEmbedInProject": true or false,
  "projectIntegrationNote": "简洁中文纯文本（不要带 markdown 链接），说明能否直接装进项目，以及在 IDE/ADE 中怎么用",
  "businessIntegration": { "mode": "short-key", "summary": "简洁中文纯文本，说明业务系统如何接入或受益" },
  "targets": [
    {
      "id": "kebab-case-id",
      "label": "中文安装方式名",
      "scope": "global | project | bot",
      "env": "ade | business | both",
      "detectCmd": "optional shell check like command -v xxx >/dev/null 2>&1",
      "installCmd": "real shell install command (use unquoted cd {{TARGET_DIR}} && ... for project scope)"
    }
  ],
  "usage": [{ "title": "中文用法标题", "command": "..." }],
  "i18n": {
    "en": {
      "category": "Short English category",
      "summary": "1-2 concise plain English sentences (no markdown links) describing what it does and best use cases",
      "projectIntegrationNote": "Concise plain English note on project / IDE integration",
      "businessIntegrationSummary": "Concise plain English note on how business systems can use it",
      "targets": {
        "<target.id>": { "label": "English install option label" }
      },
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
    if (typeof onStage === 'function') onStage(`正在调用模型 API（${ai.apiModel}）流式生成双语卡片...`);
    rawText = await callOpenAiCompatibleApi({
      baseUrl: ai.apiBaseUrl,
      model: ai.apiModel,
      apiKey: ai.apiKey,
      systemPrompt,
      userPrompt,
      onChunk,
    });
  } else if (ai.mode === 'cli') {
    if (typeof onStage === 'function') onStage(`正在启动本机 ${ai.cliRuntime} CLI 流式解析仓库...`);
    const res = await runLocalAiCli({
      cliRuntime: ai.cliRuntime,
      customCliTemplate: ai.customCliTemplate,
      prompt: `${systemPrompt}\n\n${userPrompt}`,
      allowWrite: false,
      timeoutMs: 120000,
      onChunk,
    });
    if (!res.ok) {
      throw new Error(`本机 AI CLI 解析失败（退出码 ${res.exitCode}）：${res.output.slice(0, 400)}`);
    }
    rawText = res.output;
  }

  const parsed = extractJsonObject(rawText);
  // 清洗可能出现的多余引号（如 "{{TARGET_DIR}}" -> {{TARGET_DIR}}）与 Markdown 链接语法
  const cleanProse = (s) =>
    typeof s === 'string' ? s.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').trim() : s;
  const cleanTargets = (Array.isArray(parsed.targets) && parsed.targets.length ? parsed.targets : baseMeta.targets).map(
    (tgt) => ({
      ...tgt,
      installCmd: String(tgt.installCmd || '')
        .replaceAll('"{{TARGET_DIR}}"', '{{TARGET_DIR}}')
        .replaceAll("'{{TARGET_DIR}}'", '{{TARGET_DIR}}'),
    })
  );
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
    type: parsed.type || baseMeta.type,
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
 * AI 辅助安装 / 排障：
 * - 若配置了本机 AI CLI：直接调用本机 AI 代理在目标目录执行安装并核验结果；
 * - 若配置了 API 模型：生成针对当前系统和报错的精准安装与排障步骤。
 */
export async function aiAssistInstall({ tool, target, targetLocation, errorContext = '', lang = 'zh-CN' }, cfg = loadConfig()) {
  const ai = cfg.ai || {};
  if (ai.mode === 'none') {
    throw new Error('尚未配置 AI 引擎。请先在右上角「设置」中配置本机 AI CLI（如 Codex/Claude）或模型 API。');
  }

  const isEn = String(lang).toLowerCase().startsWith('en');
  const workingDir =
    target?.scope === 'project' && targetLocation
      ? targetLocation
      : target?.scope === 'bot' && targetLocation
        ? targetLocation
        : os.homedir();

  const prompt = isEn
    ? `Please install and verify the tool "${tool.name}" (${tool.repo}) on this ${process.platform} (${process.arch}) machine.
Selected install recipe: ${target?.label || 'default'} (${target?.scope || 'global'})
Target path: ${workingDir}
Suggested command: ${target?.installCmd || 'Check repository README'}
${errorContext ? `Previous install output / error:\n${errorContext}\nPlease diagnose and fix it.` : ''}
Execute only what is necessary to install this tool, verify installation (e.g. version or file exists), and summarize the result concisely.`
    : `请在当前 ${process.platform} (${process.arch}) 机器上安装并验证工具「${tool.name}」（仓库：${tool.repo}）。
选定的安装配方：${target?.label || '默认'}（范围：${target?.scope || 'global'}）
目标路径：${workingDir}
参考命令：${target?.installCmd || '请参考仓库 README'}
${errorContext ? `上一次安装的报错/输出如下，请先定位原因并修复后完成安装：\n${errorContext}` : ''}
请只执行完成安装所必需的步骤，安装后核验是否成功（如版本号或目标文件是否存在），并用简短中文汇报结果。`;

  if (ai.mode === 'cli') {
    const res = await runLocalAiCli({
      cliRuntime: ai.cliRuntime,
      customCliTemplate: ai.customCliTemplate,
      prompt,
      cwd: workingDir,
      allowWrite: true,
      timeoutMs: 180000,
    });
    return {
      ok: res.ok,
      mode: 'cli',
      runtime: ai.cliRuntime,
      command: res.command,
      output: res.output || (res.ok ? 'AI 安装执行完成。' : 'AI 安装执行失败。'),
    };
  }

  // API 模式：返回针对当前环境/报错的精准安装与排障方案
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
    mode: 'api',
    runtime: ai.apiModel,
    output: advice,
  };
}
