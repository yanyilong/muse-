import test from 'node:test';
import assert from 'node:assert/strict';
import { waitForResults, runTasks, getResults, askMuse } from '../lib/run-tools.mjs';

const id = '11111111-1111-4111-8111-111111111111';

test('已清理或账号删除后的任务 ID 返回终态，不使批次永久等待', async () => {
  const request = async (_method, route) => {
    if (route.startsWith('tasks?ids=')) return [];
    throw new Error('任务不存在或已清理');
  };
  for (const result of [await getResults(request, [id]), await waitForResults(request, [id], 0)]) {
    assert.equal(result.allFinished, true); assert.equal(result.pendingCount, 0);
    assert.equal(result.tasks[0].status, 'cancelled'); assert.equal(result.tasks[0].errorCode, 'TASK_REMOVED');
  }
  await assert.rejects(getResults(async () => { throw new Error('连接失败'); }, [id]), /连接失败/);
});

test('慢加载只自动重试已确认未发送的任务，且最多两次', async () => {
  let task = { id, mode: 'execute', status: 'needs_attention', message: '没有找到可用输入框', execution: { stage: 'not_sent' }, retryCount: 0 }, retries = 0;
  const request = async (method) => {
    if (method === 'POST') { retries++; task = { ...task, status: 'pending', retryCount: task.retryCount + 1 }; }
    return { ...task };
  };
  const result = await waitForResults(request, [id], 0);
  assert.equal(retries, 1); assert.equal(result.pendingCount, 1);
  task = { ...task, status: 'needs_attention', retryCount: 2 };
  assert.equal((await waitForResults(request, [id], 0)).failedCount, 1);
  assert.equal(retries, 1);
});

test('已发送、发送状态不明、已完成和登录错误不自动重新发送', async () => {
  for (const [status, stage, message] of [
    ['needs_attention', 'sending', '发送按钮不可用'],
    ['needs_attention', 'awaiting_response', '网站尚未加载完成'],
    ['completed', 'not_sent', '没有找到可用输入框'],
    ['needs_attention', 'not_sent', '需要重新登录'],
  ]) {
    const task = { id, mode: 'execute', status, message, execution: { stage }, retryCount: 0 };
    await waitForResults(async (method) => { assert.equal(method, 'GET'); return task; }, [id], 0);
  }
});

test('两个等待者同时恢复任务时复用当前任务，不另建任务', async () => {
  let reads = 0;
  const result = await waitForResults(async (method) => {
    if (method === 'POST') throw new Error('另一等待者已恢复此任务');
    return { id, mode: 'execute', status: ++reads === 1 ? 'needs_attention' : 'waiting_response', message: '发送按钮不可用', execution: { stage: reads === 1 ? 'not_sent' : 'awaiting_response' } };
  }, [id], 0);
  assert.equal(result.pendingCount, 1);
});

test('run_tasks 强制使用自动交付模式并返回已有结果', async () => {
  const result = await runTasks(async (method, route, data) => {
    if (route === 'status') return { responseCollection: true, allowSubmit: true };
    if (route === 'tasks/batch') { assert.equal(data.tasks[0].mode, 'execute'); return { taskIds: [id], alreadyCreated: true }; }
    return { id, status: 'completed', result: '交付正文' };
  }, { requestId: 'stable-request', tasks: [{ prompt: '任务', mode: 'prepare' }], maxWaitSeconds: 0 });
  assert.equal(result.successfulCount, 1); assert.equal(result.tasks[0].result, '交付正文');
});

test('askMuse 自动启用 allowFallback 并直接返回单任务正文结果', async () => {
  const result = await askMuse(async (_method, route, data) => {
    if (route === 'status') return { responseCollection: true, allowSubmit: true };
    if (route === 'tasks/batch') {
      assert.equal(data.tasks.length, 1);
      assert.equal(data.tasks[0].taskType, '调研');
      assert.equal(data.tasks[0].allowFallback, true);
      assert.equal(data.tasks[0].mode, 'execute');
      return { batchId: 'b1', requestId: data.requestId, alreadyCreated: false, taskIds: [id] };
    }
    return { id, accountId: '22222222-2222-4222-8222-222222222222', title: '调研任务', status: 'completed', result: '这是完整的调研结论', execution: { conversationURL: 'https://muse.ai/c/123' } };
  }, { prompt: '帮我调研 AI 工具', taskType: '调研', maxWaitSeconds: 0 }, { nativeMode: true });
  assert.equal(result.allFinished, true);
  assert.equal(result.status, 'completed');
  assert.equal(result.result, '这是完整的调研结论');
  assert.equal(result.conversationURL, 'https://muse.ai/c/123');
});

test('AbortSignal 可立即取消 waitForResults 等待', async () => {
  const ac = new AbortController();
  setTimeout(() => ac.abort(), 40);
  await assert.rejects(
    waitForResults(async () => ({ id, status: 'waiting_response', message: '生成中' }), [id], 10, { signal: ac.signal }),
    /操作已取消/
  );
});
