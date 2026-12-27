'use strict';
// Uses the same account snapshots, protected dialog and quota reader as the
// other Manager views. No credentials or session contents enter this panel.
window.museHealth = (() => {
  const panel = document.createElement('section');
  panel.id = 'account-health';
  panel.innerHTML = `
    <div class="ah-tools">
      <div class="ah-filters" role="group" aria-label="账号筛选">
        <button type="button" aria-pressed="true" data-all>全部账号</button>
        <button type="button" aria-pressed="false" data-login>登录待核对</button>
        <button type="button" aria-pressed="false" data-alert>仅异常</button>
      </div>
      <div class="ah-operations">
        <button type="button" class="secondary" id="sync-sessions" title="按本机保存的会话更新登录标记">校准本机登录状态</button>
        <button type="button" class="primary" data-batch>刷新全部额度</button>
      </div>
    </div>
    <p class="ah-summary" role="status"></p>
    <div class="ah-list">
      <div class="ah-grid ah-head" aria-hidden="true">
        <span>账号 / 待办</span><span>登录与状态</span><span>周额度剩余</span>
        <span>固定额度</span><span>上次读取</span><span>操作</span>
      </div>
      <div class="ah-rows"></div>
    </div>
    <p class="ah-help">每 2 分钟检查本机登录记录。近期已验证表示 10 分钟内有登录成功的访问记录，待核验可能是网络或读取异常。批量刷新仅检查已标记登录且启用的 Muse 账号，超过 10 分钟的额度显示为上次记录。</p>`;
  const find = selector => panel.querySelector(selector);
  const rows = find('.ah-rows'), all = find('[data-all]'), alerts = find('[data-alert]'), batch = find('[data-batch]');
  const feedback = new Map(), pending = new Set(), sync = find('#sync-sessions');
  let checking = false;
  const sources = { subscription: '页面订阅', settings: '设置页', combined: '两者互补' };
  const readable = a => a.platformId === 'muse' && a.confirmed && a.profile?.enabled !== false;
  const validDate = iso => Number.isFinite(Date.parse(iso));
  const loginFilter = find('[data-login]');
  let accounts = [], filter = 'all', summary = '', timer;

  function inspect(a, now) {
    const q = a.quota, muse = a.platformId === 'muse';
    const left = Number.isFinite(q?.weekly_used_pct) ? Math.max(0, Math.min(100, Math.round((100 - q.weekly_used_pct) * 10) / 10)) : null;
    const age = now - Date.parse(q?.checked_at);
    const stale = muse && left !== null && !(age >= 0 && age < 600000);
    const monitor = muse && a.loginMonitor;
    const expiry = Date.parse(monitor?.expiresAt ?? a.sessionExpiresAt);
    const minutes = Math.ceil((Date.parse(a.cooldownUntil) - now) / 60000);
    const problems = [];
    if (a.healthStatus === 'restricted') problems.push('页面受限');
    const state = monitor?.state || (a.healthStatus === 'auth_expired' || expiry <= now ? 'expired'
      : !a.confirmed ? 'unmarked' : expiry - now < 24 * 3600000 ? 'expiring' : 'marked');
    const login = monitor?.label || ({ expired: '会话记录已过期', expiring: '会话即将到期',
      unmarked: '未标记登录', marked: '已标记登录' })[state];
    const checkLogin = !a.confirmed || ['unmarked', 'unknown', 'expiring', 'expired'].includes(state);
    if (a.website?.error) problems.push('页面加载出错');
    if (minutes > 0) problems.push('冷却 ' + minutes + ' 分钟');
    if (muse && left === null) problems.push('未读取周额度');
    else if (stale) problems.push('额度待刷新');
    else if (muse && left <= 20) problems.push(left === 0 ? '周额度用尽' : '周额度偏低');
    if (muse && q?.extra_expires === 'expired') problems.push('固定额度过期');
    const last = feedback.get(a.id);
    const result = last?.at === q?.checked_at && (!stale || last?.warning) ? last : null;
    const alert = problems.length > 0 || Boolean(result?.warning) || !a.confirmed || (checkLogin && state !== 'unknown');
    return { a, muse, left, stale, problems, result, alert, monitor, state, login, checkLogin };
  }

  function cell(label, value, hint, tone = '') {
    const box = el('div', 'ah-cell');
    box.append(el('span', 'ah-caption', label), el('strong', tone, value));
    if (hint) box.append(el('small', '', hint));
    return box;
  }

  function row({ a, muse, left, stale, problems, result, monitor, state, login, checkLogin }) {
    const q = a.quota, reading = pending.has(a.id);
    const item = el('article', 'ah-grid ah-row');
    item.dataset.id = a.id;
    const workload = (a.workload?.open || 0) + ' / ' + (a.profile?.maxOpenTasks || 3) + ' 待办';
    item.append(cell('账号', a.name, workload + (a.profile?.enabled === false ? ' · 暂停接单' : '')));
    const status = cell('状态', login, '', checkLogin ? 'ah-warn' : state === 'verified' ? 'ah-accent' : 'ah-blue');
    status.dataset.loginState = state;
    if (!a.confirmed && !['unmarked', 'expired'].includes(state)) problems.unshift('未标记登录');
    if (problems.length) status.append(el('small', 'ah-warn', problems.join(' · ')));
    const expires = monitor ? monitor.expiresAt : a.sessionExpiresAt;
    if (validDate(expires)) status.append(el('small', '', '会话到期 ' + date(expires)));
    if (validDate(monitor?.checkedAt)) status.append(el('small', '', '检查 ' + date(monitor.checkedAt)));
    if (validDate(monitor?.verifiedAt)) status.append(el('small', '', '上次验证 ' + date(monitor.verifiedAt)));
    if (a.cooldownReason && (a.healthStatus === 'restricted' || Date.parse(a.cooldownUntil) > Date.now())) status.title = a.cooldownReason;
    item.append(status);
    const week = cell('周额度', muse ? (left === null ? '未获取' : left + '%') : '不适用',
      muse && q?.weekly_reset ? '重置 ' + q.weekly_reset : '', stale ? 'ah-muted' : left === null || left <= 20 ? 'ah-warn' : 'ah-accent');
    if (muse && left !== null) {
      const bar = el('progress', stale ? 'ah-old' : left <= 20 ? 'ah-low' : '');
      bar.setAttribute('aria-label', '周额度剩余');
      bar.max = 100;
      bar.value = left;
      week.querySelector('strong').after(bar);
    }
    item.append(week, cell('固定额度', muse ? fixedBalance(q) || '未获取' : '—', muse ? fixedExpiry(q) : '',
      !muse || stale || !fixedBalance(q) ? 'ah-muted' : 'ah-blue'));
    const time = muse && validDate(q?.checked_at) ? date(q.checked_at) : '—';
    const source = muse ? sources[q?.source] || '' : '';
    const stamp = cell('上次读取', time, [stale && '上次记录', source].filter(Boolean).join(' · '));
    if (reading || result) stamp.append(el('small', reading || !result.warning ? 'ah-accent' : 'ah-warn', reading ? '正在读取…' : result.text));
    item.append(stamp);
    const actions = el('div', 'ah-actions');
    const openAccount = el('button', 'secondary', '打开账号');
    openAccount.type = 'button';
    openAccount.dataset.act = 'open';
    openAccount.setAttribute('aria-label', '打开账号 ' + a.name);
    if (muse) {
      const refresh = el('button', 'text-button', reading ? '刷新中' : state==='expired' ? '重新验证' : '刷新额度');
      refresh.type = 'button';
      refresh.dataset.act = 'refresh';
      refresh.disabled = checking || reading;
      refresh.setAttribute('aria-label', '刷新额度 ' + a.name);
      actions.append(refresh);
    }
    actions.append(openAccount);
    item.append(actions);
    return item;
  }

  function draw() {
    const now = Date.now(), items = accounts.map(a => inspect(a, now));
    all.textContent = '全部账号 ' + items.length;
    alerts.textContent = '仅异常 ' + items.filter(i => i.alert).length;
    loginFilter.textContent = '登录待核对 ' + items.filter(i => i.checkLogin).length;
    loginFilter.setAttribute('aria-pressed', String(filter === 'login'));
    alerts.setAttribute('aria-pressed', String(filter === 'alert'));
    all.setAttribute('aria-pressed', String(filter === 'all'));
    sync.disabled = checking || pending.size > 0 || !accounts.some(a => a.platformId === 'muse');
    batch.disabled = checking || pending.size > 0 || !accounts.some(readable);
    find('.ah-summary').textContent = summary || '本机标记登录 ' + accounts.filter(a => a.confirmed).length + ' / ' + accounts.length;
    const visible = filter === 'alert' ? items.filter(i => i.alert)
      : filter === 'login' ? items.filter(i => i.checkLogin) : items;
    const focused = rows.contains(document.activeElement) ? document.activeElement : null;
    const focusId = focused?.closest('article')?.dataset.id;
    const list = find('.ah-list'), y = list.scrollTop;
    rows.replaceChildren(...visible.map(row));
    if (!visible.length) rows.append(el('p', 'ah-empty', items.length
      ? filter === 'login' ? '没有待核对登录的账号' : '没有需要核对的异常账号' : '还没有账号，请先添加 Muse 账号'));
    if (focused) {
      const target = Array.from(rows.children).find(r => r.dataset.id === focusId);
      const next = target?.querySelector('[data-act="' + focused.dataset.act + '"]:enabled');
      (next || target?.querySelector('[data-act="open"]') || alerts).focus({ preventScroll: true });
    }
    list.scrollTop = y;
  }

  const visible = () => panel.isConnected && panel.closest('dialog')?.open;
  function update(state) {
    accounts = visible() ? displayAccounts() : state.accounts;
    if (visible()) draw();
  }
  async function refresh(ids) {
    const queued = ids.filter(id => !pending.has(id));
    if (!queued.length) return;
    for (const id of queued) pending.add(id);
    let done = 0, failed = 0;
    const total = queued.length;
    function progress() {
      summary = pending.size ? '正在刷新额度 · 剩余 ' + pending.size + ' 个账号'
        : '已刷新 ' + (done - failed) + ' 个账号' + (failed ? ' · ' + failed + ' 个未更新，详见对应行' : '');
      if (visible()) draw();
    }
    progress();
    async function worker() {
      while (queued.length) {
        const id = queued.shift();
        let text = '已更新', warning = false;
        try {
          // A reply containing another account's snapshot must not overwrite
          // newer onState broadcasts. The main process broadcasts saved reads.
          const { quota } = await call('check-quota', { accountId: id, force: true });
          if (quota.busy || quota.cached || !Number.isFinite(quota.weekly_used_pct)) {
            warning = true;
            text = quota.busy ? '任务执行中，稍后重试' : '未取得新读数';
          }
        } catch (error) {
          warning = true;
          text = error.message || '未能刷新，请重试';
        } finally {
          pending.delete(id);
          const account = accounts.find(a => a.id === id);
          if (account) feedback.set(id, { at: account.quota?.checked_at, text, warning });
          if (warning) failed++;
          done++;
          progress();
        }
      }
    }
    await Promise.all([worker(), worker()]);
  }
  alerts.onclick = () => { filter = 'alert'; draw(); };
  loginFilter.onclick = () => { filter = 'login'; draw(); };
  all.onclick = () => { filter = 'all'; draw(); };
  sync.onclick = async () => {
    if (checking || pending.size) return;
    checking = true;
    summary = '正在核对本机会话…';
    draw();
    try {
      const result = await call('sync-sessions');
      const details = result.summary.details;
      const failed = details.filter(row => row.error).length;
      const logged = details.filter(row => !row.error && row.loggedIn).length;
      summary = '本机检测到登录记录 ' + logged + ' · 未登录或已过期 ' + (details.length - failed - logged)
        + (failed ? ' · 读取失败 ' + failed : '') + ' · 更新标记 ' + result.summary.changed;
      // Changes are broadcast by the main process. Keep newer account snapshots.
    } catch (error) {
      summary = error.message || '未能核对本机会话';
    } finally {
      checking = false;
      if (visible()) draw();
    }
  };
  batch.onclick = () => refresh(accounts.filter(readable).map(a => a.id));
  rows.onclick = event => {
    const button = event.target.closest('[data-act]');
    if (!button) return;
    const id = button.closest('article').dataset.id;
    if (button.dataset.act === 'refresh') return refresh([id]);
    perform(async () => {
      taskPanel = false;
      if (!$('#team-board').hidden) teamBoardUI.close();
      closeDialog();
      await syncOverlay();
      model = await call('select', id);
    });
  };
  async function open() {
    filter = 'all';
    if (!pending.size && !checking) summary = '';
    accounts = displayAccounts();
    draw();
    await showDialog('登录状态与额度', [panel], () => {}, '关闭');
    const dialog = $('#dialog');
    if (!visible()) return;
    all.focus();
    clearInterval(timer);
    timer = setInterval(draw, 30000);
    dialog.addEventListener('close', () => clearInterval(timer), { once: true });
  }
  return { open, update };
})();
