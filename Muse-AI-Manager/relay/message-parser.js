'use strict';

// Only full references link replies across mailboxes. Short project names like
// GB-11 or an ID mentioned in passing in the body should not join two threads.
const reference = /\b(?:MSG-\d{8}-[\p{L}\p{N}_-]{1,48}-\d+|GB-\d{8}-\d+)\b/giu;
const ids = (text) => [...new Set(text.match(reference) || [])];
const hidden = '［敏感内容已隐藏］';
const credentials = [
  /(?:github_pat_|gh[pousr]_|sk-(?:proj-)?)[\w-]{12,}|eyJ[\w-]+\.[\w-]+\.[\w-]+/i,
  /(?:authorization|(?:set-)?cookie|token|password|passwd|api[_ -]?key|secret|密钥|密码|口令|令牌|验证码)["']?\s*[=:：]\s*\S/i,
  /(?:bearer|token|password|api[_ -]?key|验证码|口令|密码|密钥|令牌)(?:\s+|\s*[是为]\s*)[\w./+=-]{4,}/i,
  /https?:\/\/[^/\s]+:[^/\s]+@|[?&](?:signature|sig|key|auth|x-amz-signature)=/i,
];

function cleanLines(markdown) {
  let key = false;
  return markdown.replace(/^\uFEFF/, '').split(/\r?\n/).map((raw) => {
    const line = raw.replace(/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '');
    if (/-----BEGIN [\w ]*PRIVATE KEY-----/.test(line)) key = true;
    if (key) {
      if (/-----END [\w ]*PRIVATE KEY-----/.test(line)) key = false;
      return hidden;
    }
    if (!credentials.some(pattern => pattern.test(line))) return line;
    // Retain only the heading identifier or quote delimiter on a masked line.
    const prefix = line.match(/^(?:##\s+\[(?:MSG-\d{8}-[\w-]{1,12}-\d+|GB-\d{8}-\d+)\]\s+|>\s*引用上次[：:])/i);
    return (prefix?.[0] || '') + hidden;
  });
}

function entry(file, line, kind) {
  return { file, line, kind, id: '', from: '', to: '', date: '', time: '', title: '', body: '', quote: '', refs: [], state: '' };
}

// Keep source line numbers stable even for multiline entries and duplicate IDs.
function sections(lines, start, heading) {
  const groups = [];
  for (let i = start; i < lines.length; i++) {
    if (heading.test(lines[i])) groups.push({ line: i + 1, text: [] });
    groups.at(-1)?.text.push(lines[i]);
  }
  return groups;
}

function mailbox(file, lines, folder, date) {
  const broadcast = folder === '_广播';
  return sections(lines, 0, /^##\s+\[[^\]]+\]/).map(({ line, text }) => {
    const message = entry(file, line, broadcast ? 'broadcast' : 'mail');
    const [, id, heading] = text.shift().match(/^##\s+\[([^\]]+)\]\s*(.*)$/);
    message.id = id;
    message.date = date;
    const match = heading.match(/^(.{1,200}?)\s+(\d{1,2}:[\dxX]{2})(?:\s+|$)(.*)$/);
    const parties = match?.[1] || '';
    const [from, to] = parties.split(/(?:→|->|➜)/, 2).map(value => value.trim());
    if (!broadcast && !to && /记录$/.test(from)) message.kind = 'note';
    message.from = message.kind === 'note' ? from.slice(0, -2).trim() : from;
    message.to = broadcast ? '全员' : message.kind === 'note' ? '' : to || folder;
    message.time = match?.[2] || '';
    message.title = match?.[3] ?? heading;
    const body = [], quotes = [];
    for (const row of text) {
      const quote = row.match(/^>\s*引用上次\s*[：:]\s*(.*)$/);
      const status = row.match(/^状态\s*[：:]\s*(\S.*)$/);
      if (quote) quotes.push(quote[1]);
      else if (status) message.state = status[1].trim();
      else body.push(row);
    }
    message.quote = quotes.join('\n');
    message.refs = ids(message.quote);
    message.body = body.join('\n').trim();
    return message;
  });
}

function archive(file, lines) {
  const start = lines.findIndex(s => /^##\s+留言\s*$/.test(s)) + 1;
  const groups = sections(lines, start, /^(?:[-*]\s+(?:\d{4}-\d\d-\d\d|\[|【)|##\s+【)/);
  // Keep unstructured material before the first dated message searchable too.
  const first = lines.findIndex((s, i) => i >= start && s.trim() && !/^#/.test(s));
  if (first >= 0 && first + 1 < (groups[0]?.line ?? Infinity))
    groups.unshift({ line: first + 1, text: lines.slice(first, groups.length ? groups[0].line - 1 : lines.length) });
  return groups.map(({ line, text }) => {
    const message = entry(file, line, 'archive');
    const head = text[0].replace(/^(?:[-*]|##)\s+/, '');
    const label = head.match(/^(?:【[^】]+】|\[[^\]]+\])/)?.[0] || '';
    message.id = ids(label)[0] || '';
    const author = head.match(/^(?:【[^】]+】\s*)?(?:\d{4}-\d\d-\d\d\s+(?:\d{1,2}:[\dxX]{2}\s+)?)?\[([^\]]+)\]/)?.[1];
    const reply = label.match(/^【([^\s｜]+)\s*回复/)?.[1];
    if (reply) message.from = reply;
    else if (author && (!message.id || label.startsWith('【')) && author !== '取消通知')
      message.from = author.replace(/^诸葛(?:巡检催办|催办|验收|巡检)$/, '诸葛');
    const stamp = head.slice(label.length).match(/^\s*(?:\[[^\]]+\]\s*)?(?:[^\s]{1,12}\s+)?(\d{4}-\d\d-\d\d)(?:\s+(\d{1,2}:[\dxX]{2}))?/);
    message.date = stamp?.[1] || '';
    message.time = stamp?.[2] || '';
    message.body = text.join('\n').trim().replace(/^[-*]\s+/, '');
    const mentions = [...message.body.matchAll(/(?:^|[^\w])@([\p{L}\p{N}_-]{1,48})/gu)].map(m => m[1]).filter(n => !n.startsWith('我的留言'));
    message.to = label.match(/^【给\s*([^\s｜】]+)/)?.[1] || [...new Set(mentions)].join('、');
    return message;
  });
}

function parseMessages(file, markdown) {
  const lines = cleanLines(markdown);
  if (file === '留言板.md') return archive(file, lines);
  if (file === '_索引.md') {
    return sections(lines, 0, /^\s*[-*]\s+/).map(({ line, text }) => {
      const body = text.join('\n').trim().replace(/^[-*]\s+/, '');
      return { ...entry(file, line, 'index'), body, id: ids(body)[0] || '' };
    }).filter(item => !/^(?:无|暂无|无未回|暂无未回|无待回复|暂无待回复)(?:消息|留言|事项)?[。.]?$/.test(item.body));
  }
  const path = file.match(/^([^/\\]+)\/(\d{4}-\d\d-\d\d)\.md$/i);
  return path ? mailbox(file, lines, path[1], path[2]) : [];
}

module.exports = { parseMessages };
