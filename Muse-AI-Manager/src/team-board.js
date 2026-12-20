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
  root.innerHTML = `<link rel="stylesheet" href="team-board.css"><header><button class="exit" data-act="exit" title="返回账号管理器" aria-label="返回账号管理器"></button><div class="brand"><svg viewBox="0 0 39 36" fill="none"><path d="M3 27 10 8q1-3 3 0l7 20 7-20q1-3 3 0l6 19" stroke="#79e3bf" stroke-linejoin="round" stroke-linecap="round" stroke-width="5"/><path d="m9 29 4-11 4 11Z" fill="#478c79"/></svg><b>Muse</b><i></i><h1>任务看板</h1></div><nav aria-label="视图"></nav><button class="source" data-act="source"></button></header>
<div class="tools"><div class="left"><b>诸葛团队</b><span class="count"></span></div><div class="right"><label class="filter" id="find"><input type="search" placeholder="搜索任务或成员" aria-label="搜索任务或成员"></label><label class="select"><select class="control" id="category" aria-label="业务线"></select></label><label class="select"><select class="control" id="owner" aria-label="成员"></select></label><button class="tool" data-act="reload">刷新任务</button><button class="tool" data-act="quota">刷新额度</button><button class="toggle" data-act="tests" aria-pressed="false"><i class="switch"></i>显示联调</button></div></div>
<div class="error-note" role="status"></div><main></main><dialog id="detail" aria-labelledby="drawerTitle"></dialog>
`;
  const $ = (s) => root.querySelector(s),
    $$ = (s) => [...root.querySelectorAll(s)];
  let data = [],
    source = {},
    roles = {},
    syncing = false,
    quotaBusy = false,
    active = false,
    timer,
    epoch = 0,
    signature = '';
  const quotaStatus = new Map();
  const paths = {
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
  const people = ['诸葛', '皮匠1', '皮匠2', '皮匠3', '未分配'],
    colors = ['#7ce2bf', '#73c6ff', '#b7a0ff', '#ffbf74', '#a7b3c0'];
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
    views = ['节点图', '分栏看板', '任务列表', '统计分析'];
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
    if (n === 4 || n < 0) return ic('info');
    const c = colors[n],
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
      ][n];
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
      (n === 3 ? '<rect x="6" y="20" width="52" height="5" rx="2" fill="#ffe1a5"/>' : '') +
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
          [t.title, t.member, t.file, t.note, t.state, t.cat].join(' ').toLowerCase().includes(key),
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
    const id = roles[people[n]];
    return id && getAccounts().find((a) => a.id === id && a.platformId === 'muse');
  }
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
    const tag = quotaStatus.get(a?.id);
    const info = !a
      ? '未绑定账号'
      : tag || (!a.confirmed ? '请确认登录' : left === null ? '未获取' : old ? '上次记录' : '');
    const label = left === null ? (a ? '未获取' : '未绑定') : left + '%';
    const color = left === null ? '#adbac5' : left <= 10 ? '#ff9589' : left <= 25 ? '#ffc477' : '#7ce2bf';
    const fixed = fixedBalance(q) || (a ? '未获取' : '未绑定');
    const expires = fixedExpiry(q);
    const hint =
      info +
      (q?.checked_at ? ' 读取于 ' + stamp(q.checked_at) : '') +
      (q?.weekly_reset ? ' · 重置 ' + q.weekly_reset : '') +
      (fixedBalance(q) ? ' · 固定额度 ' + fixed + (expires ? ' · ' + expires : '') : '');
    return { left, color, info, label, hint, old, fixed, expires };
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
      (q.left !== null && (q.old || q.info) ? '上次周余' : '周额度剩余') +
      '</span><b>' +
      q.label +
      '</b></span><i></i>' +
      (showFixed ? '<span class="fixed"><span>固定额度</span><b>' + esc(q.fixed) + '</b></span>' : '') +
      '</span>'
    );
  }
  function mini(m, withQuota = true) {
    const n = people.indexOf(m),
      q = quota(n);
    return (
      '<span class="mini">' +
      bot(n) +
      esc(m) +
      (withQuota && n >= 0 && n < 4
        ? '<span class="inline-quota" data-paint="--meter:' +
          q.color +
          '" title="' +
          esc(q.hint) +
          '">周余 ' +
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
      (!account(n) || quotaBusy ? 'disabled' : '') +
      '>刷新额度</button>'
    );
  }
  function quotaTable(a) {
    return (
      '<section class="block full quota-table"><div class="flex split"><h2>工作量与额度</h2><small>工作量按筛选范围统计，额度取账号最近一次读数</small></div><div class="table"><table><thead><tr><th>成员</th><th>已完成</th><th>进行中</th><th>待审核</th><th>任务总数</th><th>周额度</th><th>固定额度剩余</th><th>读取时间</th><th></th></tr></thead><tbody>' +
      people
        .slice(0, 4)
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
    if (n > 3 || n < 0) return '';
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
      (acct ? quotaButton(n) : '<p>请在「任务与分工 → GitHub 派单」中绑定角色与账号。</p>') +
      '</section>'
    );
  }
  function graph(a) {
    if (!a.length && data.length) return empty();
    const members = [1, 2, 3].filter(
      (n) => member(a, n).length || (!flag && !$('#owner').value && !$('#category').value && !$('input').value),
    );
    const step = 100 / Math.max(1, members.length);
    let content =
      '<button class="center" data-act="team"><span class="orbit">' +
      bot(0) +
      '</span><span class="caption"><b>诸葛</b><small>主控 · 已完成 ' +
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
        colors[n] +
        '" data-act="member:' +
        n +
        '"><span class="minibot">' +
        bot(n) +
        '</span><span><strong>' +
        people[n] +
        '</strong><small>' +
        status +
        '</small></span><span class="amount">已完成 <b>' +
        count(all, '已完成') +
        '</b></span><span class="amount">共 ' +
        all.length +
        ' 份</span>' +
        meter(n) +
        '</button>';
      rows.slice(0, 2).forEach((r, j) => {
        const t = r[0],
          group = r.length > 1;
        const name = group ? t.state + ' · ' + r.length + ' 份任务' : t.title;
        const label = group ? '查看任务明细' : (t.state === '已暂停' ? t.note : t.wait) || t.cat;
        const y = top + (rows.length > 1 ? (j ? 1 : -1) * (members.length === 3 ? 7.55 : 10) : 0);
        content +=
          '<button class="tasknode" data-parent="' +
          n +
          '" data-paint="--t:' +
          colors[n] +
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
      '<div class="canvas"><div class="plane"><svg class="graphLine" aria-hidden="true"></svg>' +
      content +
      '</div></div><div class="foot"><div class="seg">' +
      btn('minus', ic('minus')) +
      btn('fit', '100%', 'percent') +
      btn('zoom', ic('zoom')) +
      '<i></i>' +
      btn('fit', ic('fit')) +
      '</div><span class="muted">点击成员查看任务与额度详情</span>' +
      btn('view:2', '任务列表 · ' + a.length + ' 份' + ic('right')) +
      '</div>'
    );
  }
  function lines() {
    const plane = $('.plane');
    if (!plane || innerWidth <= 790) return;
    let out = '';
    function connect(a, b, c, k) {
      const x = a.offsetLeft + a.offsetWidth / 2,
        y = a.offsetTop,
        X = b.offsetLeft - b.offsetWidth / 2,
        Y = b.offsetTop,
        m = (x + X) * 0.5;
      const d = 'M' + x + ' ' + y + ' C' + m + ' ' + y + ' ' + m + ' ' + Y + ' ' + X + ' ' + Y;
      out +=
        '<path d="' +
        d +
        '" stroke="' +
        c +
        '" class="link" opacity="' +
        (k ? 0.69 : 0.48) +
        '"/><path d="' +
        d +
        '" stroke="' +
        c +
        '" class="link pulse" data-paint="animation-delay:-' +
        (Y % 6) +
        's"/>';
    }
    $$('.member').forEach((e) => {
      const n = e.dataset.n;
      connect($('.center'), e, colors[n], true);
      $$('[data-parent="' + n + '"]').forEach((t) => connect(e, t, colors[n], false));
    });
    $('.graphLine').innerHTML = out;
    paint();
    transform();
  }
  function transform() {
    if (!$('.plane')) return;
    $('.plane').style.transform =
      innerWidth <= 790 ? 'none' : 'translate(' + pan[0] + 'px,' + pan[1] + 'px) scale(' + zoom + ')';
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
            esc(t.member) +
            ic('right') +
            '</span></span><strong>' +
            esc(t.title) +
            '</strong><p>' +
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
            ic('check') + '<span>' + esc(t.title) + '</span><small>' + t.member + '</small>',
            'rec',
          ),
        )
        .join('') || '<p class="blank">暂无已完成任务</p>') +
      '</section></aside>'
    );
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
    const members = [0, 1, 2, 3, 4].map((i) => [i, member(a, i)]).filter((r) => r[1].length);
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
    const y = host.scrollTop,
      side = $('.rail')?.scrollTop || 0;
    const a = filtered(),
      full = filtered(false);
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
    $('nav').innerHTML = views
      .map((t, i) => btn('view:' + i, ic(['graph', 'board', 'list', 'chart'][i]) + t, view === i ? 'on' : ''))
      .join('');
    $('nav .on').setAttribute('aria-current', 'page');
    $('.count').textContent = source.ref ? a.length + ' 份任务卡' : '任务待同步';
    $('.toggle').setAttribute('aria-pressed', String(tests));
    $$('.select select').forEach((e) => e.classList.toggle('active', !!e.value));
    $('main').innerHTML = !source.ref
      ? '<div class="page"><h2 class="snapshot">任务仓尚未同步，可先查看账号额度</h2>' + quotaTable([]) + '</div>'
      : view === 0
        ? '<div class="layout"><section class="stage">' + metrics(full) + graph(a) + '</section>' + rail(a) + '</div>'
        : '<div class="page">' +
          metrics(full) +
          (!a.length ? (view === 3 ? quotaTable(a) : '') + empty() : [null, board, list, analytics][view](a)) +
          '</div>';
    paint();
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
    if (k === 'task') {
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
      title = '诸葛';
      body =
        quotaDetail(0, a) +
        '<h3>等主控验收</h3>' +
        groupList(a.filter((t) => t.state === '待审核')) +
        '<h3>主控名下任务</h3>' +
        groupList(member(a, 0)) +
        '<h3>团队成员</h3>' +
        [1, 2, 3]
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
    zoom = 1;
    pan = [0, 0];
  }
  root.addEventListener('click', (e) => {
    const hit = e.target.closest('[data-act]');
    if (!hit) return;
    const action = hit.dataset.act,
      [k, v] = action.split(':');
    if (k === 'exit') return close();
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
      historyStack.pop();
      return drawer(historyStack.at(-1), true);
    }
    if (['fit', 'minus', 'zoom'].includes(k)) {
      if (k === 'fit') home();
      else zoom = Math.min(1.7, Math.max(0.65, zoom + (k === 'zoom' ? 0.1 : -0.1)));
      return transform();
    }
    if (k === 'view') view = +v;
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
  dialog.onclose = () => (historyStack = []);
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
    if (!c || innerWidth <= 790 || e.target.closest('button')) return;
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
      (t) => Number.isSafeInteger(t.id) && Object.hasOwn(sc, t.state) && people.includes(t.member),
    );
    const cat = $('#category').value,
      cats = [...new Set(data.map((t) => t.cat))].filter((c) => c !== '联调');
    $('#category').innerHTML = opt(cats, '全部业务');
    if (cats.includes(cat)) $('#category').value = cat;
  }
  async function sync(force = false) {
    if (!active || syncing) return;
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
    if (!active || quotaBusy) return;
    const token = epoch;
    const ids = (index === null ? [0, 1, 2, 3] : [index]).filter(
      (n) => account(n) && (force || (account(n).confirmed && account(n).profile?.enabled !== false && quota(n).old)),
    );
    if (!ids.length) {
      if (force)
        $('.error-note').textContent = '尚未绑定 Muse 账号，请在「任务与分工 → GitHub 派单」设置角色与账号。';
      return;
    }
    quotaBusy = true;
    redraw();
    try {
      for (const n of ids) {
        if (!active || epoch !== token) break;
        const a = account(n);
        if (!a) continue;
        quotaStatus.set(a.id, '读取中');
        redraw();
        try {
          const result = await call('check-quota', { accountId: a.id, force, background: true });
          if (epoch !== token) break;
          applyQuota(a.id, result.state);
          if (result.quota.busy) quotaStatus.set(a.id, '执行窗口正忙');
          else quotaStatus.delete(a.id);
        } catch (e) {
          if (epoch !== token) break;
          quotaStatus.set(a.id, /忙|正在|等待/.test(e.message) ? '账号正忙' : '读取失败 · ' + String(e.message || '请重试').slice(0, 60));
        }
      }
    } finally {
      if (token === epoch) {
        quotaBusy = false;
        redraw();
      }
    }
  }
  function accountsChanged() {
    if (!active) return;
    const key = JSON.stringify(
      people.map((_, i) => {
        const a = account(i);
        return [a?.id, a?.confirmed, a?.quota?.weekly_used_pct, a?.quota?.extra_left, a?.quota?.extra_used_pct, a?.quota?.checked_at];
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
      if (host.ownerDocument.hidden || !active) return;
      void sync();
      void refreshQuota();
    }, 60000);
  }
  function open() {
    if (active) return;
    active = true;
    host.hidden = false;
    host.scrollTop = 0;
    $('.exit').focus();
    render();
    void start(++epoch);
  }
  function close() {
    clearInterval(timer);
    epoch++;
    active = false;
    syncing = false;
    quotaBusy = false;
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
