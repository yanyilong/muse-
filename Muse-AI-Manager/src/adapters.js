'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { wirePrompt } = require('./response-adapter');
const { checkStopped, abortable } = require('./task-control');
const { mimeForExt, MAX_ATTACHMENTS, MAX_SINGLE_BYTES, MAX_TOTAL_BYTES } = require('./media-adapter');

const COMPOSER_ROOTS_HELPER = `
  function __composerRoots(composerSel) {
    const ov = document.querySelector('[data-testid="hatch-composer-placeholder-overlay"]');
    const legacy = ov ? (ov.closest('form') || ov.parentElement?.parentElement?.parentElement) : null;
    if (legacy) return [legacy];
    const ta = (composerSel ? document.querySelector(composerSel) : null) || document.querySelector('textarea');
    if (!ta) return [];
    const form = ta.closest('form');
    if (form) return [form];
    const out = [];
    let el = ta.parentElement;
    for (let i = 0; i < 4 && el && el !== document.body; i++) { out.push(el); el = el.parentElement; }
    return out;
  }
`;

async function clearComposerAttachments(contents) {
  if (!contents || contents.isDestroyed()) return;
  try {
    await contents.executeJavaScript(`(() => {
      const btns = [...document.querySelectorAll('button[aria-label]')].filter(b =>
        /remove\\s*attachment|移除附件|删除附件/i.test(b.getAttribute('aria-label') || '')
      );
      btns.forEach(b => b.click());
      document.querySelectorAll('input[type="file"]').forEach(inp => { try { inp.value = ''; } catch {} });
      return btns.length;
    })()`);
    await new Promise(r => setTimeout(r, 250));
  } catch {}
}

async function countComposerAttachments(contents, composerSelector) {
  if (!contents || contents.isDestroyed()) return 0;
  try {
    return await contents.executeJavaScript(`(() => {
      ${COMPOSER_ROOTS_HELPER}
      const rx = /remove\\s*attachment|移除附件|删除附件/i;
      const bubble = '[class*="chat-user-bubble"], [class*="group/msg"], [class*="hatch-chat-groupable-bubble"], [data-message-role]';
      const probeSel = '[data-testid*="attach"],[data-testid*="file"],[data-testid*="upload"],[data-testid*="pill"],img[src^="blob:"],video[src^="blob:"]';
      const roots = __composerRoots(${JSON.stringify(composerSelector || '')});
      for (const r of roots) {
        const removeCount = [...r.querySelectorAll('button[aria-label]')].filter(b => rx.test(b.getAttribute('aria-label') || '') && !b.closest(bubble)).length;
        if (removeCount > 0) return removeCount;
        const probeCount = [...r.querySelectorAll(probeSel)].filter(e => !e.closest(bubble)).length;
        if (probeCount > 0) return probeCount;
      }
      return 0;
    })()`);
  } catch { return 0; }
}

async function attachViaDebugger(contents, filePaths, composerSelector, { signal } = {}) {
  if (!contents?.debugger || typeof contents.debugger.attach !== 'function') return false;
  let attachedByUs = false;
  try {
    if (!contents.debugger.isAttached()) {
      contents.debugger.attach('1.3');
      attachedByUs = true;
    }
    const expr = `(() => {
      ${COMPOSER_ROOTS_HELPER}
      const inputs = [...document.querySelectorAll('input[type="file"]')];
      const roots = __composerRoots(${JSON.stringify(composerSelector || '')});
      for (const r of roots) {
        const hit = inputs.find(x => r.contains(x));
        if (hit) return hit;
      }
      return inputs[0] || null;
    })()`;
    for (const filePath of filePaths) {
      checkStopped(signal);
      const res = await abortable(contents.debugger.sendCommand('Runtime.evaluate', { expression: expr, returnByValue: false }), signal);
      const objectId = res?.result?.objectId;
      if (!objectId) return false;
      await abortable(contents.debugger.sendCommand('DOM.setFileInputFiles', { files: [filePath], objectId }), signal);
      await abortable(new Promise(r => setTimeout(r, 350)), signal);
    }
    return true;
  } catch {
    return false;
  } finally {
    if (attachedByUs) {
      try { if (!contents.isDestroyed() && contents.debugger.isAttached()) contents.debugger.detach(); } catch {}
    }
  }
}

async function attachFiles(contents, fileList, composerSelector, { signal } = {}) {
  if (!fileList.length) return { ok: true };
  await clearComposerAttachments(contents);
  const totalBytes = fileList.reduce((sum, f) => sum + f.size, 0);
  const preferDebugger = fileList.length > 1 || totalBytes > 5 * 1024 * 1024 || fileList.some(f => !f.mime.startsWith('image/'));
  const before = await countComposerAttachments(contents, composerSelector);

  const waitAttached = async (timeoutMs) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      checkStopped(signal);
      const count = await countComposerAttachments(contents, composerSelector);
      if (count >= fileList.length || count > before) return true;
      await abortable(new Promise(r => setTimeout(r, 350)), signal);
    }
    return false;
  };

  if (preferDebugger) {
    const ok = await attachViaDebugger(contents, fileList.map(f => f.path), composerSelector, { signal });
    if (ok && await waitAttached(30000)) return { ok: true, via: 'cdp' };
  }

  // DataTransfer path (works silently for images and mock test pages where CDP isn't needed).
  if (totalBytes <= 20 * 1024 * 1024) {
    const encoded = fileList.map((f, idx) => ({
      name: f.name || `upload-${Date.now()}-${idx + 1}${path.extname(f.path) || '.png'}`,
      mime: f.mime || 'application/octet-stream',
      dataUrl: `data:${f.mime || 'application/octet-stream'};base64,${fs.readFileSync(f.path).toString('base64')}`
    }));
    const via = await abortable(contents.executeJavaScript(`(async () => {
      const filesMeta = ${JSON.stringify(encoded)};
      const composerSel = ${JSON.stringify(composerSelector || '')};
      const input = [...document.querySelectorAll(composerSel || 'textarea')].find(e => !e.disabled && !e.readOnly && e.getClientRects().length);
      if (!input) return null;
      const scope = input.closest('form') || input.closest('main') || document;
      const probeSel = 'button[aria-label*="Remove attachment" i],button[aria-label*="移除附件"],button[aria-label*="删除附件"],[data-testid*="attach"],[data-testid*="file"],[data-testid*="upload"],[data-testid*="pill"],img[src^="blob:"],video[src^="blob:"]';
      const probeCount = () => scope.querySelectorAll(probeSel).length;
      const beforeCount = probeCount();
      const files = [];
      for (const meta of filesMeta) {
        const blob = await (await fetch(meta.dataUrl)).blob();
        files.push(new File([blob], meta.name, { type: blob.type || meta.mime }));
      }
      const mkdt = () => { const dt = new DataTransfer(); for (const f of files) dt.items.add(f); return dt; };
      input.focus();
      for (const fi of [...document.querySelectorAll('input[type="file"]')]) {
        try { fi.files = mkdt().files; fi.dispatchEvent(new Event('change', { bubbles: true })); } catch {}
        for (let i = 0; i < 8; i++) { await new Promise(r => setTimeout(r, 350)); if (probeCount() > beforeCount) return 'file-input'; }
      }
      try {
        const paste = new ClipboardEvent('paste', { bubbles: true, cancelable: true });
        try { Object.defineProperty(paste, 'clipboardData', { value: mkdt() }); } catch {}
        input.dispatchEvent(paste);
      } catch {}
      for (let i = 0; i < 8; i++) { await new Promise(r => setTimeout(r, 350)); if (probeCount() > beforeCount) return 'paste'; }
      const dt3 = mkdt();
      input.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt3 }));
      input.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt3 }));
      for (let i = 0; i < 8; i++) { await new Promise(r => setTimeout(r, 350)); if (probeCount() > beforeCount) return 'drop'; }
      return null;
    })()`), signal);
    if (via) return { ok: true, via };
  }

  // Final attempt via CDP debugger if we hadn't tried it yet.
  if (!preferDebugger) {
    const ok = await attachViaDebugger(contents, fileList.map(f => f.path), composerSelector, { signal });
    if (ok && await waitAttached(20000)) return { ok: true, via: 'cdp-fallback' };
  }
  return { ok: false };
}

function collectTaskFiles(task) {
  const raw = [];
  if (Array.isArray(task.attachments) && task.attachments.length) {
    for (const p of task.attachments) if (typeof p === 'string' && p.trim()) raw.push(p.trim());
  } else if (task.imagePath) {
    raw.push(task.imagePath);
  }
  if (raw.length > MAX_ATTACHMENTS) throw new Error(`附件数量超过上限（最多 ${MAX_ATTACHMENTS} 个）`);
  let total = 0;
  const files = [];
  for (const p of raw) {
    const resolved = path.resolve(p);
    const stat = fs.statSync(resolved);
    if (!stat.isFile()) throw new Error(`附件不是有效文件：${resolved}`);
    if (stat.size > MAX_SINGLE_BYTES) throw new Error(`附件 ${path.basename(resolved)} 超过 40MB 上限`);
    total += stat.size;
    if (total > MAX_TOTAL_BYTES) throw new Error('附件总大小超过 100MB 上限');
    files.push({ path: resolved, name: path.basename(resolved), size: stat.size, mime: mimeForExt(resolved) || 'image/png' });
  }
  return files;
}

// The platform configuration supplies selectors. Keep all website interaction
// here so a future Muse UI change never changes account/session management.
async function prepareTask(contents, task, adapter, { signal, runId = randomUUID(), natural = false, nativeComposer = null, chatURL = null } = {}) {
  checkStopped(signal);
  if (task.source === 'github-claim-notice' && task.mode === 'execute') {
    if (!nativeComposer) return { status: 'needs_attention', message: '派单输入框未就绪，未发送通知。' };
    return nativeComposer({prompt:wirePrompt(task,{natural}),composerSelector:adapter.composerSelector,runId});
  }
  if (!adapter.composerSelector?.trim()) return { status: 'needs_attention', message: '请在设置中配置该网站的输入框选择器，并先完成网页登录。' };
  if (task.mode !== 'prepare' && !adapter.submitSelector?.trim()) return { status: 'needs_attention', message: '自动提交需要先配置发送按钮选择器。' };
  const deadline = Date.now() + 15000;
  while (!contents.isDestroyed() && contents.isLoading() && Date.now() < deadline) {
    checkStopped(signal);
    await abortable(new Promise(resolve => setTimeout(resolve, 200)), signal);
  }
  checkStopped(signal);
  if (contents.isDestroyed() || contents.isLoading()) return { status: 'needs_attention', message: '网站尚未加载完成，请稍后重试任务' };
  const prompt = wirePrompt(task, { natural });

  let files = [];
  try {
    files = collectTaskFiles(task);
  } catch (err) {
    return { status: 'needs_attention', message: `参考素材读取失败：${err.message}` };
  }

  const cancel = () => {
    if (!contents.isDestroyed()) {
      contents.executeJavaScript(`(() => {
        const stopped = window.__museManagerStoppedRuns ||= new Set();
        stopped.add(${JSON.stringify(runId)});
        while (stopped.size > 64) stopped.delete(stopped.values().next().value);
      })()`).catch(() => {});
    }
  };
  signal?.addEventListener('abort', cancel, { once: true });

  try {
    // Wait for composer first before attaching files.
    const composerReady = await abortable(contents.executeJavaScript(`(async () => {
      const sel = ${JSON.stringify(adapter.composerSelector)};
      const runId = ${JSON.stringify(runId)};
      const deadline = Date.now() + ${task.mode === 'execute' ? 25000 : 10000};
      while (true) {
        if (window.__museManagerStoppedRuns?.has(runId)) return { status: 'cancelled', message: '任务已停止' };
        let input;
        try { input = [...document.querySelectorAll(sel)].find(e => !e.disabled && !e.readOnly && e.getClientRects().length); }
        catch { return { status: 'needs_attention', message: '输入框选择器无效，请在设置中修改。' }; }
        if (input) return { ok: true };
        if (Date.now() >= deadline) return { status: 'needs_attention', message: '没有找到可用输入框。请先登录对应账号，或更新网页操作规则。' };
        await new Promise(r => setTimeout(r, 200));
      }
    })()`), signal);
    if (!composerReady?.ok) return composerReady;
    checkStopped(signal);

    if (files.length) {
      const attached = await attachFiles(contents, files, adapter.composerSelector, { signal });
      if (!attached.ok) {
        return { status: 'needs_attention', message: '参考素材未能附加到输入框，已保留提示词未发送。请手动上传或检查该页面是否支持附件。' };
      }
      await abortable(new Promise(r => setTimeout(r, 400)), signal);
    } else if (task.kind === 'video' || task.kind === 'image') {
      await clearComposerAttachments(contents);
    }

    const payload = JSON.stringify({
      runId,
      prompt, chatURL, requireEmpty: Boolean(chatURL && task.chatRoomId),
      preparedDraft: task.preparedDraft || '',
      composerSelector: adapter.composerSelector,
      submitSelector: adapter.submitSelector,
      submit: task.mode !== 'prepare',
      restoreOnly: task.restoreOnly === true,
      hasAttachments: files.length > 0
    });

    return await abortable(contents.executeJavaScript(`(async () => {
      const config = ${payload};
      const stopped = () => window.__museManagerStoppedRuns?.has(config.runId);
      const cancelled = { status: 'cancelled', message: '任务已停止' };
      let input;
      try { input = [...document.querySelectorAll(config.composerSelector)].find(e => !e.disabled && !e.readOnly && e.getClientRects().length); }
      catch { return { status: 'needs_attention', message: '输入框选择器无效，请在设置中修改。' }; }
      if (stopped()) return cancelled;
      if (!input || input.disabled || input.readOnly || !input.getClientRects().length) {
        return { status: 'needs_attention', message: '没有找到可用输入框。请先登录对应账号，或更新网页操作规则。' };
      }
      // Repeat the room check after hydration and just before submission.
      const cleanThread = () => {
        if (!config.requireEmpty) return true;
        const log=document.querySelector('[role="log"][data-hatch-chat-column]') || document.querySelector('[role="log"]');
        return Boolean(log && !log.querySelector('[data-message-item="true"],[data-message-role],[data-message-id]'));
      };
      if (!cleanThread()) return {status:'needs_attention',message:'无法确认空白新会话，请检查执行窗口。没有输入群聊消息。'};
      if (config.chatURL && location.href !== config.chatURL) {
        return { status: 'needs_attention', message: '会话地址已变化，未输入消息。' };
      }
      const existingDraft = input.value || input.innerText || input.textContent || '';
      if (config.restoreOnly && existingDraft.trim()) return { status: 'ready', message: '网页已有草稿，保留现有内容。' };
      if (!config.restoreOnly && existingDraft.trim() && existingDraft !== config.prompt && existingDraft !== config.preparedDraft) {
        return { status: 'needs_attention', message: '网页已有其他草稿，已保留。请先处理或清空输入框，再重试该任务。' };
      }
      if (input.tagName === 'TEXTAREA' || input.tagName === 'INPUT') {
        input.focus();
        const prototype = input.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(prototype, 'value').set.call(input, config.prompt);
      } else if (input.isContentEditable) {
        input.focus();
        const range = document.createRange(); range.selectNodeContents(input);
        const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
        if (!document.execCommand('insertText', false, config.prompt)) input.textContent = config.prompt;
      } else {
        return { status: 'needs_attention', message: '选中的元素不是文本输入框，请更新网页操作规则。' };
      }
      input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: config.prompt }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      const preparedDraft = input.value || input.innerText || input.textContent || '';
      if (!config.submit) return { status: 'ready', preparedDraft, message: '提示词已填入。打开该账号，检查后在网页中发送。' };
      await new Promise(resolve => setTimeout(resolve, 450));
      if (stopped()) return cancelled;
      let button;
      const sendDeadline = Date.now() + (config.hasAttachments ? 35000 : 8000);
      do {
        if (stopped()) return cancelled;
        try { button = [...document.querySelectorAll(config.submitSelector)].find(e => e.getClientRects().length && !e.disabled && e.getAttribute('aria-disabled') !== 'true'); }
        catch { return { status: 'needs_attention', preparedDraft, message: '发送按钮选择器无效，提示词已填入但未发送。' }; }
        if (button || Date.now() >= sendDeadline) break;
        await new Promise(resolve => setTimeout(resolve, 200));
      } while (true);
      if (!button || button.disabled || button.getAttribute('aria-disabled') === 'true' || !button.getClientRects().length) {
        return { status: 'needs_attention', preparedDraft, message: '发送按钮不可用，提示词已填入但未发送。' };
      }
      if (stopped()) return cancelled;
      if (config.chatURL) {
        const normalized = text => String(text).replace(/\\r\\n?/g, '\\n');
        const draft = input.isContentEditable ? input.innerText : input.value;
        const stop = '[data-testid="hatch-composer-stop-button"],button[aria-label="停止生成"],button[aria-label="Stop generating"]';
        if (!cleanThread() || location.href !== config.chatURL || !input.isConnected || input.disabled || input.readOnly ||
            normalized(draft) !== normalized(config.prompt) || [...document.querySelectorAll(stop)].some(b=>b.getClientRects().length)) {
          return {status:'needs_attention',message:'草稿或会话已经变化，未点击发送。请核对执行窗口。'};
        }
      }
      button.click();
      return { status: 'submitted', sentPrompt: config.prompt, message: '已点击网页发送按钮。此状态不代表 Muse 已完成任务，请在网页确认结果。' };
    })()`), signal);
  } finally {
    signal?.removeEventListener('abort', cancel);
  }
}

async function clearTaskDraft(contents, task, adapter, { natural = false } = {}) {
  if (!adapter.composerSelector || contents.isDestroyed()) return false;
  const prompt = task.execution?.sentPrompt || wirePrompt(task, { natural });
  const payload = JSON.stringify({ selector: adapter.composerSelector, prompt, preparedDraft: task.preparedDraft || '' });
  return contents.executeJavaScript(`(() => {
    const config = ${payload}; let input;
    try { input = [...document.querySelectorAll(config.selector)].find(e => e.getClientRects().length); } catch { return false; }
    if (!input) return false;
    const draft = input.value || input.innerText || input.textContent || '';
    if (draft !== config.prompt && (!config.preparedDraft || draft !== config.preparedDraft)) return false;
    if (input.tagName === 'TEXTAREA' || input.tagName === 'INPUT') {
      input.focus();
      const prototype = input.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(prototype, 'value').set.call(input, '');
    } else if (input.isContentEditable) {
      input.focus();
      const range = document.createRange(); range.selectNodeContents(input);
      const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
      if (!document.execCommand('delete', false)) input.textContent = '';
    } else return false;
    input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward', data: null }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);
}

module.exports = { prepareTask, clearTaskDraft, clearComposerAttachments };
