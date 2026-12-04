'use strict';

const ROLE_PRESETS = [
  { role: '资料调研', skills: ['调研', 'research', '检索', '资料', '竞品'], instructions: '负责资料调研。区分来源事实与推测，提供可核对的来源和结论。' },
  { role: '文案写作', skills: ['写作', 'writing', '文案', '文章', '脚本'], instructions: '负责写作与文案。先明确受众和目标，交付清晰、可直接修改的正文。' },
  { role: '编程开发', skills: ['编程', 'coding', '代码', '开发', 'python', 'javascript'], instructions: '负责编程任务。说明实现方法、运行条件和验证方式，不把未经验证的代码说成已测试。' },
  { role: '数据分析', skills: ['数据', 'analysis', '分析', '统计', '表格'], instructions: '负责数据分析。说明数据口径、计算方法和限制，给出可复核的结果。' },
  { role: '翻译润色', skills: ['翻译', 'translation', '润色', '英文', '语言'], instructions: '负责翻译与润色。保留原意和必要术语，按指定受众调整语言。' },
  { role: '方案规划', skills: ['规划', 'planning', '方案', '计划', '项目'], instructions: '负责方案规划。拆分步骤、依赖、时间安排和交付物，标明尚需确认的条件。' },
  { role: '学习辅导', skills: ['学习', 'learning', '课程', '辅导', '知识'], instructions: '负责学习辅导。按学习者水平解释，并使用例子和练习检验理解。' },
  { role: '创意策划', skills: ['创意', 'creative', '策划', '灵感', '设计'], instructions: '负责创意策划。提出有区别的方向，并解释每个方向适合的场景和执行方式。' },
  { role: '核查审阅', skills: ['核查', 'review', '审阅', '校对', '检查'], instructions: '负责核查和审阅。指出具体问题、依据和修改建议，区分已确认与待核实的内容。' },
  { role: '通用助理', skills: ['通用', 'general', '整理', '备用'], instructions: '作为通用助理处理未指定专业用途的任务。遇到信息不足时明确需要补充的内容。' }
];
function bounded(value, max, label) {
  if (typeof value !== 'string' || value.length > max) throw new Error(`${label}格式不正确或过长`);
  return value.trim();
}
function skills(value) {
  if (!Array.isArray(value) || value.length > 24) throw new Error('能力标签必须为不超过 24 项的数组');
  return [...new Set(value.map(s => bounded(s, 40, '能力标签')).filter(Boolean))];
}
function normalizeProfile(value = {}, previous = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('账号职责格式不正确');
  for (const key of Object.keys(value)) if (!['role', 'skills', 'instructions', 'enabled', 'maxOpenTasks'].includes(key)) throw new Error(`不支持的职责字段：${key}`);
  const merged = { role: '', skills: [], instructions: '', enabled: true, maxOpenTasks: 3, ...previous, ...value };
  if (typeof merged.enabled !== 'boolean') throw new Error('是否接收任务必须为布尔值');
  if (!Number.isInteger(merged.maxOpenTasks) || merged.maxOpenTasks < 1 || merged.maxOpenTasks > 50) throw new Error('自动分配的待办上限须为 1 到 50');
  return { role: bounded(merged.role, 100, '账号职责'), skills: skills(merged.skills), instructions: bounded(merged.instructions, 4000, '账号工作要求'), enabled: merged.enabled, maxOpenTasks: merged.maxOpenTasks };
}
const OPEN_STATUSES = new Set(['pending', 'running', 'waiting_response', 'ready', 'submitted', 'needs_attention', 'failed']);
const BLOCKING_STATUSES = new Set(['running', 'waiting_response', 'ready', 'submitted', 'needs_attention']);
function workload(tasks, id) {
  const list = tasks.filter(t => t.accountId === id);
  const counts = Object.fromEntries(['pending', 'running', 'waiting_response', 'ready', 'submitted', 'needs_attention', 'failed'].map(s => [s, list.filter(t => t.status === s).length]));
  return { ...counts, open: list.filter(t => OPEN_STATUSES.has(t.status)).length, blocked: list.some(t => BLOCKING_STATUSES.has(t.status)) };
}
module.exports = { ROLE_PRESETS, normalizeProfile, skills, workload, OPEN_STATUSES, BLOCKING_STATUSES };
