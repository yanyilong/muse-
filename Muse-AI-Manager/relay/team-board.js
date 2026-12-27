'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { atomicWrite } = require('../src/store');
const { createTeamGithub } = require('./team-github');
const { NAME } = require('./claim-notice');
const { eligible, readDeliveries, validPath } = require('./board-deliveries');

const SHA = /^[0-9a-f]{40}$/;
const FILE = /^[^/\\\u0000-\u001f]{1,240}\.md$/i;
const MAX_BYTES = 512 * 1024;
const STATUS_VERSION = 3;
const MEMBER_VERSION = 1;
const RESTRICTED_FILE = /(?:github_pat_|gh[pousr]_|sk-[a-z0-9_-]{16,}|[a-z0-9]{40,})/i;
const STATES = new Map(
  Object.entries({
    未领: '待领取',
    待领取: '待领取',
    待领单: '待领取',
    未接单: '待领取',
    退回待重领: '待领取',
    已领: '已领取',
    已领取: '已领取',
    已接单: '已领取',
    已接单未开始: '已领取',
    进行中: '进行中',
    正在干: '进行中',
    返修中: '进行中',
    执行中: '进行中',
    排队: '等待中',
    阻塞: '等待中',
    等待: '等待中',
    等待中: '等待中',
    已暂停: '已暂停',
    已替代: '已替代',
    待审核: '待审核',
    待验收: '待审核',
    退回: '退回',
    已退回: '退回',
    打回: '退回',
    已完成: '已完成',
    已撤销: '已取消',
    已取消: '已取消',
    常驻: '常驻',
  }),
);
const CATEGORIES = ['公众号', '漫剧', '小游戏', '团队', '副业', '共享支援'];
const SENSITIVE =
  /(?:token|authorization|bearer|password|secret|api[_ -]?key|cookie|账号密码|验证码|口令|令牌|密钥|密码|gh[pousr]_|[a-z0-9_-]{32,}|https?:\/\/|@[\w.-]+\.)/i;
function excerpt(value, limit) {
  const text = value
    .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (SENSITIVE.test(text)) return '';
  return text.length > limit ? text.slice(0, limit - 1) + '…' : text;
}
function category(file, field, mergedInto) {
  if (CATEGORIES.includes(field)) return field;
  const segment = file.slice(11).split('-')[0];
  if (CATEGORIES.includes(segment)) return segment;
  if (/来时帝路|剧本|H3|交叉审稿|节气|漫剧|帝舜|颛顼|帝喾|生视频/.test(file + ' ' + mergedInto)) return '漫剧';
  if (/公众号|[AB]号|重置|话题标签|只读|个人号/.test(file)) return '公众号';
  if (/调研|服务器/.test(file)) return '共享支援';
  return '其他';
}
// Historical inspections appended an acceptance annotation alongside the
// original list item. Other qualifiers (e.g. first round) remain significant.
function statusKey(value) {
  const key = value.replace(/[。。，,]$/, '').trim();
  const done = key.match(/^已完成\s*[（(]([^()（）]+)[）)]$/);
  if (done) {
    // An explicitly superseded card was closed without a separate delivery.
    if (/(?:^|[，,；;])\s*本卡被新卡替代[：:]\s*tasks\/[^/\\]+\.md$/.test(done[1])) return '已替代';
    const note = done[1].trim()
      .replace(/^\d{4}-\d\d-\d\d(?:\s+\d\d:\d\d)?\s*/, '')
      .replace(/^(?:诸葛)?巡检补状态行[：:]\s*/, '')
      .replace(/[，,]\s*原缺状态行$/, '');
    if (/^(?:记录区|诸葛)?(?:已验收(?:通过)?|验收通过)$/.test(note)) return '已完成';
  }
  if (/^已?暂停(?:\s*[（(][^()（）]+[）)])?$/.test(key)) return '已暂停';
  return key;
}
function cardMember(file, owner) {
  // Only legacy names have a distinctive pattern. Never infer a custom
  // role from arbitrary segments of a title, or override an explicit header.
  if (owner === undefined) {
    const names = file.slice(0, -3).split('-').filter((s) => /^(?:皮匠\d+|诸葛)$/.test(s));
    return names.length === 1 ? names[0] : '未分配';
  }
  const role = owner
    .replace(/[\s，,；;](?:派单|截止)\s*[：:].*$/, '')
    .replace(/。$/, '')
    .replace(/[（(][^()（）]*[）)]$/, '')
    .trim();
  if (!NAME.test(role) || SENSITIVE.test(role) ||
      /^(?:[-_]+|多处标注|待定|未定|暂无|无|待安排|待分配|待指定|待指派|待认领|未指定|未指派|未安排|未分配|TBD|none|null)$/i.test(role))
    return '未分配';
  return role;
}
// Read the task header, never synthesized instructions or quoted statuses
// in the record section. An explicit reassignment wins over the filename.
function parseCard(file, markdown) {
  if (!FILE.test(file) || RESTRICTED_FILE.test(file)) throw Error('任务文件名无效');
  const lines = markdown.replace(/^\uFEFF/, '').split(/\r?\n/);
  const first = lines.findIndex((line) => line.trim());
  const titleLine = (lines[first] || '').trim().replace(/^#\s+/, '');
  const fields = new Map();
  for (const line of lines.slice(Math.max(first, 0), first + 24)) {
    if (/^\s*(?:#{2,6}\s|~~~|\x60{3})/.test(line)) break;
    const m = line
      .replace(/\*\*/g, '')
      .match(
        /^\s*(?:[-*]\s*)?(状态|负责人|业务线|并入任务|暂停原因|等待原因|阻塞原因|等待对象|更新时间|下一步)\s*[：:]\s*(.*)$/,
      );
    if (!m) continue;
    const [, label, text] = m;
    const value = text.trim();
    if (label === '状态' && fields.has(label) && statusKey(fields.get(label)) === statusKey(value)) continue;
    fields.set(label, fields.has(label) ? '多处标注' : value);
  }
  const pool = /常驻任务池/.test(file) || /^常驻任务池/.test(titleLine);
  const test = /^muse-dispatch-smoke(?:-\d+)*\.md$/i.test(file);
  const status = fields.get('状态') || (pool && titleLine.match(/状态[：:]\s*(\S+)/)?.[1]) || '未标注';
  const raw = excerpt(status, 80) || '未标注';
  const key = statusKey(status);
  let state = STATES.get(key) || '待核对';
  if (/^已完成[（(](?:第一轮|首轮)[）)]$/.test(key)) state = '首轮完成';
  if (pool && ['进行中', '未标注', '常驻'].includes(key)) state = '常驻';
  const member = cardMember(file, fields.get('负责人'));
  const cat = test ? '联调' : category(file, fields.get('业务线'), fields.get('并入任务') || '');
  // NAME limits the interpolated part to letters, digits, "_" and "-".
  const prefix = new RegExp('^\\d{4}-\\d{2}-\\d{2}-(?:[^-]+-)?(?:' + member + '|皮匠\\d+|诸葛)-');
  const stem = file.slice(0, -3).replace(prefix, '');
  const title = test
    ? '派单联调 · ' + stem.replace(/^muse-dispatch-smoke-?/i, '')
    : excerpt(stem === file.slice(0, -3) ? titleLine.replace(/^(?:紧急)?任务令[：:]\s*/, '') || stem : stem, 80) ||
      '任务卡';
  const date =
    file
      .match(/(20\d\d)-?(\d\d)-?(\d\d)/)
      ?.slice(1)
      .join('-') || '';
  const log = lines.findIndex((l) => /^##+\s*(?:记录区|执行记录|进度记录|工作记录|任务记录)/.test(l));
  let latest = '';
  if (!test && log >= 0) {
    for (const line of lines.slice(log + 1)) {
      if (/^##\s/.test(line)) break;
      if (/^\s*(?:[-*]\s*)?(?:\d{4}-\d\d-\d\d|\[[\p{L}\p{N}_-]{1,48}(?:\]|\s))/u.test(line)) latest = line;
    }
  }
  const stamp = (fields.get('更新时间') || latest).match(/\d{4}-\d\d-\d\d(?:\s+\d\d:\d\d)?/)?.[0] || '';
  const record = latest.replace(/^\s*[-*]?\s*(?:\d{4}-\d\d-\d\d(?:\s+\d\d:\d\d)?\s*)?(?:\[[^\]]+\]\s*)?/, '');
  const pending = record
    .split(/。/)
    .reverse()
    .find((s) => /等待|待[^，。]{1,40}(?:后|确认|回流|补充)|未决[：:]|阻塞[：:]/.test(s));
  const why = fields.get('等待原因') || fields.get('阻塞原因') || fields.get('等待对象') || pending || '';
  const wait = !test && ['进行中', '待审核', '等待中', '退回', '已领取'].includes(state) ? excerpt(why, 90) : '';
  let note = '';
  if (!test) {
    if (state === '已暂停') {
      const reason = status.match(/[（(](.+)[）)]/)?.[1];
      note = excerpt(fields.get('暂停原因') || reason || fields.get('等待原因') || '', 90);
    } else if (state === '已替代') {
      note = '原卡已关闭，后续工作转入新任务。';
    } else if (state === '待核对') {
      note = raw === '多处标注' ? '任务头有多条不同的状态，请核对原卡。' : '任务头的状态缺失或无法识别，请查看原卡。';
    } else note = wait || excerpt(fields.get('下一步') || record, 110);
  }
  const id = createHash('sha256').update(file).digest().readUIntBE(0, 6);
  const card = { id, file, title, member, state, raw, cat, date, note, stamp, test, wait };
  if (eligible(card)) card.delivery = readDeliveries(lines, fields, excerpt);
  return card;
}

function createTeamBoard({ root, fetcher, env, now = Date.now }) {
  const { get, tree } = createTeamGithub({fetcher, env, now});
  const file = path.join(root, 'team-board-v1.json');
  let snapshot = { ref: '', checkedAt: '', items: [] },
    inFlight,
    nextCheck = 0,
    retryAt = 0,
    error = '';
  try {
    const cached = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (
      SHA.test(cached.ref) &&
      Number.isFinite(Date.parse(cached.checkedAt)) &&
      Array.isArray(cached.items) &&
      cached.items.every((item) => SHA.test(item.sha) && FILE.test(item.card.file))
    ) {
      snapshot = cached;
      // Reclassify unambiguous cached headers even before the first network read.
      if (snapshot.statusVersion !== STATUS_VERSION) {
        for (const { card } of snapshot.items) {
          if (!['等待中', '待核对'].includes(card.state)) continue;
          const key = statusKey(String(card.raw || ''));
          if (key === '已暂停' || key === '已替代') {
            const parsed = parseCard(card.file, '状态：' + card.raw);
            Object.assign(card, { state: parsed.state, note: parsed.note, wait: '' });
          }
        }
      }
    }
  } catch {
    /* A missing or corrupt summary is rebuilt without touching account data. */
  }
  function result() {
    return {
      ref: snapshot.ref,
      checkedAt: snapshot.checkedAt,
      cards: snapshot.items.map(({ card, sha }) => ({ ...card, cardSha: sha })),
      stale: !!error || !snapshot.ref || now() - Date.parse(snapshot.checkedAt) > 120000,
      partial: !!snapshot.skipped,
      error: error || (snapshot.skipped ? '部分任务文件过大或格式异常，已跳过 ' + snapshot.skipped + ' 份。' : ''),
    };
  }
  async function update() {
    const commits = await get('/commits?per_page=1');
    const ref = commits?.[0]?.sha;
    if (!SHA.test(ref)) throw Error('无法确认任务仓默认分支。');
    // Older summaries lost unknown role names and some status details.
    // Re-read just the affected cards once, even if their SHA hasn't changed.
    const recheck = ({ card }) =>
      (eligible(card) && !card.delivery) ||
      (snapshot.memberVersion !== MEMBER_VERSION && card.member === '未分配') ||
      (snapshot.statusVersion !== STATUS_VERSION && ['等待中', '已暂停', '待核对', '已替代'].includes(card.state));
    if (snapshot.ref === ref && !snapshot.items.some(recheck)) return snapshot;
    const rootTree = await tree(commits[0].commit?.tree?.sha);
    const folder = rootTree.find((e) => e.type === 'tree' && e.path === 'tasks');
    if (!folder) throw Error('未找到任务仓的 tasks 目录。');
    const files = (await tree(folder.sha)).filter((e) => /\.md$/i.test(e.path));
    const cached = new Map(snapshot.items.map((e) => [e.card.file, e]));
    const items = new Array(files.length);
    let next = 0,
      failed;
    async function worker() {
      while (!failed && next < files.length) {
        const i = next++,
          { path: name, sha, type, mode, size } = files[i];
        if (
          type !== 'blob' ||
          !['100644', '100755'].includes(mode) ||
          !FILE.test(name) ||
          RESTRICTED_FILE.test(name) ||
          !SHA.test(sha) ||
          !Number.isInteger(size) ||
          size < 0 ||
          size > MAX_BYTES
        )
          continue;
        const previous = cached.get(name);
        if (previous?.sha === sha && !recheck(previous)) {
          items[i] = previous;
          continue;
        }
        try {
          const blob = await get('/git/blobs/' + sha);
          if (
            blob?.sha !== sha ||
            blob.encoding !== 'base64' ||
            typeof blob.content !== 'string' ||
            blob.content.length > MAX_BYTES * 2
          )
            throw Error('任务文件与仓库快照不一致。');
          const bytes = Buffer.from(blob.content, 'base64');
          if (bytes.length !== size) throw Error('任务文件未完整下载。');
          let markdown;
          try {
            markdown = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
          } catch {
            continue;
          }
          items[i] = { sha, card: parseCard(name, markdown) };
        } catch (err) {
          failed ||= err;
        }
      }
    }
    await Promise.all([worker(), worker(), worker()]);
    if (failed) throw failed;
    const complete = items.filter(Boolean);
    return { ref, rootSha: commits[0].commit.tree.sha, statusVersion: STATUS_VERSION, memberVersion: MEMBER_VERSION, items: complete, skipped: files.length - complete.length };
  }
  // Only resolve a file that was listed by this task in this snapshot. Walk
  // exact tree entries to reject symlinks, submodules and arbitrary paths.
  async function preview({ref, file, artifact}) {
    const target = snapshot.items.find(item => item.card.file === file)?.card;
    if (!SHA.test(ref) || snapshot.ref !== ref || !SHA.test(snapshot.rootSha) ||
        !validPath(artifact) || !target?.delivery?.files?.includes(artifact))
      throw Error('交付文件不存在或快照已变更，请刷新看板。');
    let hash = snapshot.rootSha, entry;
    const parts = artifact.split('/');
    for (const [index, part] of parts.entries()) {
      entry = (await tree(hash)).find(e => e.path === part);
      if (!entry || !SHA.test(entry.sha) || (index === parts.length - 1 ?
          entry.type !== 'blob' || !['100644', '100755'].includes(entry.mode) : entry.type !== 'tree'))
        throw Error('当前提交中未找到可预览的交付原件。');
      hash = entry.sha;
    }
    if (entry.type !== 'blob' || !Number.isInteger(entry.size) || entry.size < 0 || entry.size > MAX_BYTES)
      throw Error('仅预览 512 KB 以内的文本文件。');
    const blob = await get('/git/blobs/' + hash);
    if (snapshot.ref !== ref || blob?.sha !== hash || blob.encoding !== 'base64' ||
        typeof blob.content !== 'string' || blob.content.length > MAX_BYTES * 2)
      throw Error('交付版本已变更，请重新核对。');
    const bytes = Buffer.from(blob.content, 'base64');
    if (bytes.length !== entry.size || bytes.includes(0)) throw Error('交付文件不完整或格式异常。');
    const content = new TextDecoder('utf-8', {fatal:true}).decode(bytes);
    return {sha:hash, content};
  }
  function read({ force = false, cachedOnly = false } = {}) {
    if (cachedOnly) return Promise.resolve(result());
    if (inFlight) return inFlight;
    if (now() < retryAt || (!force && now() < nextCheck)) return Promise.resolve(result());
    inFlight = update()
      .then(
        (next) => {
          const changed = next !== snapshot;
          snapshot = { ...next, checkedAt: new Date(now()).toISOString() };
          error = '';
          if (changed) {
            try {
              atomicWrite(file, JSON.stringify(snapshot));
            } catch {
              error = '已读取最新看板，但暂时无法保存离线缓存。';
            }
          }
        },
        (err) => {
          error = err.message;
          if (err.delay) retryAt = now() + err.delay;
        },
      )
      .then(() => {
        nextCheck = now() + 30000;
        return result();
      })
      .finally(() => {
        inFlight = null;
      });
    return inFlight;
  }
  return { read, preview };
}
module.exports = { createTeamBoard, parseCard };
