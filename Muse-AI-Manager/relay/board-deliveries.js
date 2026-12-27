'use strict';

// Keep the task header authoritative. These annotations are for reading only,
// never an instruction to accept work, publish it or change the task state.
const active = new Set(['已领取', '进行中', '等待中', '待审核', '退回']);
const labels = new Set(['等我确认', '待诸葛审核', '待审核', '已交付', '已验收', '待修改', '已取消']);
const attachments = /\bdeliverables\/[\p{L}\p{N}_.\/-]{1,240}\.(?:md|txt)(?=$|[\s。；，、：()（）\x60[\]｜|,;])/gu;
function validPath(file) {
  return typeof file === 'string' && file.length < 264 &&
    /^deliverables\/(?:[\p{L}\p{N}_-][\p{L}\p{N}_. -]*\/){0,7}[\p{L}\p{N}_-][\p{L}\p{N}_. -]*\.(?:md|txt)$/u.test(file) &&
    !/token|password|secret|cookie|口令|密钥|验证码|令牌|授权码|密码|gh[pousr]_|[a-z0-9_-]{32,}/i.test(file);
}
function eligible(card) {
  return !card.test && active.has(card.state);
}
// A carry-over like “样张等批不变” is insufficient without an earlier
// explicit user review in the preceding controller entry.
const userPending = /(?:待报?|等(?:待)?|转)\s*(?:yilong|用户|本人)\s*(?:确认|过目|审批|批复|批强度|审核|验收)/i;
const controller = /^\s*(?:[-*]\s*)?(?:\d{4}-\d\d-\d\d(?:\s+\d\d:\d\d)?\s*)?\[诸葛[^\]]{0,12}\]\s*/;
function recordRows(record, previous, excerpt) {
  const rows = [];
  const seen = new Set();
  for (const fragment of record.split(/[。；;]/).slice(-10)) {
    const text = fragment.trim();
    const match = text.match(/(?:^|[，,:：\]\s])([\p{L}\p{N}_《》·\-+、/]{1,88}?)(?:一并|均|仍)?(?:待报?|等(?:待)?)\s*(?:yilong|用户)\s*(?:确认|过目|审批|批复|批强度|审核|验收)(?:再发|后再发|不发布)?$/iu);
    const carry = !match && userPending.test(previous) &&
      text.match(/(?:^|[，,:：])([\p{L}\p{N}_《》·\-+、/]{1,88}?)等批不变$/u);
    const review = text.match(/^([\p{L}\p{N}_《》·-]{1,32}?)(?:已由诸葛[^。；]{0,90}，)?(?:仍)?待(诸葛)?审核(?:不发布)?$/u);
    if (!match && !carry && !review) continue;
    const names = (match || carry || review)[1];
    if (/取消|已批|不用|不再|不必|无需|不等|如果|示例|例如|若|历史|此前|后续|确认后|待定|是否|先前|曾经|已经|未批|暂不|不需要/.test(text)) continue;
    const status = review ? (review[2] ? '待诸葛审核' : '待审核') : '等我确认';
    for (const group of names.split(/[+、与]/)) {
      const suffix = group.includes('/') ? group.match(/(样张|整套图|样稿|分镜)$/)?.[1] : '';
      for (const part of group.split('/')) {
        const name = suffix && !part.endsWith(suffix) ? part + suffix : part;
        if (!name || seen.has(name) || !excerpt(name, 64)) continue;
        seen.add(name);
        rows.push({ name: excerpt(name, 64), status, evidence: excerpt(text, 155) });
      }
    }
  }
  return rows.slice(0, 20);
}

function readDeliveries(lines, fields, excerpt) {
  let section = '', explicit = false, fenced = '', last = '', previous = '', line = 0;
  const items = new Map(), files = new Set();
  const addFile = file => {
    if (!validPath(file)) return;
    files.delete(file);
    files.add(file);
  };
  for (const [index, raw] of lines.entries()) {
    const fence = raw.match(/^\s*(\x60{3,}|~{3,})/);
    if (fence) {
      if (!fenced) fenced = fence[1];
      else if (fence[1].startsWith(fenced)) fenced = '';
      continue;
    }
    if (fenced || /^\s*>/.test(raw)) continue;
    if (/^#{1,6}\s/.test(raw)) {
      section = /^##\s*交付清单\s*$/.test(raw) ? 'list' :
        /^##+\s*(?:记录区|执行记录|进度记录|工作记录|任务记录)/.test(raw) ? 'log' : '';
      if (section === 'list') explicit = true;
      continue;
    }
    if (section === 'list') {
      const m = raw.match(/^\s*[-*]\s+(.{1,420})$/);
      if (!m) continue;
      const [name, status, file, ...rest] = m[1].split(/[|｜]/).map(s => s.trim());
      if (!name || name.length > 64 || !excerpt(name, 65) || !labels.has(status) || rest.length) continue;
      const row = { name, status, line: index + 1 };
      if (file && validPath(file)) row.file = file;
      if (items.has(name)) items.set(name, { name, status: '待核对', line: index + 1 });
      else if (items.size < 50) items.set(name, row);
    }
    if (section !== 'log' || !/^\s*(?:[-*]\s*)?(?:\d{4}-\d\d-\d\d|\[[\p{L}\p{N}_-]{1,48}(?:\]|\s))/u.test(raw)) continue;
    for (const match of raw.matchAll(attachments)) addFile(match[0]);
    if (controller.test(last)) previous = last;
    last = raw;
    line = index + 1;
  }
  // Do not infer open decisions from earlier lines which may have been reversed.
  if (explicit) {
    for (const row of items.values()) if (row.file) addFile(row.file);
    return { rows: [...items.values()], files: [...files].reverse().slice(0, 50), explicit: true };
  }
  const rows = controller.test(last)
    ? recordRows(last.replace(controller, ''), previous, excerpt)
    : [];
  for (const row of rows) row.line = line;
  const wait = fields.get('等待对象') || '';
  const reason = fields.get('等待原因') || fields.get('下一步') || '';
  if (!rows.length && (/^(?:yilong|用户)$/i.test(wait) && /^(?:等待|待)?(?:审批|确认|验收|过目)[:：]?$/.test(reason) ||
    /^(?:待报?|等(?:待)?)\s*(?:yilong|用户)\s*(?:确认|过目|审批|批复|审核|验收)[。.]?$/i.test(reason))) {
    rows.push({ name: '任务卡', status: '等我确认', evidence: excerpt(wait + ' ' + reason, 100) });
  }
  return { rows, files: [...files].reverse().slice(0, 12), explicit: false };
}

module.exports = { eligible, readDeliveries, validPath };
