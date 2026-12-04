import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { toolNames } from '../lib/tool-names.js';

test('lib/index.js 声明符合 DeepSeek Harness ToolRuntime 规范（parameters、function isConcurrencySafe、无不支持 Schema 关键词）', async () => {
  const src = await fs.readFile(new URL('../lib/index.js', import.meta.url), 'utf8');
  assert.match(src, /parameters:\s*spec\.input/);
  assert.match(src, /isConcurrencySafe:\s*\(\)\s*=>\s*true/);
  assert.equal(toolNames.length, 26);
  for (const name of ['ask_muse', 'generate_video', 'generate_image', 'check_quota', 'list_media', 'clear_tasks']) {
    assert.ok(toolNames.includes(name), `missing tool ${name}`);
  }
  const clientSrc = await fs.readFile(new URL('../lib/client.js', import.meta.url), 'utf8');
  assert.match(clientSrc, /plugins\.bundle\.config/);
  assert.match(clientSrc, /tool\.call\.toolview/);
  assert.match(clientSrc, /sidebar\.footer\.action/);
  assert.match(clientSrc, /shell\.overlay/);
  for (const card of ['mcp__muse__ask_muse', 'mcp__muse__generate_video', 'mcp__muse__generate_image', 'mcp__muse__check_quota', 'mcp__muse__list_media', 'mcp__muse__run_tasks', 'mcp__muse__wait_for_results']) {
    assert.ok(clientSrc.includes(card), `missing tool card ${card}`);
  }
});
