// Surge Rules Manager — 前端
const RULE_TYPES = [
  'DOMAIN', 'DOMAIN-SUFFIX', 'DOMAIN-KEYWORD', 'DOMAIN-SET',
  'IP-CIDR', 'IP-CIDR6', 'IP-ASN', 'GEOIP',
  'USER-AGENT', 'URL-REGEX', 'PROCESS-NAME',
  'AND', 'OR', 'NOT',
  'DEST-PORT', 'SRC-IP', 'SRC-PORT', 'IN-PORT', 'PROTOCOL', 'SUBNET',
];

const state = {
  lists: [],           // [{name, ruleCount,...}]
  current: null,       // current list name
  lines: [],           // lines of current list
  meta: null,          // { originUrl, owner, repo, branch }
};

// ---------- API ----------
async function api(path, opts = {}) {
  const res = await fetch(path, {
    method: opts.method || 'GET',
    headers: { 'Content-Type': 'application/json' },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text();
  if (!res.ok) throw new Error(data.error || data || res.statusText);
  return data;
}

// ---------- UI helpers ----------
const $ = (id) => document.getElementById(id);
function toast(msg, kind = '') {
  const t = $('toast'); t.textContent = msg; t.className = 'toast ' + kind; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => { t.hidden = true; }, 2500);
}
function el(tag, props = {}, children = []) {
  const e = document.createElement(tag);
  Object.entries(props).forEach(([k, v]) => {
    if (k === 'class') e.className = v;
    else if (k === 'dataset') Object.assign(e.dataset, v);
    else if (k.startsWith('on')) e.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k in e) e[k] = v;
    else e.setAttribute(k, v);
  });
  (Array.isArray(children) ? children : [children]).forEach(c => {
    if (c == null || c === false) return;
    e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
  });
  return e;
}

// ---------- 加载 ----------
async function loadAll() {
  const [{ lists }, meta, gs] = await Promise.all([
    api('/api/lists'), api('/api/meta'), api('/api/git/status'),
  ]);
  state.lists = lists;
  state.meta = meta;
  renderSidebar();
  renderGitStatus(gs);
  renderRepoMeta();
  if (!state.current && lists[0]) await selectList(lists[0].name);
  else if (state.current) await selectList(state.current);
}

async function selectList(name) {
  state.current = name;
  const data = await api(`/api/lists/${encodeURIComponent(name)}`);
  state.lines = data.lines;
  $('curName').textContent = name + '.list';
  renderSubscription();
  renderSidebar();
  renderRules();
}

// ---------- 渲染 ----------
function renderGitStatus(gs) {
  const dirty = gs.dirty;
  const cls = dirty ? 'dirty' : 'clean';
  const aheadBehind = (gs.ahead || gs.behind) ? ` (↑${gs.ahead} ↓${gs.behind})` : '';
  const fileCount = gs.files.length;
  $('gitStatus').innerHTML = `<span class="${cls}">●</span> ${gs.branch || '?'}${aheadBehind}` +
    (dirty ? ` · ${fileCount} 个文件待提交` : ' · 工作树干净');
}

function renderRepoMeta() {
  const m = state.meta;
  if (!m || !m.owner) {
    $('repoMeta').textContent = '未配置 remote origin';
    return;
  }
  $('repoMeta').innerHTML = `${m.owner}/${m.repo}<br/>分支：${m.branch || '?'}`;
}

function renderSidebar() {
  const nav = $('listNav'); nav.innerHTML = '';
  state.lists.forEach(l => {
    const active = l.name === state.current;
    nav.appendChild(el('li', {
      class: active ? 'active' : '',
      onclick: () => selectList(l.name),
    }, [
      el('span', { class: 'name' }, l.name),
      el('span', { class: 'count' }, String(l.ruleCount)),
    ]));
  });
}

function renderSubscription() {
  const m = state.meta;
  if (!m || !m.owner || !state.current) { $('subscription').textContent = ''; return; }
  const url = `https://raw.githubusercontent.com/${m.owner}/${m.repo}/${m.branch || 'main'}/rules/${state.current}.list`;
  const s = $('subscription');
  s.textContent = url;
  s.title = '点击复制订阅 URL';
  s.onclick = () => { navigator.clipboard.writeText(url); toast('订阅 URL 已复制', 'ok'); };
}

function renderRules() {
  const body = $('rulesBody'); body.innerHTML = '';
  const lines = state.lines;
  if (lines.filter(l => l.kind !== 'blank').length === 0) {
    $('emptyHint').hidden = false;
  } else {
    $('emptyHint').hidden = true;
  }
  lines.forEach((line, i) => body.appendChild(renderRow(line, i)));
}

function renderRow(line, i) {
  if (line.kind === 'blank') {
    return el('tr', { class: 'blank' }, [
      el('td', { class: 'col-idx' }, String(i + 1)),
      el('td', { class: 'col-type', colSpan: 3 }, '— 空行 —'),
      el('td', { class: 'col-act' }, [
        el('div', { class: 'row-act' }, [
          el('button', { title: '删除', onclick: () => deleteLine(i) }, '×'),
        ]),
      ]),
    ]);
  }
  if (line.kind === 'comment') {
    return el('tr', { class: 'comment' }, [
      el('td', { class: 'col-idx' }, String(i + 1)),
      el('td', { class: 'col-type' }, '# 注释'),
      el('td', { class: 'col-value', colSpan: 2 }, [
        el('input', {
          value: line.comment || '',
          style: 'width:100%',
          onchange: (e) => { state.lines[i].comment = e.target.value; saveDebounced(); },
        }),
      ]),
      el('td', { class: 'col-act' }, [
        el('div', { class: 'row-act' }, [
          el('button', { title: '上移', onclick: () => moveLine(i, -1) }, '↑'),
          el('button', { title: '下移', onclick: () => moveLine(i, 1) }, '↓'),
          el('button', { title: '删除', onclick: () => deleteLine(i) }, '×'),
        ]),
      ]),
    ]);
  }
  // rule
  const typeSel = el('select', {
    onchange: (e) => { state.lines[i].type = e.target.value; saveDebounced(); },
  });
  RULE_TYPES.forEach(t => typeSel.appendChild(el('option', { value: t, selected: t === line.type }, t)));
  if (!RULE_TYPES.includes(line.type)) {
    typeSel.appendChild(el('option', { value: line.type, selected: true }, line.type));
  }
  return el('tr', { class: 'rule' }, [
    el('td', { class: 'col-idx' }, String(i + 1)),
    el('td', { class: 'col-type' }, [typeSel]),
    el('td', { class: 'col-value' }, [
      el('input', {
        value: line.value || '', style: 'width:100%',
        placeholder: 'example.com',
        onchange: (e) => { state.lines[i].value = e.target.value; saveDebounced(); },
      }),
    ]),
    el('td', { class: 'col-opts' }, [
      el('input', {
        value: (line.options || []).join(','), style: 'width:100%',
        placeholder: 'no-resolve',
        onchange: (e) => {
          state.lines[i].options = e.target.value.split(',').map(s => s.trim()).filter(Boolean);
          saveDebounced();
        },
      }),
    ]),
    el('td', { class: 'col-act' }, [
      el('div', { class: 'row-act' }, [
        el('button', { title: '上移', onclick: () => moveLine(i, -1) }, '↑'),
        el('button', { title: '下移', onclick: () => moveLine(i, 1) }, '↓'),
        el('button', { title: '删除', onclick: () => deleteLine(i) }, '×'),
      ]),
    ]),
  ]);
}

// ---------- 编辑操作 ----------
function moveLine(i, d) {
  const j = i + d;
  if (j < 0 || j >= state.lines.length) return;
  const t = state.lines[i]; state.lines[i] = state.lines[j]; state.lines[j] = t;
  renderRules(); saveDebounced();
}
function deleteLine(i) {
  state.lines.splice(i, 1);
  renderRules(); saveDebounced();
}
function addRule() {
  state.lines.push({ kind: 'rule', type: 'DOMAIN-SUFFIX', value: '', options: [] });
  renderRules(); saveDebounced();
  // focus new value input
  setTimeout(() => {
    const inputs = $('rulesBody').querySelectorAll('tr.rule .col-value input');
    inputs[inputs.length - 1]?.focus();
  }, 0);
}
function addComment() {
  state.lines.push({ kind: 'comment', comment: '' });
  renderRules(); saveDebounced();
}

let saveTimer = null;
function saveDebounced() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveCurrent, 350);
}
async function saveCurrent() {
  if (!state.current) return;
  try {
    await api(`/api/lists/${encodeURIComponent(state.current)}`, {
      method: 'PUT',
      body: { lines: state.lines },
    });
    // refresh sidebar counts + git status
    const [{ lists }, gs] = await Promise.all([api('/api/lists'), api('/api/git/status')]);
    state.lists = lists;
    renderSidebar(); renderGitStatus(gs);
  } catch (e) {
    toast('保存失败：' + e.message, 'err');
  }
}

// ---------- 列表 CRUD ----------
async function newList() {
  const name = prompt('新列表名称（字母/数字/-/_/.，无需 .list 后缀）');
  if (!name) return;
  try {
    await api('/api/lists', { method: 'POST', body: { name } });
    toast('已创建', 'ok');
    state.current = name;
    await loadAll();
  } catch (e) { toast('创建失败：' + e.message, 'err'); }
}
async function deleteList() {
  if (!state.current) return;
  if (!confirm(`确认删除列表 ${state.current}.list？此操作仅删除文件，需要提交才会同步到 GitHub。`)) return;
  try {
    await api(`/api/lists/${encodeURIComponent(state.current)}`, { method: 'DELETE' });
    state.current = null;
    await loadAll();
    toast('已删除', 'ok');
  } catch (e) { toast('删除失败：' + e.message, 'err'); }
}

// ---------- 原始编辑 ----------
function openRawEdit() {
  if (!state.current) return;
  $('rawName').textContent = state.current + '.list';
  // serialize lines back to content (let backend do it via PUT)
  const text = state.lines.map(l => {
    if (l.kind === 'blank') return '';
    if (l.kind === 'comment') return `# ${l.comment || ''}`;
    return [l.type, l.value, ...(l.options || [])].filter(Boolean).join(',');
  }).join('\n');
  $('rawText').value = text;
  $('rawModal').hidden = false;
}
async function saveRawEdit() {
  try {
    await api(`/api/lists/${encodeURIComponent(state.current)}`, {
      method: 'PUT', body: { content: $('rawText').value },
    });
    $('rawModal').hidden = true;
    await selectList(state.current);
    toast('已保存', 'ok');
  } catch (e) { toast('保存失败：' + e.message, 'err'); }
}

// ---------- 提交 ----------
async function openCommit() {
  const [diff, gs] = await Promise.all([api('/api/git/diff'), api('/api/git/status')]);
  $('commitDiff').textContent = diff.diff.trim() || '（rules/ 下没有差异）';
  $('commitMsg').value = `update rules (${gs.files.length} files)`;
  $('commitModal').hidden = false;
}
async function doCommit() {
  const msg = $('commitMsg').value.trim() || 'update rules';
  $('btnCommitDo').disabled = true;
  try {
    const c = await api('/api/git/commit', { method: 'POST', body: { message: msg } });
    if (c.committed === false) toast(c.message || '无更改', '');
    else {
      try {
        await api('/api/git/push', { method: 'POST' });
        toast('提交并推送成功', 'ok');
      } catch (e) {
        toast('提交成功，推送失败：' + e.message, 'err');
      }
    }
    $('commitModal').hidden = true;
    const gs = await api('/api/git/status'); renderGitStatus(gs);
  } catch (e) {
    toast('提交失败：' + e.message, 'err');
  } finally {
    $('btnCommitDo').disabled = false;
  }
}

// ---------- 事件绑定 ----------
$('btnReload').onclick = () => loadAll();
$('btnNewList').onclick = newList;
$('btnDeleteList').onclick = deleteList;
$('btnAddRule').onclick = addRule;
$('btnAddComment').onclick = addComment;
$('btnRawEdit').onclick = openRawEdit;
$('btnRawCancel').onclick = () => { $('rawModal').hidden = true; };
$('btnRawSave').onclick = saveRawEdit;
$('btnCommit').onclick = openCommit;
$('btnCommitCancel').onclick = () => { $('commitModal').hidden = true; };
$('btnCommitDo').onclick = doCommit;

loadAll().catch(e => toast('加载失败：' + e.message, 'err'));
