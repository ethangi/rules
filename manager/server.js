#!/usr/bin/env node
// Surge Rules Manager — 零依赖本地管理服务器
// 用法: node manager/server.js  （默认端口 7777）

const http = require('http');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const REPO_ROOT = path.resolve(__dirname, '..');
const RULES_DIR = path.join(REPO_ROOT, 'rules');
const PUBLIC_DIR = path.join(__dirname, 'public');
const PORT = Number(process.env.PORT) || 7777;

const LIST_NAME_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/i;

// ---------- 工具 ----------
function send(res, status, body, headers = {}) {
  const isJson = typeof body === 'object' && body !== null && !(body instanceof Buffer);
  const data = isJson ? Buffer.from(JSON.stringify(body)) : (body instanceof Buffer ? body : Buffer.from(String(body)));
  res.writeHead(status, {
    'Content-Type': isJson ? 'application/json; charset=utf-8' : (headers['Content-Type'] || 'text/plain; charset=utf-8'),
    'Content-Length': data.length,
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(data);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let buf = '';
    req.on('data', c => { buf += c; if (buf.length > 2_000_000) reject(new Error('body too large')); });
    req.on('end', () => {
      if (!buf) return resolve({});
      try { resolve(JSON.parse(buf)); } catch (e) { reject(new Error('invalid json')); }
    });
    req.on('error', reject);
  });
}

function gitExec(args, opts = {}) {
  return new Promise((resolve) => {
    execFile('git', args, { cwd: REPO_ROOT, ...opts }, (err, stdout, stderr) => {
      resolve({ ok: !err, code: err ? err.code : 0, stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
  });
}

function validListName(name) {
  return typeof name === 'string' && LIST_NAME_RE.test(name);
}

function listFilePath(name) {
  return path.join(RULES_DIR, `${name}.list`);
}

// ---------- 规则解析 ----------
// 每一行解析成 { kind: 'rule'|'comment'|'blank', raw, type?, value?, options?, comment? }
function parseLine(raw, index) {
  const trimmed = raw.trim();
  if (trimmed === '') return { kind: 'blank', raw: '', index };
  if (trimmed.startsWith('#')) {
    return { kind: 'comment', raw, comment: trimmed.replace(/^#\s?/, ''), index };
  }
  // rule: TYPE,VALUE[,OPT1[,OPT2...]]
  const parts = trimmed.split(',').map(s => s.trim());
  const type = parts[0] || '';
  const value = parts[1] || '';
  const options = parts.slice(2);
  return { kind: 'rule', raw, type, value, options, index };
}

function parseContent(content) {
  return content.split(/\r?\n/).map((line, i) => parseLine(line, i));
}

function serializeLines(lines) {
  return lines.map(l => {
    if (l.kind === 'blank') return '';
    if (l.kind === 'comment') return `# ${l.comment || ''}`;
    if (l.kind === 'rule') {
      const parts = [l.type, l.value, ...(l.options || [])].filter(p => p !== undefined && p !== '');
      return parts.join(',');
    }
    return '';
  }).join('\n') + '\n';
}

// ---------- 路由 ----------
async function handleApi(req, res, url) {
  const segs = url.pathname.split('/').filter(Boolean); // ['api', ...]
  // /api/lists
  if (segs[1] === 'lists') {
    // /api/lists                      GET (list all)  POST (create)
    if (segs.length === 2) {
      if (req.method === 'GET') {
        const files = fs.readdirSync(RULES_DIR).filter(f => f.endsWith('.list'));
        const lists = files.map(f => {
          const name = f.replace(/\.list$/, '');
          const content = fs.readFileSync(path.join(RULES_DIR, f), 'utf8');
          const lines = parseContent(content);
          const ruleCount = lines.filter(l => l.kind === 'rule').length;
          const commentCount = lines.filter(l => l.kind === 'comment').length;
          return { name, ruleCount, commentCount, size: content.length };
        }).sort((a, b) => a.name.localeCompare(b.name));
        return send(res, 200, { lists });
      }
      if (req.method === 'POST') {
        const body = await readJsonBody(req);
        if (!validListName(body.name)) return send(res, 400, { error: '名称非法。允许字母数字 . _ -，1-64 字符' });
        const fp = listFilePath(body.name);
        if (fs.existsSync(fp)) return send(res, 409, { error: '同名列表已存在' });
        const initial = `# ${body.name} 策略\n# 创建于 ${new Date().toISOString()}\n\n`;
        fs.writeFileSync(fp, initial, 'utf8');
        return send(res, 201, { name: body.name });
      }
      return send(res, 405, { error: 'method not allowed' });
    }
    // /api/lists/:name
    if (segs.length === 3) {
      const name = decodeURIComponent(segs[2]);
      if (!validListName(name)) return send(res, 400, { error: '名称非法' });
      const fp = listFilePath(name);
      if (req.method === 'GET') {
        if (!fs.existsSync(fp)) return send(res, 404, { error: 'not found' });
        const content = fs.readFileSync(fp, 'utf8');
        return send(res, 200, { name, content, lines: parseContent(content) });
      }
      if (req.method === 'PUT') {
        if (!fs.existsSync(fp)) return send(res, 404, { error: 'not found' });
        const body = await readJsonBody(req);
        let content;
        if (typeof body.content === 'string') {
          content = body.content.endsWith('\n') ? body.content : body.content + '\n';
        } else if (Array.isArray(body.lines)) {
          content = serializeLines(body.lines);
        } else {
          return send(res, 400, { error: '需要 content 字符串或 lines 数组' });
        }
        fs.writeFileSync(fp, content, 'utf8');
        return send(res, 200, { name, size: content.length });
      }
      if (req.method === 'DELETE') {
        if (!fs.existsSync(fp)) return send(res, 404, { error: 'not found' });
        fs.unlinkSync(fp);
        return send(res, 200, { name });
      }
      return send(res, 405, { error: 'method not allowed' });
    }
  }

  // /api/git/*
  if (segs[1] === 'git') {
    const action = segs[2];
    if (action === 'status' && req.method === 'GET') {
      const [branch, status, remote] = await Promise.all([
        gitExec(['rev-parse', '--abbrev-ref', 'HEAD']),
        gitExec(['status', '--porcelain=v1', '-b']),
        gitExec(['remote', 'get-url', 'origin']),
      ]);
      const lines = status.stdout.split('\n').filter(Boolean);
      const header = lines.shift() || '';
      const files = lines.map(l => ({ status: l.slice(0, 2), path: l.slice(3) }));
      // ahead/behind from header e.g. "## main...origin/main [ahead 1, behind 2]"
      const m = header.match(/\[([^\]]+)\]/);
      let ahead = 0, behind = 0;
      if (m) {
        const a = m[1].match(/ahead (\d+)/); if (a) ahead = Number(a[1]);
        const b = m[1].match(/behind (\d+)/); if (b) behind = Number(b[1]);
      }
      return send(res, 200, {
        branch: branch.stdout.trim() || null,
        remote: remote.ok ? remote.stdout.trim() : null,
        ahead, behind, dirty: files.length > 0, files,
      });
    }
    if (action === 'commit' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const msg = String(body.message || '').trim() || 'update rules';
      const add = await gitExec(['add', '-A', 'rules']);
      if (!add.ok) return send(res, 500, { error: 'git add 失败', detail: add.stderr });
      const commit = await gitExec(['commit', '-m', msg]);
      if (!commit.ok) {
        // 没有可提交的更改也算正常
        if (/nothing to commit/i.test(commit.stdout) || /no changes/i.test(commit.stdout)) {
          return send(res, 200, { committed: false, message: '没有需要提交的更改' });
        }
        return send(res, 500, { error: 'git commit 失败', detail: commit.stderr + commit.stdout });
      }
      return send(res, 200, { committed: true, stdout: commit.stdout });
    }
    if (action === 'push' && req.method === 'POST') {
      const push = await gitExec(['push']);
      if (!push.ok) return send(res, 500, { error: 'git push 失败', detail: push.stderr });
      return send(res, 200, { stdout: push.stdout, stderr: push.stderr });
    }
    if (action === 'pull' && req.method === 'POST') {
      const pull = await gitExec(['pull', '--ff-only']);
      if (!pull.ok) return send(res, 500, { error: 'git pull 失败', detail: pull.stderr });
      return send(res, 200, { stdout: pull.stdout });
    }
    if (action === 'diff' && req.method === 'GET') {
      const d = await gitExec(['diff', '--', 'rules']);
      return send(res, 200, { diff: d.stdout });
    }
  }

  // /api/meta
  if (segs[1] === 'meta' && req.method === 'GET') {
    let originUrl = null, owner = null, repo = null, branch = null;
    const r = await gitExec(['remote', 'get-url', 'origin']);
    if (r.ok) {
      originUrl = r.stdout.trim();
      // git@github.com:owner/repo.git or https://github.com/owner/repo(.git)
      const ssh = originUrl.match(/^git@github\.com:([^/]+)\/(.+?)(\.git)?$/);
      const https = originUrl.match(/^https?:\/\/github\.com\/([^/]+)\/(.+?)(\.git)?$/);
      const m = ssh || https;
      if (m) { owner = m[1]; repo = m[2]; }
    }
    const b = await gitExec(['rev-parse', '--abbrev-ref', 'HEAD']);
    if (b.ok) branch = b.stdout.trim();
    return send(res, 200, { originUrl, owner, repo, branch });
  }

  return send(res, 404, { error: 'unknown endpoint' });
}

// ---------- 静态文件 ----------
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

function serveStatic(req, res, url) {
  let rel = url.pathname === '/' ? '/index.html' : url.pathname;
  const fp = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!fp.startsWith(PUBLIC_DIR)) return send(res, 403, 'forbidden');
  if (!fs.existsSync(fp) || !fs.statSync(fp).isFile()) return send(res, 404, 'not found');
  const ext = path.extname(fp).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': 'no-store',
  });
  fs.createReadStream(fp).pipe(res);
}

// ---------- 主入口 ----------
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (url.pathname.startsWith('/api/')) {
      return await handleApi(req, res, url);
    }
    return serveStatic(req, res, url);
  } catch (err) {
    console.error(err);
    send(res, 500, { error: String(err && err.message || err) });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`\nSurge Rules Manager`);
  console.log(`  Repo:     ${REPO_ROOT}`);
  console.log(`  Open:     http://127.0.0.1:${PORT}`);
  console.log(`  Stop:     Ctrl+C\n`);
});
