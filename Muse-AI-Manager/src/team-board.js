'use strict';
// The shell and board show the same balance without extrapolating a token
// count from the rounded percentage on the Muse settings page.
function fixedBalance(q) {
  if (q?.extra_expires === 'expired') return '已过期';
  if (q?.extra_left) return String(q.extra_left).replace(/^(剩余|剩餘|余额|餘額|remaining|left)\s*:?\s*|\s*(remaining|left)$/gi, '').replace(/个词元/g, '词元');
  return Number.isFinite(q?.extra_used_pct) ? Math.round((100 - q.extra_used_pct) * 10) / 10 + '%' : '';
}
function fixedExpiry(q) {
  const value = q?.extra_expires;
  return value === 'never' ? '从不过期' : value && value !== 'expired' ? value + ' 到期' : '';
}
// Local Manager surface. Isolate board styling and keyboard controls from the account shell.
function createBoardView(host, { call, getAccounts, applyQuota, exit }) {
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `<link rel="stylesheet" href="team-board.css"><link rel="stylesheet" href="team-inbox.css"><header><button class="exit" data-act="exit" title="返回账号管理器" aria-label="返回账号管理器"></button><div class="brand"><svg viewBox="0 0 39 36" fill="none"><path d="M3 27 10 8q1-3 3 0l7 20 7-20q1-3 3 0l6 19" stroke="#79e3bf" stroke-linejoin="round" stroke-linecap="round" stroke-width="5"/><path d="m9 29 4-11 4 11Z" fill="#478c79"/></svg><b>Muse</b><i></i><h1>任务看板</h1></div><nav aria-label="视图"></nav><button class="source" data-act="source"></button><span id="mail-origin" hidden>GitHub 留言箱 · 只读</span></header>
<div class="tools"><div class="left"><b>诸葛团队</b><span class="count"></span></div><div class="right"><label class="filter" id="find"><input type="search" placeholder="搜索任务或成员" aria-label="搜索任务或成员"></label><label class="select"><select class="control" id="category" aria-label="业务线"></select></label><label class="select"><select class="control" id="owner" aria-label="成员"></select></label><button class="tool" data-act="reload">刷新任务</button><button class="tool" data-act="quota">刷新额度</button><button class="toggle" data-act="tests" aria-pressed="false"><i class="switch"></i>显示联调</button></div></div>
<div class="error-note" role="status"></div><div class="quota-summary" role="status"></div><main></main><section id="inbox" hidden aria-label="团队留言"></section><dialog id="detail" aria-labelledby="drawerTitle"></dialog>
`;
  const $ = (s) => root.querySelector(s),
    $$ = (s) => [...root.querySelectorAll(s)];
  let data = [],
    source = {},
    roles = {},
    syncing = false,
    quotaBusy = false,
    quotaSummary = '',
    active = false,
    timer,
    epoch = 0,
    signature = '';
  const quotaStatus = new Map();
  const paths = {
    mail: 'M2 4h20v16H2zM3 6l9 7 9-7',
    graph: 'M10 12h4m-4 0c4 0 2-7 6-7m-6 7c4 0 2 7 6 7M2 9h7v6H2zM16 2h6v6h-6zM16 16h6v6h-6z',
    board: 'M3 4h18v16H3zM9 4v16M15 4v16',
    list: 'M8 5h13M8 12h13M8 19h13M3 5h1M3 12h1M3 19h1',
    chart: 'M3 3v18h18M8 16v-5M13 16V5M18 16V9',
    down: 'm6 9 6 6 6-6',
    right: 'm9 6 6 6-6 6',
    search: 'M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0zm-2 6 6 6',
    close: 'M6 6l12 12M18 6 6 18',
    zoom: 'M5 12h14M12 5v14',
    minus: 'M5 12h14',
    fit: 'M9 3H3v6m12-6h6v6M3 15v6h6m12-6v6h-6',
    check: 'M21 12a9 9 0 1 1-4-7m-9 6 4 4 9-10',
    run: 'M12 3a9 9 0 1 0 9 9M12 3v9h9M16 4l1 .5m3 3 .5 1',
    wait: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0zM12 7v5l3 2',
    pause: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0zM9.5 8.5v7m5-7v7',
    review: 'M5 4h14v16H5zM9 4V2h6v2m-6 8 2 2 4-5',
    alert: 'M12 3 2 20h20L12 3zM12 9v4m0 3v.1',
    info: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0zM12 11v5m0-9v.1',
    external: 'M14 3h7v7m0-7L10 14m1-9H4v15h15v-7',
    all: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
    flag: 'M5 21V4c4-4 9 4 15 0v10c-6 4-11-4-15 0',
    layers: 'm2 8 10-5 10 5-10 5zM2 12l10 5 10-5M2 16l10 5 10-5',
    back: 'M20 12H4m6-6-6 6 6 6',
  };
  function ic(k) {
    return '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="' + paths[k] + '"/></svg>';
  }
  const gh =
    '<svg viewBox="0 0 24 24" width="19" height="19" fill="currentColor"><path d="M12 1a11 11 0 0 0-3.5 21.4c.6.1.8-.2.8-.5v-2.2c-3.1.7-3.8-1.3-3.8-1.3-.5-1.3-1.3-1.7-1.3-1.7-1-.7.1-.7.1-.7 1.1.1 1.7 1.2 1.7 1.2 1 1.7 2.6 1.2 3.3.9.1-.7.4-1.2.7-1.5-2.5-.3-5.1-1.2-5.1-5.5 0-1.2.4-2.2 1.2-3-.1-.3-.5-1.4.1-3 0 0 1-.3 3.1 1.2a11 11 0 0 1 5.7 0C17 4.8 18 5.1 18 5.1c.6 1.6.2 2.7.1 3 .8.8 1.2 1.8 1.2 3 0 4.3-2.7 5.2-5.2 5.5.4.4.8 1.1.8 2.1v3.2c0 .3.2.6.8.5A11 11 0 0 0 12 1"/></svg>';
  const lead = '诸葛', unassigned = '未分配';
  let people = [lead];
  const palette = ['#68c6ff', '#be9dff', '#ffbf74', '#4edacd', '#ff9fc1', '#b2d984', '#999fff'];
  const colorOf = (n) => people[n] === unassigned ? '#a7b3c0' : n === 0 ? '#61edcc' : palette[(n - 1) % palette.length];
  const byName = new Intl.Collator('zh-CN', { numeric: true });
  // Only a role binding or a visible task can add a teammate. Keep the
  // selection and open drawers attached to names across a roster reorder.
  function updateRoster() {
    const names = new Set(Object.keys(roles));
    names.delete(unassigned);
    for (const t of data) if (tests || !t.test) names.add(t.member);
    names.delete(lead);
    const pending = names.delete(unassigned);
    const next = [lead, ...Array.from(names).sort(byName.compare)];
    if (pending) next.push(unassigned);
    if (next.length === people.length && next.every((m, i) => people[i] === m)) return;
    const selected = $('#owner').value;
    historyStack = historyStack.map(action => {
      if (!action.startsWith('member:')) return action;
      const index = next.indexOf(people[Number(action.slice(7))]);
      return index >= 0 ? 'member:' + index : null;
    }).filter(Boolean);
    if (dialog.open && !historyStack.length) dialog.close();
    people = next;
    $('#owner').innerHTML = opt(people, '全部成员');
    if (people.includes(selected)) $('#owner').value = selected;
  }
  const sc = {
      退回: 'red',
      等待中: 'amber',
      进行中: 'blue',
      待审核: 'amber',
      待领取: 'violet',
      待核对: 'red',
      已完成: 'accent',
      已领取: 'blue',
      首轮完成: '#55d6cd',
      常驻: 'cool',
      已暂停: 'pause',
      已替代: '#95a4b2',
      已取消: '#c2b8bc',
    },
    statuses = Object.keys(sc),
    views = ['节点图', '分栏看板', '任务列表', '统计分析', '团队留言', '交付中心'];
  const MAIL = 4, DELIVERY = 5;
  let mine = true, selectedTask, preview;
  const decisions = t => (t.delivery?.rows || []).filter(row => row.status === '等我确认').length;
  const ongoing = t => !t.test && ['进行中', '已领取', '等待中', '待审核', '退回'].includes(t.state);
  let view = 0,
    flag = '',
    tests = false,
    zoom = 1,
    pan = [0, 0],
    historyStack = [],
    drag = null;
  const esc = (t) =>
    String(t).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
  const col = (s) => (sc[s]?.startsWith('#') ? sc[s] : 'var(--' + (sc[s] || 'cool') + ')'),
    state = (s) => '<span class="state" data-paint="--c:' + col(s) + '">' + s + '</span>';
  const count = (a, s) => a.filter((t) => t.state === s).length,
    member = (a, n) => a.filter((t) => t.member === people[n]);
  const sorted = (a) =>
    [...a].sort(
      (a, b) => statuses.indexOf(a.state) - statuses.indexOf(b.state) || b.date.localeCompare(a.date) || b.id - a.id,
    );
  const opt = (a, t) =>
    '<option value="">' + t + '</option>' + a.map((n) => '<option>' + esc(n) + '</option>').join('');
  function bot(n) {
    if (people[n] === unassigned || n < 0) return ic('info');
    const shape = n === 0 ? 0 : 1 + ((n - 1) % 3),
      c = colorOf(n),
      top = [
        '<path d="M18 24 14 7l12 9L32 3l6 13 12-9-4 17" fill="' +
          c +
          '"/><path d="m28 15 4-6 4 6-4 4Z" fill="#173f39"/>',
        '<path d="M30 19V8h10" stroke="' +
          c +
          '" stroke-width="3" fill="none"/><circle cx="41" cy="8" r="4" fill="' +
          c +
          '"/>',
        '<path d="M12 30 10 8q0-2 3-1l16 13h6L51 7q3-1 3 1l-2 22" fill="' +
          c +
          '"/><path d="m14 13 2 10 6-3m28-7-2 10-6-3" fill="#51426f"/>',
        '<path d="M13 26a19 19 0 0 1 38 0M27 22V8h10v14" fill="' +
          c +
          '"/><path d="M32 9v10" stroke="#a56330" stroke-width="3"/>',
      ][shape];
    return (
      '<svg class="bot" viewBox="0 0 64 64" aria-hidden="true">' +
      top +
      '<path d="M6 30h52q4 0 4 4v8q0 4-4 4H6q-4 0-4-4v-8q0-4 4-4" fill="' +
      c +
      '"/><rect x="8" y="18" width="48" height="38" rx="15" fill="' +
      c +
      '" stroke="#17252b" stroke-width="2"/><rect x="13" y="25" width="38" height="23" rx="10" fill="#11212c"/><g fill="' +
      c +
      '"><rect x="21" y="31" rx="3" width="5" height="10"/><rect x="38" y="31" rx="3" width="5" height="10"/></g><path d="M29 40q3 3 6 0" stroke="' +
      c +
      '" fill="none" stroke-linecap="round" stroke-width="1.8"/><path d="M20 21h20" stroke="white" opacity=".45" stroke-width="2.5" stroke-linecap="round"/>' +
      (shape === 3 ? '<rect x="6" y="20" width="52" height="5" rx="2" fill="#ffe1a5"/>' : '') +
      '</svg>'
    );
  }
  const btn = (act, word, cl = '') => '<button class="' + cl + '" data-act="' + esc(act) + '">' + word + '</button>';
  $('#find').insertAdjacentHTML('afterbegin', ic('search'));
  $$('.select').forEach((e) => e.insertAdjacentHTML('beforeend', ic('down')));
  $('.exit').innerHTML = ic('back');
  $('#owner').innerHTML = opt(people, '全部成员');
  function filtered(status = true) {
    const key = $('input').value.trim().toLowerCase(),
      m = $('#owner').value,
      c = $('#category').value;
    return sorted(
      data.filter(
        (t) =>
          (tests || !t.test) &&
          (!status || !flag || t.state === flag) &&
          (!m || m === t.member) &&
          (!c || c === t.cat) &&
          [t.title, t.member, t.file, t.note, t.state, t.cat,
            ...(t.delivery?.rows || []).map(r => r.name), ...(t.delivery?.files || [])].join(' ').toLowerCase().includes(key),
      ),
    );
  }
  const empty = () =>
    '<div class="empty"><h2>没有符合条件的任务</h2>换个关键词，或查看全部业务。' +
    btn('reset', '清除筛选', 'control') +
    '</div>';
  function metrics(a) {
    // The empty status clears only this row. Counts keep the current
    // member, business, search and test-card scope in every view.
    const cats = ['', '进行中', '待审核', '待领取', '待核对', '等待中', '已暂停', '已完成'];
    const icons = { 进行中: 'run', 待审核: 'review', 待领取: 'wait', 待核对: 'alert', 已完成: 'check',
      已领取: 'layers', 退回: 'alert', 等待中: 'wait', 已暂停: 'pause' };
    for (const s of ['已领取', '退回']) if (count(a, s)) cats.push(s);
    if (flag && !cats.includes(flag)) cats.push(flag);
    return (
      '<div class="metrics" role="group" aria-label="任务状态">' +
      cats
        .map(
          (s) =>
            '<button data-paint="--c:' +
            (s ? col(s) : 'var(--accent)') +
            '" data-act="state:' +
            s +
            '" aria-pressed="' + (flag === s) +
            '" class="' +
            (flag === s ? 'on' : '') +
            '">' +
            ic(s ? icons[s] || 'layers' : 'all') +
            (s || '全部') +
            '<b>' +
            (s ? count(a, s) : a.length) +
            '</b></button>',
        )
        .join('<i class="bar"></i>') +
      ($('#category').value || $('#owner').value || $('input').value ? btn('reset', '重置', 'reset') : '') +
      '</div>'
    );
  }
  // Quota belongs to a bound account, never to a display name or the order in the sidebar.
  function account(n) {
    if (!people[n] || people[n] === unassigned || !Object.hasOwn(roles, people[n])) return;
    const id = roles[people[n]];
    return id && getAccounts().find((a) => a.id === id && a.platformId === 'muse');
  }
  const canReadQuota = a => a?.confirmed && a.profile?.enabled !== false;
  function stamp(value) {
    const d = new Date(value);
    return Number.isFinite(+d)
      ? d.toLocaleString('zh-CN', {
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        })
      : '未获取';
  }
  function quota(n) {
    const a = account(n),
      q = a?.quota,
      used = q?.weekly_used_pct;
    const left =
      q?.found !== false && Number.isFinite(used) && used >= 0 && used <= 100
        ? Math.round((100 - used) * 10) / 10
        : null;
    const old = left === null || !q?.checked_at || !(Date.now() - Date.parse(q.checked_at) < 10 * 60000);
    const last = quotaStatus.get(a?.id);
    const tag = last?.status === '读取中' || last?.checkedAt === q?.checked_at ? last : null;
    const status = !a ? '未绑定账号' : !a.confirmed ? '请确认登录' : !canReadQuota(a) ? '已停用'
      : tag?.status || (left === null ? '未获取' : old ? '上次记录' : '');
    const info = tag?.reason && status === tag.status ? status + ' · ' + tag.reason : status;
    const previous = left !== null && (old || (status && status !== '已更新'));
    const read = q?.checked_at && left !== null ? stamp(q.checked_at) : '';
    const shortTime = read && new Date(q.checked_at).toDateString() === new Date().toDateString() ? read.slice(-5) : read;
    const caption = a ? (status || '最近读取') + (shortTime ? ' · ' + shortTime : '') : '';
    const label = left === null ? (a ? '未获取' : '未绑定') : left + '%';
    const color = left === null ? '#adbac5' : left <= 10 ? '#ff9589' : left <= 25 ? '#ffc477' : '#7ce2bf';
    const fixed = fixedBalance(q) || (a ? '未获取' : '未绑定');
    const expires = fixedExpiry(q);
    const hint =
      info +
      (read ? (info ? ' · ' : '') + '最近读取 ' + read : '') +
      (q?.weekly_reset ? ' · 重置 ' + q.weekly_reset : '') +
      (fixedBalance(q) ? ' · 固定额度 ' + fixed + (expires ? ' · ' + expires : '') : '');
    return { left, color, info, label, hint, old, fixed, expires, previous, status, caption };
  }
  function meter(n, showFixed = true) {
    const q = quota(n);
    return (
      '<span class="quota" title="' +
      esc(q.hint) +
      '" data-paint="--meter:' +
      q.color +
      ';--remaining:' +
      (q.left ?? 0) +
      '%"><span><span>' +
      (q.previous ? '上次周余' : '周额度剩余') +
      '</span><b>' +
      q.label +
      '</b></span><i></i>' +
      (showFixed ? '<span class="fixed"><span>固定额度</span><b>' + esc(q.fixed) + '</b></span>' : '') +
      (showFixed && q.caption ? '<span class="quota-status" data-status="' + esc(q.status) + '">' + esc(q.caption) + '</span>' : '') +
      '</span>'
    );
  }
  function mini(m, withQuota = true) {
    const n = people.indexOf(m),
      q = quota(n);
    return (
      '<span class="mini">' +
      bot(n) +
      '<span class="role-name" title="' + esc(m) + '">' + esc(m) + '</span>' +
      (withQuota && n >= 0 && m !== unassigned
        ? '<span class="inline-quota" data-paint="--meter:' +
          q.color +
          '" title="' +
          esc(q.hint) +
          '">' + (q.previous ? '上次周余 ' : '周余 ') +
          q.label +
          '</span>'
        : '') +
      '</span>'
    );
  }
  function quotaButton(n) {
    return (
      '<button class="control" data-act="quota:' +
      n +
      '" ' +
      (!canReadQuota(account(n)) || quotaBusy ? 'disabled' : '') +
      '>刷新额度</button>'
    );
  }
  function quotaTable(a) {
    return (
      '<section class="block full quota-table"><div class="flex split"><h2>工作量与额度</h2><small>工作量按筛选范围统计，额度取账号最近一次读数</small></div><div class="table"><table><thead><tr><th>成员</th><th>已完成</th><th>进行中</th><th>待审核</th><th>任务总数</th><th>周额度</th><th>固定额度剩余</th><th>读取时间</th><th></th></tr></thead><tbody>' +
      people
        .filter(m => m !== unassigned)
        .map((m, n) => {
          const jobs = member(a, n),
            q = quota(n),
            read = account(n)?.quota?.checked_at;
          return (
            '<tr><td>' +
            btn('member:' + n, mini(m, false)) +
            '</td>' +
            ['已完成', '进行中', '待审核'].map((s) => '<td>' + (source.ref ? count(jobs, s) : '—') + '</td>').join('') +
            '<td>' +
            (source.ref ? jobs.length : '—') +
            '</td><td>' +
            meter(n, false) +
            '</td><td class="fixed">' + esc(q.fixed) + '<br><small>' + esc(q.expires) + '</small>' +
            '</td><td class="meta">' +
            (read ? stamp(read) : '—') +
            '<br>' +
            esc(q.info) +
            '</td><td>' +
            quotaButton(n) +
            '</td></tr>'
          );
        })
        .join('') +
      '</tbody></table></div><p class="desc">主控审核别人的任务不计入本人完成数。剩余额度是账号读数，不能换算成某个任务的消耗。</p></section>'
    );
  }
  function quotaDetail(n, a) {
    if (!people[n] || people[n] === unassigned) return '';
    const q = quota(n),
      acct = account(n),
      jobs = member(a, n);
    return (
      '<section class="drawer-quota">' +
      meter(n) +
      '<p>' +
      esc(q.hint || '暂无读取记录') +
      '</p><p>已完成 ' +
      count(jobs, '已完成') +
      ' 份，进行中 ' +
      count(jobs, '进行中') +
      ' 份，待审核 ' +
      count(jobs, '待审核') +
      ' 份。</p>' +
      (acct ? quotaButton(n) : '<p>请返回主界面，在「更多工具 → 绑定团队成员」选择账号。</p>') +
      btn('messages:' + n, ic('mail') + '查看往来留言', 'control') +
      '</section>'
    );
  }
  function graph(a) {
    const chosen = $('#owner').value, search = $('input').value.trim().toLowerCase();
    const visible = (m) => !flag && !$('#category').value && (!chosen || chosen === m) && m.toLowerCase().includes(search);
    const members = people.map((_, n) => n).filter(n => n > 0 && (visible(people[n]) || member(a, n).length));
    if (!a.length && !members.length && !visible(lead)) return empty();
    const step = 100 / Math.max(1, members.length);
    let content =
      '<button class="center" data-act="team"><span class="orbit">' +
      bot(0) +
      '</span><span class="caption"><b>' + lead + '</b><small>主控 · 已完成 ' +
      count(member(a, 0), '已完成') +
      '</small>' +
      meter(0) +
      '</span></button>';
    members.forEach((n, i) => {
      const top = step * (i + 0.5),
        all = member(a, n),
        rows = [];
      for (const s of [
        '退回',
        '进行中',
        '等待中',
        '待审核',
        '待领取',
        '已领取',
        '待核对',
        '已暂停',
        '首轮完成',
        '常驻',
        '已完成',
        '已替代',
        '已取消',
      ]) {
        const r = all.filter((t) => t.state === s);
        if (r.length) rows.push(r);
      }
      const focus = rows[0]?.[0];
      const status = focus?.wait ? '等待跟进' : focus?.state || (!source.ref ? '待同步' : '暂无任务');
      content +=
        '<button class="member" data-n="' +
        n +
        '" data-paint="top:' +
        top +
        '%;--t:' +
        colorOf(n) +
        '" data-act="member:' +
        n +
        '"><span class="minibot">' +
        bot(n) +
        '</span><span><strong title="' + esc(people[n]) + '">' +
        esc(people[n]) +
        '</strong><small>' +
        status +
        '</small></span><span class="amount">已完成 <b>' +
        count(all, '已完成') +
        '</b></span><span class="amount">共 ' +
        all.length +
        ' 份</span>' +
        (people[n] === unassigned ? '' : meter(n)) +
        '</button>';
      rows.slice(0, 2).forEach((r, j) => {
        const t = r[0],
          group = r.length > 1;
        const name = group ? t.state + ' · ' + r.length + ' 份任务' : t.title;
        const label = group ? '查看任务明细' : (t.state === '已暂停' ? t.note : t.wait) || t.cat;
        const y = top + (rows.length > 1 ? (j ? 1 : -1) * Math.min(10, step * 0.235) : 0);
        content +=
          '<button class="tasknode" data-parent="' +
          n +
          '" data-paint="--t:' +
          colorOf(n) +
          ';top:' +
          y +
          '%" data-act="' +
          (group ? 'group:' + r.map((t) => t.id).join(',') : 'task:' + t.id) +
          '"><b>' +
          esc(name) +
          '</b>' +
          ic('right') +
          '<span class="flex">' +
          state(t.state) +
          '<em></em><span class="note">' +
          esc(label) +
          '</span></span></button>';
      });
    });
    if (!members.length)
      content +=
        '<button class="tasknode" data-act="view:2" data-paint="top:50%;--t:var(--accent)">查看筛选结果 · ' +
        a.length +
        ' 份</button>';
    return (
      '<div class="canvas"><div class="plane" data-paint="--rows:' + members.length + '"><svg class="graphLine" aria-hidden="true"></svg>' +
      content +
      '</div></div><div class="foot"><div class="seg">' +
      btn('minus', ic('minus')) +
      btn('fit', '100%', 'percent') +
      btn('zoom', ic('zoom')) +
      '<i></i>' +
      btn('fit', ic('fit')) +
      '</div><span class="muted">' + (members.length > 3 ? '上下滚动查看更多成员' : '点击成员查看任务与额度详情') + '</span>' +
      btn('view:2', '任务列表 · ' + a.length + ' 份' + ic('right')) +
      '</div>'
    );
  }
  function lines() {
    const plane = $('.plane');
    if (!plane) return;
    const canvas = $('.canvas'), center = $('.center');
    canvas.onscroll = null;
    if (innerWidth <= 790) {
      center.style.top = '';
      return transform();
    }
    // Keep the controller in the viewport as a large team scrolls. Only
    // move the controller and the start of its links, not the task rows.
    const branches = [];
    let out = '';
    function connect(a, b, c, k) {
      const x = a.offsetLeft + a.offsetWidth / 2,
        y = a.offsetTop,
        X = b.offsetLeft - b.offsetWidth / 2,
        Y = b.offsetTop,
        m = (x + X) * 0.5;
      const pathAt = (start) => 'M' + x + ' ' + start + ' C' + m + ' ' + start + ' ' + m + ' ' + Y + ' ' + X + ' ' + Y;
      const d = pathAt(y);
      if (k) branches.push({ pathAt, target: Y });
      out +=
        '<path d="' +
        d +
        '" stroke="' +
        c +
        '" class="link' + (k ? ' branch' : '') + '" opacity="' +
        (k ? 0.69 : 0.48) +
        '"/><path d="' +
        d +
        '" stroke="' +
        c +
        '" pathLength="100" class="link pulse' + (k ? ' branch' : '') + '" data-paint="animation-delay:-' +
        ((Y * 7) % 48) / 10 +
        's"/>';
    }
    $$('.member').forEach((e) => {
      const n = Number(e.dataset.n);
      connect(center, e, colorOf(n), true);
      $$('[data-parent="' + n + '"]').forEach((t) => connect(e, t, colorOf(n), false));
    });
    $('.graphLine').innerHTML = out;
    paint();
    const links = $$('.branch');
    canvas.onscroll = () => {
      const half = canvas.clientHeight / 2, y = Math.min(canvas.scrollTop + half, plane.offsetHeight - half);
      center.style.top = y + 'px';
      plane.style.transformOrigin = '50% ' + y + 'px';
      branches.forEach(({ pathAt, target }, i) => {
        // Avoid a bundle of lines leading to members outside the viewport.
        const visible = Math.abs((target - y) * zoom + pan[1]) <= half + 90 * zoom;
        const d = visible ? pathAt(y) : '';
        links[2 * i].setAttribute('d', d);
        links[2 * i + 1].setAttribute('d', d);
      });
    };
    transform();
  }
  function transform() {
    if (!$('.plane')) return;
    $('.plane').style.transform =
      innerWidth <= 790 ? 'none' : 'translate(' + pan[0] + 'px,' + pan[1] + 'px) scale(' + zoom + ')';
    $('.canvas').onscroll?.();
    $('.percent').textContent = Math.round(100 * zoom) + '%';
  }
  function rail(a) {
    const shown = a.filter((t) => ['进行中', '等待中', '待审核', '待领取', '已领取', '待核对', '退回'].includes(t.state));
    const recent = a
      .filter((t) => t.state === '已完成')
      .sort((a, b) => (b.stamp || b.date).localeCompare(a.stamp || a.date))
      .slice(0, 4);
    const top = shown
      .map((t) =>
        btn(
          'task:' + t.id,
          '<span class="flex">' +
            state(t.state) +
            '<span class="right">' +
            '<span class="role-name" title="' + esc(t.member) + '">' + esc(t.member) + '</span>' +
            ic('right') +
            '</span></span><strong>' +
            esc(t.title) +
            '</strong><p>' +
            (decisions(t) ? '<span class="decision-tag">等我确认 ' + decisions(t) + ' 件</span> ' : '') +
            esc(t.wait || t.note || t.cat) +
            '</p>',
          'todo',
        ),
      )
      .join('');
    return (
      '<aside class="rail"><section><h2>' +
      ic('flag') +
      '待跟进 <span class="total">' +
      shown.length +
      '</span></h2>' +
      (top || '<p class="blank">筛选范围内暂无待跟进事项。</p>') +
      '</section><section class="recent"><h2 class="sectionhead">近期已完成' +
      (recent.length ? btn('done', '查看全部' + ic('right'), 'plain') : '') +
      '</h2>' +
      (recent
        .map((t) =>
          btn(
            'task:' + t.id,
            ic('check') + '<span>' + esc(t.title) + '</span><small title="' + esc(t.member) + '">' + esc(t.member) + '</small>',
            'rec',
          ),
        )
        .join('') || '<p class="blank">暂无已完成任务</p>') +
      '</section></aside>'
    );
  }
  function deliverables(t) {
    const rows = t.delivery?.rows || [], files = t.delivery?.files || [];
    const fileButton = i => btn('preview:' + t.id + ':' + i, ic('list') +
      '<span>' + esc(files[i]) + '</span>' + ic('right'), 'delivery-file');
    const entries = rows.map((row, index) => {
      const i = files.indexOf(row.file);
      const repeated = row.evidence && rows[index + 1]?.evidence === row.evidence;
      return '<li><div><b>' + esc(row.name) + '</b><span class="' +
        (row.status === '等我确认' ? 'decision-tag' : 'muted') + '">' + esc(row.status) + '</span></div>' +
        (repeated ? '' : (row.evidence ? '<p>' + esc(row.evidence) + '</p>' : '') +
          (row.line ? '<small>原卡第 ' + esc(row.line) + ' 行</small>' : '<small>任务头</small>')) +
        (i < 0 ? '' : fileButton(i)) + '</li>';
    });
    const other = files.map((file, i) => rows.some(r => r.file === file) ? '' : fileButton(i)).join('');
    return (entries.length ? '<h3>' + (t.delivery.explicit ? '交付清单' : '记录中提到的待审事项') +
      '</h3><ul class="delivery-rows">' + entries.join('') + '</ul>' : '') +
      (other ? '<h3>记录提及的文稿</h3><small>按当前任务仓快照预览，具体送审版本请核对原卡。</small>' +
        '<div class="delivery-files">' + other + '</div>' : '');
  }
  function deliveryPage(a) {
    const all = a.filter(ongoing), pending = all.filter(decisions)
      .sort((x, y) => Number(y.state === '待审核') - Number(x.state === '待审核'));
    const jobs = mine ? pending : all, chosen = jobs.find(t => t.id === selectedTask) || jobs[0];
    const totals = pending.reduce((sum, t) => sum + decisions(t), 0);
    const filters = $('#owner').value || $('#category').value || $('input').value;
    const controls = '<div class="delivery-toolbar"><div role="group" aria-label="交付筛选">' +
      btn('mine', '等我确认 · ' + totals + ' 件', mine ? 'on' : '') +
      btn('progress', '全部进展 · ' + all.length + ' 卡', mine ? '' : 'on') +
      '</div>' + (filters ? btn('reset', '清除筛选', 'control') : '') +
      (window.museNetwork?.open ? btn('network', ic('graph') + '互联中心', 'control') : '') + '</div>';
    if (!chosen) return controls + '<div class="empty"><h2>' +
      (mine ? '暂无明确等你确认的事项' : '暂无进行中的交付') + '</h2>' +
      (mine ? '仅汇总任务卡上明确记录的待确认事项。' + btn('progress', '查看全部进展', 'control') :
        btn('view:2', '查看任务列表', 'control')) + '</div>';
    const projectName = t => {
      const name = t.file.match(/^\d{4}-\d\d-\d\d-([^-]+)-(.+)$/);
      return name && name[2].startsWith(t.member + '-') ? name[1] + ' · ' + t.title : t.title;
    };
    const list = jobs.map(t => btn('project:' + t.id, '<span><b>' + esc(projectName(t)) + '</b>' +
      '<small>' + esc(t.member) + ' · ' + (decisions(t) ? '<span class="decision-tag">等我确认 ' + decisions(t) + ' 件</span>' :
        esc(t.state)) + '</small></span>' + ic('right'), chosen === t ? 'on' : '')).join('');
    const info = deliverables(chosen);
    return controls + '<div class="delivery-grid"><section class="delivery-index">' +
      '<small>按任务卡归组 · ' + jobs.length + ' 组</small>' + list + '</section>' +
      '<section class="delivery-main" aria-live="polite"><div class="flex split">' +
      mini(chosen.member) + state(chosen.state) + '</div><h2>' + esc(projectName(chosen)) + '</h2>' +
      '<small>' + esc(chosen.cat) + ' · ' + esc(chosen.file) + '</small>' +
      (!chosen.delivery?.rows?.length && chosen.note ? '<p>' + esc(chosen.note) + '</p>' : '') +
      (info || '<p class="muted">未列出单件交付信息，请核对原卡。</p>') +
      '<div class="delivery-foot">' + btn('task:' + chosen.id, '任务详情与原卡' + ic('right'), 'control') +
      '<small>只读 · 不会批准、派单或发布</small></div></section></div>';
  }
  function card(t) {
    return btn(
      'task:' + t.id,
      '<div class="flex">' +
        state(t.state) +
        '<small>' +
        esc(t.cat) +
        '</small></div><b>' +
        esc(t.title) +
        '</b>' +
        (t.note ? '<p>' + esc(t.note) + '</p>' : '') +
        '<div class="flex">' +
        mini(t.member) +
        '<small>' +
        esc(t.date.slice(5)) +
        '</small></div>',
      'card',
    );
  }
  function board(a) {
    const lanes = [
      ['待处理', ['待核对', '待领取', '退回', '等待中'], 'red'],
      ['执行与常驻', ['进行中', '已领取', '常驻'], 'blue'],
      ['等审核', ['待审核'], 'amber'],
      ['已暂停', ['已暂停'], 'pause'],
      ['已结束', ['首轮完成', '已完成', '已取消', '已替代'], 'accent'],
    ];
    return (
      '<div class="lanes">' +
      lanes
        .filter(([, states]) => !flag || states.includes(flag))
        .map(([name, S, c]) => {
          const jobs = a.filter((t) => S.includes(t.state));
          return (
            '<section class="lane"><h2><i class="dot" data-paint="--c:var(--' +
            c +
            ')"></i>' +
            name +
            '<small>' +
            jobs.length +
            ' 份</small></h2>' +
            (jobs.map(card).join('') || '<div class="blank">没有符合条件的任务</div>') +
            '</section>'
          );
        })
        .join('') +
      '</div>'
    );
  }
  function list(a) {
    return (
      '<div class="table"><table><thead><tr><th>任务名称</th><th>业务线</th><th>负责人</th><th>任务状态</th><th>任务日期</th><th></th></tr></thead><tbody>' +
      a
        .map(
          (t) =>
            '<tr data-act="task:' +
            t.id +
            '"><td>' +
            btn('task:' + t.id, '<b>' + esc(t.title) + '</b>') +
            (t.note ? '<small>' + esc(t.note) + '</small>' : '') +
            '</td><td>' +
            esc(t.cat) +
            '</td><td>' +
            mini(t.member) +
            '</td><td>' +
            state(t.state) +
            '</td><td>' +
            esc(t.date) +
            '</td><td>' +
            ic('right') +
            '</td></tr>',
        )
        .join('') +
      '</tbody></table></div>'
    );
  }
  function analytics(a) {
    const track = (a, max = a.length, big = '') =>
      '<div class="track ' +
      big +
      '">' +
      statuses
        .map(
          (s) =>
            '<i data-paint="background:' +
            col(s) +
            ';width:' +
            (count(a, s) / max) * 100 +
            '%" title="' +
            s +
            ' ' +
            count(a, s) +
            '"></i>',
        )
        .join('') +
      '</div>';
    const groups = [...new Set(a.map((t) => t.cat))]
      .map((cat) => [cat, a.filter((t) => t.cat === cat)])
      .sort((a, b) => b[1].length - a[1].length);
    const members = people.map((_, i) => [i, member(a, i)]).filter((r) => r[1].length);
    return (
      '<div class="stats">' +
      quotaTable(a) +
      '<section class="block"><h2>任务状态 · ' +
      a.length +
      ' 份</h2>' +
      track(a, a.length, 'bigtrack') +
      '<div class="legend">' +
      statuses
        .filter((s) => count(a, s))
        .map((s) =>
          btn(
            'liststate:' + s,
            state(s) +
              '<b>' +
              count(a, s) +
              '</b><small>' +
              ((100 * count(a, s)) / a.length).toFixed(1) +
              '%</small>',
          ),
        )
        .join('') +
      '</div></section><section class="block"><h2>业务线分布</h2>' +
      groups
        .map(([cat, g]) =>
          btn(
            'cat:' + cat,
            '<span class="cat">' + esc(cat) + '</span>' + track(g, groups[0][1].length) + '<b>' + g.length + '</b>',
            'band',
          ),
        )
        .join('') +
      '</section><section class="block full"><h2>成员任务分布</h2>' +
      members
        .map(([i, g]) =>
          btn(
            'member:' + i,
            mini(people[i], false) +
              track(g, Math.max(...members.map((x) => x[1].length))) +
              '<b>' +
              g.length +
              ' 份</b>',
            'band',
          ),
        )
        .join('') +
      '<p class="desc">按任务卡计数，点击成员可查看明细。常驻任务、首轮完成和已取消分别统计。任务数量无法反映工作时长或成员是否在线。</p></section></div>'
    );
  }
  // Use CSSOM for diagram coordinates and meters under the shell's style-src 'self'.
  function paint() {
    for (const el of $$('[data-paint]')) {
      el.style.cssText = el.dataset.paint;
      el.removeAttribute('data-paint');
    }
  }
  function render() {
    if (!active) return;
    if ($('nav').dataset.view !== String(view)) {
      $('nav').dataset.view = view;
      $('nav').innerHTML = [0, DELIVERY, 1, 2, 3, MAIL]
        .map(i => btn('view:' + i, ic(['graph', 'board', 'list', 'chart', 'mail', 'review'][i]) + views[i] +
          (i === DELIVERY ? '<span class="decision-count"></span>' : ''), view === i ? 'on' : ''))
        .join('');
      $('nav .on').setAttribute('aria-current', 'page');
      for (const el of $$('.tools, .source, .error-note, .quota-summary, main')) el.hidden = view === MAIL;
      $('#mail-origin').hidden = view !== MAIL;
      $('#inbox').hidden = view !== MAIL;
    }
    if (view === MAIL) return;
    const y = host.scrollTop,
      side = $('.rail')?.scrollTop || 0,
      scroll = $('.canvas')?.scrollTop || 0;
    const a = filtered(view !== DELIVERY),
      full = filtered(false);
    const totalPending = full.filter(ongoing).reduce((sum, t) => sum + decisions(t), 0);
    $('.decision-count').textContent = totalPending || '';
    const last = source.checkedAt ? stamp(source.checkedAt) : '尚未同步';
    $('.source').innerHTML =
      gh +
      '<span>' +
      (syncing ? '正在同步…' : source.stale ? '<em>GitHub 缓存</em>' : 'GitHub 任务仓') +
      '<small>' +
      last +
      '</small></span>' +
      ic('down');
    $('.error-note').textContent =
      source.error ||
      (source.stale && source.ref
        ? '正在显示上次快照，请刷新核对当前状态。'
        : !source.ref && syncing
          ? '首次同步需要读取任务卡，完成后自动显示。'
          : '');
    $('[data-act="reload"]').disabled = syncing;
    $('[data-act="quota"]').disabled = quotaBusy;
    $('[data-act="quota"]').textContent = quotaBusy ? '额度读取中…' : '刷新额度';
    $('.quota-summary').textContent = quotaSummary;
    const total = people.length - Number(people.at(-1) === unassigned);
    $('.count').textContent = total + ' 人 · ' + (source.ref ? a.length + ' 份任务卡' : '任务待同步');
    $('.toggle').setAttribute('aria-pressed', String(tests));
    $('.toggle').hidden = view === DELIVERY;
    $$('.select select').forEach((e) => e.classList.toggle('active', !!e.value));
    $('main').innerHTML = !source.ref
      ? '<div class="page"><h2 class="snapshot">任务仓尚未同步，可先查看账号额度</h2>' + quotaTable([]) + '</div>'
      : view === 0
        ? '<div class="layout"><section class="stage">' + metrics(full) + graph(a) + '</section>' + rail(a) + '</div>'
        : view === DELIVERY ? '<div class="page">' + deliveryPage(full) + '</div>'
        : '<div class="page">' +
          metrics(full) +
          (!a.length ? (view === 3 ? quotaTable(a) : '') + empty() : [null, board, list, analytics][view](a)) +
          '</div>';
    paint();
    if ($('.canvas')) $('.canvas').scrollTop = scroll;
    lines();
    host.scrollTop = y;
    if ($('.rail')) $('.rail').scrollTop = side;
    $$('.seg button').forEach((e, i) => {
      e.title = ['缩小', '重置缩放', '放大', '居中显示'][i];
      e.setAttribute('aria-label', e.title);
    });
  }
  const dialog = $('#detail');
  function groupList(a) {
    return (
      a.map((t) => btn('task:' + t.id, '<b>' + esc(t.title) + '</b>' + state(t.state), 'all')).join('') ||
      '<p>暂无记录</p>'
    );
  }
  function dl(items) {
    return '<dl>' + items.map(([k, v]) => '<dt>' + k + '</dt><dd>' + v + '</dd>').join('') + '</dl>';
  }
  function drawer(action, back = false) {
    const [k, v] = action.split(':'),
      a = filtered();
    let title = '',
      body = '',
      label = '任务详情';
    dialog.classList.toggle('reading', k === 'preview');
    if (k === 'preview') {
      label = '交付原件 · 只读';
      if (!preview || preview.ref !== source.ref) {
        title = '任务仓已更新';
        body = '<p>请返回交付清单重新预览最新版本。</p>';
      } else {
        title = preview.artifact.split('/').at(-1);
        body = '<p>' + esc(preview.artifact) + '</p><p>当前快照 ' + esc(source.ref.slice(0, 8)) +
          (preview.sha ? ' · 文件 ' + esc(preview.sha.slice(0, 8)) : '') + '</p>' +
          (preview.error ? '<p role="alert">' + esc(preview.error) + '</p>' :
            '<pre class="delivery-body">' + esc(preview.content ?? '正在读取原件…') + '</pre>');
      }
    } else if (k === 'task') {
      const t = data.find((t) => t.id === +v);
      if (!t) {
        title = '原卡已变更';
        body = '<p>请关闭详情并重新选择任务。</p>';
      } else {
        title = t.title;
        body =
          state(t.state) +
          dl([
            ['负责人', mini(t.member)],
            ['业务线', esc(t.cat)],
            ['任务日期', esc(t.date || '未标注')],
            ['原始状态', esc(t.raw)],
            ['最近记录', esc(t.stamp || '未标注')],
          ]) +
          (t.note ? '<h3>' + (t.state === '已暂停' ? '暂停原因' : t.wait ? '等待原因' : '任务摘要') + '</h3><p>' + esc(t.note) + '</p>' : '') +
          (ongoing(t) ? deliverables(t) : '') +
          '<h3>原任务卡</h3><p>' +
          esc(t.file) +
          '</p>' +
          btn('github:' + t.id, gh + '在 GitHub 查看原卡' + ic('external'), 'cta');
      }
    } else if (k === 'member' || k === 'group') {
      const rows =
        k === 'member'
          ? member(a, +v)
          : v
              .split(',')
              .map((id) => data.find((t) => t.id === +id))
              .filter(Boolean);
      label = '任务清单';
      title = (k === 'member' ? people[v] : rows[0]?.state || '任务') + ' · ' + rows.length + ' 份';
      if (k === 'member') body = quotaDetail(+v, a);
      body += groupList(rows);
    } else if (k === 'team') {
      label = '团队主控';
      title = lead;
      body =
        quotaDetail(0, a) +
        '<h3>状态为待审核的任务</h3>' +
        groupList(a.filter((t) => t.state === '待审核')) +
        '<h3>主控名下任务</h3>' +
        groupList(member(a, 0)) +
        '<h3>团队成员</h3>' +
        people.map((_, i) => i).filter(i => i > 0 && people[i] !== unassigned)
          .map((i) => btn('member:' + i, mini(people[i]) + '<span>' + member(a, i).length + ' 份</span>', 'all'))
          .join('');
    } else {
      label = '数据来源';
      title = '团队任务与账号额度';
      body =
        '<p>打开看板后按分钟检查 GitHub 默认分支，文件有变化时增量同步。离线时保留上次成功读取的快照。</p>' +
        dl([
          ['任务仓', 'yanyilong/zhuge-team-tasks'],
          ['提交', esc(source.ref?.slice(0, 8) || '未读取')],
          ['最后同步', source.checkedAt ? stamp(source.checkedAt) : '尚未同步'],
          ['任务卡', data.length + ' 份，含 ' + data.filter((t) => t.test).length + ' 份联调'],
        ]) +
        '<h3>团队成员</h3><p>成员来自本机绑定的 GitHub 角色和任务卡负责人。新成员绑定后即使没有任务也会显示。解除绑定后，仓库中仍保留的任务继续按原负责人统计，额度显示未绑定。</p>' +
        '<h3>统计口径</h3><p>按任务文件计数，以任务头的负责人和状态为准。缺失负责人时参考文件名。常驻、首轮完成、取消均不计为整单完成。已暂停单独统计，不进入待跟进。被新卡替代的旧任务不计入已完成。重复但一致的状态按一份任务统计，缺失、冲突或不识别的状态标为待核对。节点图展示每人优先级靠前的两组任务，点击成员查看筛选范围内的全部任务。</p>' +
        '<h3>周额度和固定额度</h3><p>按本地 GitHub 角色绑定匹配账号。从 Muse 设置直接读取周限额和额外的使用额度（固定额度），两者分开显示。账号正忙或读取失败时保留上次记录，点成员可查看时间并单独刷新。</p>' +
        (source.ref ? btn('github', gh + '查看任务仓' + ic('external'), 'cta') : '');
    }
    if (!back) historyStack.push(action);
    dialog.innerHTML =
      '<div class="flex split">' +
      (historyStack.length > 1 ? btn('back', ic('back') + '返回') : '<span class="muted">' + label + '</span>') +
      btn('close', ic('close'), 'close') +
      '</div><h2 id="drawerTitle">' +
      esc(title) +
      '</h2>' +
      body +
      '<div role="status" class="detail-error"></div>';
    paint();
    $('.close').setAttribute('aria-label', '关闭');
    if (!dialog.open) dialog.showModal();
    if (!back) {
      dialog.scrollTop = 0;
      $('.close').focus();
    }
  }
  function reset() {
    flag = '';
    $('#category').value = '';
    $('#owner').value = '';
    $('input').value = '';
  }
  function home() {
    if ($('.canvas')) $('.canvas').scrollTop = 0;
    zoom = 1;
    pan = [0, 0];
  }
  root.addEventListener('click', (e) => {
    const hit = e.target.closest('[data-act]');
    if (!hit) return;
    const action = hit.dataset.act,
      [k, v] = action.split(':');
    if (k === 'exit') return close();
    if (k === 'network') return window.museNetwork?.open();
    if (k === 'mine' || k === 'progress') {
      mine = k === 'mine';
      return render();
    }
    if (k === 'project') {
      selectedTask = Number(v);
      return render();
    }
    if (k === 'preview') {
      const t = data.find(row => row.id === +v);
      const artifact = t?.delivery?.files?.[Number(action.split(':')[2])];
      if (!artifact) return;
      const request = {ref: source.ref, file: t.file, artifact, preview: true};
      preview = request;
      drawer(action);
      call('board-open-card', request)
        .then(result => Object.assign(request, result), e => { request.error = e.message; })
        .finally(() => {
          if (preview === request && dialog.open && historyStack.at(-1) === action) drawer(action, true);
        });
      return;
    }
    if (k === 'reload') return sync(true);
    if (k === 'quota') return refreshQuota(v === undefined ? null : +v, true);
    if (k === 'github') {
      const t = data.find((t) => t.id === +v);
      if (v && !t) return;
      call('board-open-card', { ref: source.ref, file: t?.file }).catch((e) => {
        $('.detail-error').textContent = e.message;
      });
      return;
    }
    if (['team', 'member', 'task', 'group', 'source'].includes(k)) return drawer(action);
    if (k === 'close') return dialog.close();
    if (k === 'back') {
      preview = null;
      historyStack.pop();
      return drawer(historyStack.at(-1), true);
    }
    if (['fit', 'minus', 'zoom'].includes(k)) {
      if (k === 'fit') home();
      else zoom = Math.min(1.7, Math.max(0.65, zoom + (k === 'zoom' ? 0.1 : -0.1)));
      return transform();
    }
    if (k === 'messages') {
      dialog.close();
      return selectView(MAIL, people[+v]);
    }
    if (k === 'view') return selectView(+v);
    if (k === 'state') flag = flag === v ? '' : v;
    if (k === 'liststate') {
      flag = v;
      view = 2;
    }
    if (k === 'cat') {
      if (v === '联调') $('input').value = '派单联调';
      else $('#category').value = v;
      view = 2;
    }
    if (k === 'tests') {
      tests = !tests;
      updateRoster();
      flag = '';
    }
    if (k === 'reset') reset();
    if (k === 'done') {
      flag = '已完成';
      view = 2;
    }
    home();
    render();
  });
  dialog.onclose = () => { historyStack = []; preview = null; dialog.innerHTML = ''; };
  dialog.onclick = (e) => {
    if (e.target === dialog && e.clientX < dialog.getBoundingClientRect().left) dialog.close();
  };
  $$('select,input').forEach(
    (e) =>
      (e.oninput = () => {
        home();
        flag = '';
        render();
      }),
  );
  root.addEventListener('pointerdown', (e) => {
    const c = e.target.closest('.canvas');
    if (!c || innerWidth <= 790 || e.target.closest('button') || e.clientX >= c.getBoundingClientRect().left + c.clientWidth) return;
    drag = [e.clientX - pan[0], e.clientY - pan[1]];
    c.setPointerCapture(e.pointerId);
    c.classList.add('grabbing');
  });
  root.addEventListener('pointermove', (e) => {
    if (drag) {
      pan = [e.clientX - drag[0], e.clientY - drag[1]];
      transform();
    }
  });
  for (const event of ['pointerup', 'pointercancel'])
    root.addEventListener(event, () => {
      drag = null;
      $('.canvas')?.classList.remove('grabbing');
    });
  function redraw() {
    if (!active) return;
    render();
    if (dialog.open && historyStack.length) {
      const y = dialog.scrollTop;
      drawer(historyStack.at(-1), true);
      dialog.scrollTop = y;
    }
  }
  function install(result) {
    source = result.snapshot;
    roles = result.roles || {};
    data = source.cards.filter(
      (t) => Number.isSafeInteger(t.id) && Object.hasOwn(sc, t.state) && typeof t.member === 'string' && !!t.member.trim(),
    );
    updateRoster();
    const cat = $('#category').value,
      cats = [...new Set(data.map((t) => t.cat))].filter((c) => c !== '联调');
    $('#category').innerHTML = opt(cats, '全部业务');
    if (cats.includes(cat)) $('#category').value = cat;
  }
  async function sync(force = false) {
    if (!active || view === MAIL || syncing) return;
    const token = epoch;
    syncing = true;
    render();
    try {
      const next = await call('team-board', { force });
      if (token === epoch) {
        const bindings = JSON.stringify(roles);
        install(next);
        if (bindings !== JSON.stringify(roles)) void refreshQuota();
      }
    } catch (e) {
      if (token === epoch) source = { ...source, error: e.message, stale: true };
    } finally {
      if (token === epoch) {
        syncing = false;
        redraw();
      }
    }
  }
  async function refreshQuota(index = null, force = false) {
    if (!active || view === MAIL || quotaBusy) return;
    const token = epoch;
    // A sync can insert a new member during the loop. Never transfer a
    // pending quota read to the account now occupying that row.
    const counts = { 已更新: 0, 使用缓存: 0, 账号正忙: 0, 读取失败: 0, 未确认登录: 0, 已停用: 0, 绑定变更: 0 };
    const targets = (index === null ? people : [people[index]]).flatMap(name => {
      const n = people.indexOf(name), a = account(n);
      if (a && !canReadQuota(a)) counts[a.confirmed ? '已停用' : '未确认登录']++;
      return canReadQuota(a) && (force || quota(n).old) ? [[name, a.id]] : [];
    });
    const summary = () => Object.entries(counts).filter(([,n]) => n).map(([label,n]) => label + ' ' + n).join(' · ');
    if (!targets.length) {
      if (force) {
        quotaSummary = summary() || '尚未绑定 Muse 账号，请返回主界面，打开「更多工具 → 绑定团队成员」。';
        redraw();
      }
      return;
    }
    quotaBusy = true;
    quotaSummary = '';
    let next = 0;
    async function worker() {
      while (active && view !== MAIL && epoch === token && next < targets.length) {
        const [name, id] = targets[next++];
        const bound = () => account(people.indexOf(name));
        const original = bound();
        if (original?.id !== id || !canReadQuota(original)) {
          counts[original?.id !== id ? '绑定变更' : original.confirmed ? '已停用' : '未确认登录']++;
          continue;
        }
        quotaStatus.set(id, { status: '读取中' });
        redraw();
        let status, reason;
        try {
          const result = await call('check-quota', { accountId: id, force, background: true });
          if (epoch !== token) return;
          applyQuota(id, result.state);
          status = result.quota.busy ? '账号正忙' : result.quota.cached ? '使用缓存' : '已更新';
          reason = result.quota.busyReason;
        } catch (e) {
          if (epoch !== token) return;
          reason = String(e.message || '请重试').slice(0, 100);
          status = /正忙|正在执行|窗口正在使用/.test(reason) ? '账号正忙' : '读取失败';
        }
        const current = bound();
        if (current?.id !== id) status = '绑定变更';
        counts[status]++;
        if (status === '绑定变更') quotaStatus.delete(id);
        else quotaStatus.set(id, { status, reason, checkedAt: current.quota?.checked_at });
        redraw();
      }
    }
    try {
      await Promise.all([worker(), worker()]);
    } finally {
      if (token === epoch) {
        quotaBusy = false;
        if (force && view !== MAIL) quotaSummary = '额度刷新 · ' + summary();
        redraw();
      }
    }
  }
  function accountsChanged() {
    if (!active) return;
    const key = JSON.stringify(
      people.map((_, i) => {
        const a = account(i);
        return [a?.id, a?.confirmed, a?.profile?.enabled, a?.quota?.weekly_used_pct, a?.quota?.extra_left, a?.quota?.extra_used_pct, a?.quota?.checked_at];
      }),
    );
    if (key !== signature) {
      signature = key;
      redraw();
      if (!quotaBusy) void refreshQuota();

    }
  }
  async function start(token) {
    try {
      const cached = await call('team-board', { cachedOnly: true });
      if (token !== epoch) return;
      install(cached);
    } catch (e) {
      if (token === epoch) source = { ...source, error: e.message, stale: true };
    }
    if (token !== epoch) return;
    void sync();
    void refreshQuota();
    timer = setInterval(() => {
      if (host.ownerDocument.hidden || !active || view === MAIL) return;
      void sync();
      void refreshQuota();
    }, 60000);
  }
  // Direct inbox entry should not initialize account browsers or query task cards.
  const inbox = createTeamInbox($('#inbox'), { call, esc, ic, stamp });
  let tasksStarted = false;
  function selectView(next, memberName = '') {
    const returning = view === MAIL;
    if (returning) inbox.close();
    home();
    view = next;
    host.scrollTop = 0;
    render();
    if (view === MAIL) inbox.open(memberName);
    else if (!tasksStarted) {
      tasksStarted = true;
      void start(epoch);
    } else if (returning) {
      void sync();
      void refreshQuota();
    }
  }
  function open(messages = false) {
    if (active) return;
    active = true;
    epoch++;
    host.hidden = false;
    $('.exit').focus();
    selectView(messages ? MAIL : view === MAIL ? 0 : view);
  }
  function close() {
    inbox.close();
    tasksStarted = false;
    clearInterval(timer);
    epoch++;
    active = false;
    syncing = false;
    quotaBusy = false;
    quotaSummary = '';
    quotaStatus.clear();
    if (dialog.open) dialog.close();
    host.hidden = true;
    exit();
  }
  root.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !dialog.open) {
      e.preventDefault();
      close();
    }
  });
  window.addEventListener('resize', () => {
    if (active) lines();
  });
  root.querySelector('link').addEventListener('load', () => {
    if (active) lines();
  });
  return { open, close, accountsChanged };
}
