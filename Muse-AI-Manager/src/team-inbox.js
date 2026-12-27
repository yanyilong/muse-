'use strict';
// Independent of the task/notification queue. Only a snapshot and its
// original GitHub lines can be requested by this view.
function createTeamInbox(host, { call, esc, ic, stamp }) {
  const $ = s => host.querySelector(s);
  const boxes = { all: '全部留言', pending: '未回清单', broadcast: '全员广播', archive: '旧留言板' };
  host.innerHTML = '<div class="mail-tools"><div class="mail-boxes"></div>' +
    '<div class="mail-filters"><label>' + ic('search') +
    '<input type="search" id="mail-search" placeholder="搜索正文、主题或编号" aria-label="搜索留言"></label>' +
    '<select id="mail-member" aria-label="留言成员"></select>' +
    '<select id="mail-direction" aria-label="收发方向"><option value="all">全部往来</option><option value="in">收到的</option><option value="out">发出的</option></select>' +
    '<button id="mail-refresh" class="tool">刷新留言</button></div></div>' +
    '<div class="mail-alert" role="status"></div>' +
    '<div class="mail-columns"><section class="mail-sidebar"><div class="mail-overview"></div>' +
    '<div class="mail-list" aria-label="留言列表"></div></section>' +
    '<section class="mail-reader" aria-label="留言详情"></section></div>';
  const member = $('#mail-member'), direction = $('#mail-direction'), search = $('#mail-search');
  const reader = $('.mail-reader'), list = $('.mail-list');
  const key = m => m.file + '#' + m.line;
  const identity = m => m.kind !== 'archive' && m.id && indexById.get(m.id) ? m.file + '#' + m.id : key(m);
  const time = m => [m.date, m.time].filter(Boolean).join(' ');
  const parties = m => m.kind === 'note' ? m.from + ' · 个人记录' :
    [m.from, m.to].filter(Boolean).join(' → ') || (m.kind === 'archive' ? '历史留言' : '未回清单');
  const subject = m => m.title || m.body.slice(0, 70) || m.id || '无主题';
  const label = m => m.state ? '<span title="留言原文中的状态，未回清单由诸葛另行维护" class="mail-state ' +
    (m.state === '待回复' ? 'waiting' : m.state === '已办结' ? 'resolved' : '') + '">' + esc(m.state) + '</span>' : '';
  const newest = (a, b) => time(b).localeCompare(time(a)) || b.line - a.line;
  let box, selected, timer, epoch = 0, busy, snapshot, rows, groups, indexById, current, limit;
  const empty = () => ({ ref: '', entries: [], members: [], checkedAt: '', error: '' });

  function install(next, requested = '') {
    snapshot = next;
    const names = new Set(next.members);
    const entries = next.entries.filter(m => m.kind !== 'index' && m.kind !== 'archive').sort(newest);
    indexById = new Map();
    for (const m of entries) {
      for (const name of [m.from, m.to]) {
        if (name && name !== '全员' && /^[\p{L}\p{N}_-]{1,48}$/u.test(name)) names.add(name);
      }
      if (m.id) indexById.set(m.id, indexById.has(m.id) ? null : m);
    }
    // The controller's index can differ from old, unchanged status lines.
    // Never equate a '待回复' label with inclusion in this list.
    groups = {
      all: entries,
      pending: next.entries.filter(m => m.kind === 'index'),
      broadcast: entries.filter(m => m.kind === 'broadcast'),
      archive: next.entries.filter(m => m.kind === 'archive').sort((a,b) => b.line - a.line),
    };
    const previous = requested || member.value;
    if (previous) names.add(previous);
    member.innerHTML = '<option value="">全部成员</option>' +
      Array.from(names).sort((a,b) => a.localeCompare(b,'zh-CN',{numeric:true}))
        .map(n => '<option>' + esc(n) + '</option>').join('');
    member.value = previous;
  }
  const resolve = m => m.kind === 'index' ? indexById.get(m.id) || m : m;
  const matches = m => {
    const msg = resolve(m), name = member.value;
    if (name) {
      const sent = name === msg.from;
      const received = msg.to.split('、').includes(name) || msg.kind === 'broadcast';
      if (!(direction.value === 'in' ? received : direction.value === 'out' ? sent : received || sent)) return false;
    }
    const term = search.value.trim().toLowerCase();
    return !term || [msg.from,msg.to,msg.id,msg.title,msg.body,msg.quote,msg.state,msg.date,m.body].join(' ').toLowerCase().includes(term);
  };
  function original(m) {
    return '<button class="mail-original" data-original="' + esc(key(m)) + '">' + ic('external') + '查看原文</button>';
  }
  function renderMessage(m, focus) {
    const quoted = m.quote ? '<blockquote>' + esc(m.quote) + '</blockquote>' : '';
    return '<article class="mail-message' + (focus ? ' chosen' : '') + '">' +
      '<div class="mail-meta"><b>' + esc(parties(m)) + '</b><time>' + esc(time(m)) + '</time>' + label(m) + '</div>' +
      (!focus && m.title ? '<h3>' + esc(m.title) + '</h3>' : '') +
      quoted + '<div class="mail-body">' + esc(m.body) + '</div>' +
      '<div class="mail-meta"><code>' + esc(m.id || m.file) + '</code>' + original(m) + '</div></article>';
  }
  function renderDetail() {
    if (!current) {
      reader.innerHTML = '<div class="mail-blank">' + ic('mail') + '<b>' +
        (busy && !snapshot.ref ? '正在读取团队留言' : snapshot.ref ? '没有符合条件的留言' : '留言尚未同步') + '</b>' +
        (member.value || search.value ? '<button class="tool" data-clear>清除筛选</button>' : '') + '</div>';
      return;
    }
    const m = resolve(current);
    let context = [];
    if (m.kind !== 'index' && m.kind !== 'archive') {
      // Trace exact IDs in both directions. Ambiguous IDs and free-text
      // mentions cannot create a relation to a different conversation.
      const seen = new Set([m]), connected = new Map();
      const add = (a,b) => {
        if (!connected.has(a)) connected.set(a, []);
        connected.get(a).push(b);
      };
      for (const item of groups.all) {
        for (const id of item.refs) {
          const parent = indexById.get(id);
          if (parent) { add(parent, item); add(item, parent); }
        }
      }
      for (const item of seen) for (const other of connected.get(item) || []) seen.add(other);
      seen.delete(m);
      context = [...seen].sort((a,b) => newest(b,a));
    }
    const note = current.kind === 'index' && m !== current
      ? '<div class="mail-index"><b>诸葛的未回清单</b>' + esc(current.body) + original(current) + '</div>' : '';
    reader.innerHTML = '<h2>' + esc(m.title || (m.kind === 'archive' ? '历史留言' : m.id || '留言详情')) + '</h2>' +
      note + renderMessage(m, true) +
      (context.length ? '<h3 class="mail-context">关联往来 <small>' + context.length + ' 条 · 按时间排列</small></h3>' +
        context.map(item => renderMessage(item, false)).join('') : '');
  }
  function renderList() {
    list.innerHTML = rows.slice(0,limit).map((raw,i) => {
      const m = resolve(raw);
      return '<button class="mail-item" data-mail="' + i + '" aria-pressed="' + (raw === current) + '">' +
        '<span class="mail-meta"><b>' + esc(parties(m)) + '</b><time>' + esc(time(m).slice(5)) + '</time></span>' +
        '<strong>' + esc(subject(m)) + '</strong>' +
        '<span class="mail-meta"><span>' + esc((raw.kind === 'index' ? raw.body : m.body || m.quote || m.id).slice(0, 100)) +
        '</span>' + label(m) + '</span></button>';
    }).join('') + (rows.length > limit ? '<button class="tool mail-more" data-more>显示更多</button>' : '') ||
      '<p class="mail-none">' + (busy ? '正在同步…' : '暂无留言') + '</p>';
  }
  function render(reset = false) {
    if (reset) { selected = ''; limit = 80; }
    const scroll = reset ? 0 : list.scrollTop, y = reader.scrollTop;
    direction.disabled = !member.value;
    if (direction.disabled) direction.value = 'all';
    $('.mail-boxes').innerHTML = Object.entries(boxes).map(([name,title]) =>
      '<button data-box="' + name + '" aria-pressed="' + (name === box) + '">' + title +
      '<span>' + groups[name].length + '</span></button>').join('');
    rows = groups[box].filter(matches);
    const prev = selected;
    current = rows.find(m => identity(m) === selected) || rows[0];
    selected = current ? identity(current) : '';
    if (current) limit = Math.max(limit, rows.indexOf(current)+1);
    $('.mail-overview').innerHTML = '<b>' + (box === 'pending' ? '诸葛维护 · ' : '') + rows.length + ' 条</b><span>' +
      (busy ? '同步中…' : snapshot.checkedAt ? '同步于 ' + stamp(snapshot.checkedAt) : '尚未同步') + '</span>';
    $('.mail-alert').textContent = (snapshot.stale && snapshot.ref ? '正在显示上次同步结果。' : '') + (snapshot.error || '');
    $('#mail-refresh').disabled = busy;
    renderList();
    renderDetail();
    list.scrollTop = scroll;
    reader.scrollTop = selected && prev === selected ? y : 0;
  }
  async function refresh(force = false) {
    if (busy || host.hidden) return;
    const ticket = epoch;
    busy = true;
    $('#mail-refresh').disabled = true;
    $('#mail-refresh').textContent = '同步中…';
    try {
      if (!force && !snapshot.ref) {
        const cache = await call('team-messages', {cachedOnly:true});
        if (ticket !== epoch) return;
        if (cache.ref) {
          install(cache);
          render();
        }
      }
      const next = await call('team-messages', {force});
      if (ticket === epoch) install(next);
    } catch (err) {
      if (ticket === epoch) snapshot = {...snapshot, stale:true, error:err.message};
    } finally {
      if (ticket === epoch) {
        busy = false;
        $('#mail-refresh').textContent = '刷新留言';
        render();
      }
    }
  }
  host.addEventListener('click', e => {
    const button = e.target.closest('button');
    if (!button) return;
    const d = button.dataset;
    if (button.id === 'mail-refresh') return void refresh(true);
    if (d.box) { box = d.box; return render(true); }
    if (d.more !== undefined) { limit += 80; return renderList(); }
    if (d.clear !== undefined) { member.value = search.value = ''; return render(true); }
    if (d.mail !== undefined) {
      current = rows[Number(d.mail)];
      selected = identity(current);
      list.querySelector('[aria-pressed=true]')?.setAttribute('aria-pressed','false');
      button.setAttribute('aria-pressed','true');
      renderDetail();
      reader.scrollTop = 0;
    }
    if (d.original) {
      const m = snapshot.entries.find(item => key(item) === d.original);
      if (m) call('message-open-source', {ref:snapshot.ref, file:m.file, line:m.line})
        .catch(e => { $('.mail-alert').textContent = e.message; });
    }
  });
  member.onchange = direction.onchange = search.oninput = () => render(true);
  function open(name) {
    box = 'all';
    member.value = search.value = '';
    direction.value = 'all';
    busy = true;
    install(empty(), name);
    render(true);
    busy = false;
    void refresh();
    timer = setInterval(() => { if (!document.hidden) void refresh(); }, 60000);
  }
  function close() {
    clearInterval(timer);
    epoch++;
    snapshot = groups = indexById = rows = current = null;
    reader.replaceChildren();
    list.replaceChildren();
    search.value = '';
    member.replaceChildren();
  }
  return { open, close };
}
