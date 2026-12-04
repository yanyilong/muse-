window.__ModuleLoader__.load({
  id: 'dsh-muse-manager',
  factory: require => {
    const React = require('react');
    const h = React.createElement;
    const P = require('@deepseek-ai/dsh-client-ui-primitives');

    const STYLE_ID = 'dsh-muse-manager-styles-v120';
    function ensureStyles() {
      if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
      const style = document.createElement('style');
      style.id = STYLE_ID;
      style.textContent = `
        @keyframes dshMusePulse {
          0%, 100% { opacity: 1; transform: scale(1); }
          50% { opacity: 0.45; transform: scale(0.92); }
        }
        @keyframes dshMuseShimmer {
          0% { background-position: -200% 0; }
          100% { background-position: 200% 0; }
        }
        .dsh-muse-card {
          border: 1px solid var(--dsw-alias-border-l2, rgba(128,128,128,0.22));
          background: var(--dsw-alias-markdown-code-block, rgba(128,128,128,0.06));
          border-radius: 12px;
          padding: 12px 14px;
          margin: 6px 0;
          color: var(--dsw-alias-label-primary, inherit);
          font-size: 13px;
          line-height: 1.55;
        }
        .dsh-muse-shimmer-box {
          min-height: 86px;
          border-radius: 10px;
          padding: 14px 16px;
          background: linear-gradient(90deg, rgba(99,102,241,0.06) 25%, rgba(99,102,241,0.16) 50%, rgba(99,102,241,0.06) 75%);
          background-size: 200% 100%;
          animation: dshMuseShimmer 1.8s infinite linear;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          gap: 6px;
          margin-top: 10px;
          border: 1px dashed rgba(99,102,241,0.35);
          text-align: center;
        }
        .dsh-muse-pill {
          display: inline-flex;
          align-items: center;
          gap: 5px;
          padding: 2px 8px;
          border-radius: 999px;
          font-size: 11.5px;
          font-weight: 500;
          background: rgba(128,128,128,0.12);
          color: var(--dsw-alias-label-secondary, inherit);
          white-space: nowrap;
        }
        .dsh-muse-btn {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 5px;
          padding: 4px 10px;
          border-radius: 7px;
          font-size: 12px;
          font-weight: 500;
          border: 1px solid var(--dsw-alias-border-l2, rgba(128,128,128,0.25));
          background: var(--dsw-alias-bg-base, transparent);
          color: var(--dsw-alias-label-primary, inherit);
          cursor: pointer;
          transition: background 120ms ease, border-color 120ms ease;
        }
        .dsh-muse-btn:hover:not(:disabled) {
          background: var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,0.12));
        }
        .dsh-muse-btn:disabled {
          opacity: 0.5;
          cursor: not-allowed;
        }
        .dsh-muse-btn-primary {
          background: #6366f1;
          color: #ffffff;
          border-color: #5558e3;
        }
        .dsh-muse-btn-primary:hover:not(:disabled) {
          background: #4f46e5;
        }
        .dsh-muse-input {
          width: 100%;
          box-sizing: border-box;
          border-radius: 8px;
          border: 1px solid var(--dsw-alias-border-l2, rgba(128,128,128,0.28));
          background: transparent;
          color: inherit;
          padding: 8px 10px;
          font-size: 12.5px;
          font-family: inherit;
        }
        .dsh-muse-pre {
          margin: 0;
          padding: 8px 10px;
          border-radius: 7px;
          background: rgba(0,0,0,0.16);
          font-size: 12px;
          line-height: 1.55;
          max-height: 160px;
          overflow: auto;
          white-space: pre-wrap;
          word-break: break-word;
          font-family: inherit;
        }
        .dsh-muse-sidebar-btn {
          width: 100%;
          min-height: 36px;
          border-radius: 8px;
          border: none;
          background: transparent;
          color: var(--dsw-alias-label-primary, inherit);
          display: flex;
          align-items: center;
          gap: 10px;
          padding: 6px 10px;
          cursor: pointer;
          font-size: 13px;
          text-align: left;
          transition: background 120ms ease;
        }
        .dsh-muse-sidebar-btn:hover {
          background: var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,0.12));
        }
        .dsh-muse-drawer-backdrop {
          position: fixed;
          inset: 0;
          background: rgba(0, 0, 0, 0.38);
          z-index: 9997;
          display: flex;
          justify-content: flex-end;
          pointer-events: auto;
        }
        .dsh-muse-drawer {
          width: 490px;
          max-width: 94vw;
          height: 100%;
          background: var(--dsw-alias-bg-base, #1e1f23);
          color: var(--dsw-alias-label-primary, #f3f4f6);
          border-left: 1px solid var(--dsw-alias-border-l2, rgba(128,128,128,0.25));
          box-shadow: -12px 0 36px rgba(0,0,0,0.32);
          display: flex;
          flex-direction: column;
          overflow: hidden;
        }
        .dsh-muse-video {
          width: 100%;
          max-height: 360px;
          border-radius: 10px;
          background: #0a0d16;
          margin-top: 8px;
          display: block;
        }
        .dsh-muse-img {
          width: 100%;
          max-height: 360px;
          object-fit: contain;
          border-radius: 10px;
          background: rgba(0,0,0,0.18);
          margin-top: 8px;
          display: block;
          cursor: pointer;
        }
        .dsh-muse-quota-track {
          height: 6px;
          border-radius: 999px;
          background: rgba(128,128,128,0.2);
          overflow: hidden;
        }
        .dsh-muse-quota-fill {
          height: 100%;
          border-radius: 999px;
          background: linear-gradient(90deg, #0fa98a, #4fe3c1);
          transition: width 240ms ease;
        }
        .dsh-muse-media-grid {
          display: grid;
          grid-template-columns: repeat(auto-fill, minmax(170px, 1fr));
          gap: 10px;
          margin-top: 8px;
        }
      `;
      document.head.appendChild(style);
    }

    const uiState = {
      drawerOpen: false,
      activeTab: 'tasks',
      health: null,
      dashboard: null,
      listeners: new Set()
    };
    function notifyUI() {
      for (const fn of uiState.listeners) {
        try { fn({ ...uiState }); } catch {}
      }
    }
    function useUIState() {
      const [snap, setSnap] = React.useState(() => ({ ...uiState }));
      React.useEffect(() => {
        const listener = next => setSnap(next);
        uiState.listeners.add(listener);
        return () => uiState.listeners.delete(listener);
      }, []);
      return snap;
    }
    function openDrawer(tab = 'tasks') {
      uiState.drawerOpen = true;
      if (tab) uiState.activeTab = tab;
      notifyUI();
    }
    function closeDrawer() {
      uiState.drawerOpen = false;
      notifyUI();
    }

    function safeParseJSON(raw, fallback = {}) {
      if (!raw || typeof raw !== 'string') return fallback;
      try { return JSON.parse(raw); } catch { return fallback; }
    }

    function extractToolResultData(block) {
      if (!block || typeof block !== 'object') return {};
      if (block.meta && typeof block.meta === 'object' && (block.meta.tool || block.meta.tasks || block.meta.taskId || block.meta.accounts || block.meta.items)) {
        return block.meta;
      }
      const content = Array.isArray(block.content) ? block.content : [];
      for (const item of content) {
        if (item && item.type === 'text' && typeof item.text === 'string') {
          const parsed = safeParseJSON(item.text, null);
          if (parsed && typeof parsed === 'object') return parsed;
        }
      }
      return block.meta || {};
    }

    function statusBadgeInfo(status) {
      switch (status) {
        case 'completed': return { label: '已完成', color: '#10b981', bg: 'rgba(16,185,129,0.14)' };
        case 'running': return { label: '正在发送', color: '#6366f1', bg: 'rgba(99,102,241,0.16)' };
        case 'waiting_response': return { label: '正在生成', color: '#6366f1', bg: 'rgba(99,102,241,0.16)' };
        case 'pending': return { label: '排队中', color: '#8b5cf6', bg: 'rgba(139,92,246,0.15)' };
        case 'ready': return { label: '草稿就绪', color: '#0ea5e9', bg: 'rgba(14,165,233,0.15)' };
        case 'submitted': return { label: '已提交', color: '#0ea5e9', bg: 'rgba(14,165,233,0.15)' };
        case 'needs_attention': return { label: '需人工处理', color: '#f59e0b', bg: 'rgba(245,158,11,0.16)' };
        case 'failed': return { label: '失败', color: '#ef4444', bg: 'rgba(239,68,68,0.15)' };
        case 'cancelled': return { label: '已取消', color: '#9ca3af', bg: 'rgba(156,163,175,0.15)' };
        default: return { label: status || '处理中', color: '#6366f1', bg: 'rgba(99,102,241,0.15)' };
      }
    }

    // =========================================================================
    // 1. Native Tool Card for mcp__muse__ask_muse
    // =========================================================================
    function AskMuseToolCard({ block, rpc }) {
      ensureStyles();
      const isSettled = block && ('kind' in block);
      const argsRaw = isSettled ? (block.call?.argsRaw || '{}') : (block?.argsRaw || '{}');
      const args = React.useMemo(() => safeParseJSON(argsRaw, {}), [argsRaw]);
      const data = React.useMemo(() => isSettled ? extractToolResultData(block) : {}, [block, isSettled]);
      const [elapsed, setElapsed] = React.useState(0);
      const [copied, setCopied] = React.useState(false);

      const isRunning = !isSettled || ['pending', 'running', 'waiting_response'].includes(data.status);
      React.useEffect(() => {
        if (!isRunning) return;
        const start = Date.now();
        const timer = setInterval(() => setElapsed(Math.floor((Date.now() - start) / 1000)), 1000);
        return () => clearInterval(timer);
      }, [isRunning]);

      const title = data.title || args.title || 'Muse 单任务协同';
      const prompt = data.prompt || args.prompt || '正在执行 Muse 任务…';
      const taskType = data.taskType || args.taskType || '';
      const resultText = data.result || '';
      const partialText = data.partialResult || '';
      const isError = Boolean(isSettled && (block.isError || data.status === 'failed' || data.status === 'needs_attention'));
      const errorText = block?.error || data.message || (isError ? resultText : '') || '';

      const badge = isRunning
        ? { label: `Muse 执行中 · ${elapsed}s`, color: '#6366f1', bg: 'rgba(99,102,241,0.16)' }
        : isError
          ? { label: data.status === 'needs_attention' ? '需人工处理' : '执行未完成', color: '#ef4444', bg: 'rgba(239,68,68,0.15)' }
          : { label: '已完成交付', color: '#10b981', bg: 'rgba(16,185,129,0.15)' };

      const copyResult = () => {
        if (!resultText || !navigator.clipboard) return;
        navigator.clipboard.writeText(resultText).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1800);
        }).catch(() => {});
      };

      return h('div', { className: 'dsh-muse-card', 'data-muse-card': 'ask-muse' },
        h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' } },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 } },
            h('span', { style: { fontSize: 15 } }, '✦'),
            h('strong', { style: { fontSize: 13.5 } }, title),
            h('span', { className: 'dsh-muse-pill', style: { color: badge.color, background: badge.bg } },
              isRunning ? h('span', { style: { width: 6, height: 6, borderRadius: '50%', background: badge.color, animation: 'dshMusePulse 1.2s infinite' } }) : null,
              badge.label
            )
          ),
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 6 } },
            data.taskId ? h('button', {
              type: 'button',
              className: 'dsh-muse-btn',
              onClick: () => rpc('openTaskChat', { taskId: data.taskId, accountId: data.accountId }).catch(() => {})
            }, '查看原对话') : null,
            h('button', {
              type: 'button',
              className: 'dsh-muse-btn',
              onClick: () => openDrawer('tasks')
            }, 'Muse 实时状态')
          )
        ),
        h('div', { style: { marginTop: 7, color: 'var(--dsw-alias-label-secondary)', fontSize: 12.5, wordBreak: 'break-word' } }, prompt.slice(0, 220) + (prompt.length > 220 ? '…' : '')),
        taskType || args.conversationMode === 'new' ? h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 } },
          taskType ? h('span', { className: 'dsh-muse-pill' }, `职责 ${taskType}`) : null,
          args.conversationMode === 'new' ? h('span', { className: 'dsh-muse-pill' }, '新上下文') : null
        ) : null,
        isRunning ? h('div', { className: 'dsh-muse-shimmer-box' },
          h('div', { style: { fontSize: 12.5, fontWeight: 500 } }, 'Muse 账号正在后台生成完整结果…'),
          partialText ? h('pre', { className: 'dsh-muse-pre', style: { width: '100%', textAlign: 'left', marginTop: 6 } }, partialText.slice(0, 400)) : h('div', { style: { fontSize: 11.5, opacity: 0.7 } }, '无需手动切换窗口，完成后将自动收集交付')
        ) : null,
        !isRunning && !isError && resultText ? h('div', { style: { marginTop: 9, display: 'flex', flexDirection: 'column', gap: 6 } },
          h('pre', { className: 'dsh-muse-pre' }, resultText.slice(0, 800) + (resultText.length > 800 ? '\n…（完整内容已交付至对话）' : '')),
          h('div', { style: { display: 'flex', gap: 6 } },
            h('button', { type: 'button', className: 'dsh-muse-btn', onClick: copyResult }, copied ? '✓ 已复制正文' : '📋 复制正文')
          )
        ) : null,
        isError ? h('div', {
          style: {
            marginTop: 10,
            padding: '9px 12px',
            borderRadius: 8,
            background: 'rgba(239,68,68,0.1)',
            border: '1px solid rgba(239,68,68,0.28)',
            color: '#ef4444',
            fontSize: 12.5
          }
        },
          h('div', { style: { fontWeight: 500, marginBottom: 6 } }, errorText || '任务未完成，请打开监控中心查看该 Muse 账号状态。'),
          h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
            data.accountId ? h('button', {
              type: 'button',
              className: 'dsh-muse-btn',
              onClick: () => rpc('openAccount', { accountId: data.accountId, openWorker: true }).catch(() => {})
            }, '打开账号执行/验证窗口') : null,
            data.taskId ? h('button', {
              type: 'button',
              className: 'dsh-muse-btn',
              onClick: () => rpc('taskAction', { action: 'retry', taskId: data.taskId }).catch(() => {})
            }, '重试任务') : null,
            h('button', {
              type: 'button',
              className: 'dsh-muse-btn',
              onClick: () => openDrawer('tasks')
            }, '打开 Muse 监控中心')
          )
        ) : null
      );
    }

    // =========================================================================
    // 2. Native Tool Card for mcp__muse__run_tasks & wait_for_results
    // =========================================================================
    function MultiTaskToolCard({ block, rpc }) {
      ensureStyles();
      const isSettled = block && ('kind' in block);
      const argsRaw = isSettled ? (block.call?.argsRaw || '{}') : (block?.argsRaw || '{}');
      const args = React.useMemo(() => safeParseJSON(argsRaw, {}), [argsRaw]);
      const data = React.useMemo(() => isSettled ? extractToolResultData(block) : {}, [block, isSettled]);
      const tasks = Array.isArray(data.tasks) ? data.tasks : (Array.isArray(args.tasks) ? args.tasks : []);
      const isRunning = !isSettled || data.allFinished === false;

      return h('div', { className: 'dsh-muse-card', 'data-muse-card': 'multi-task' },
        h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' } },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
            h('span', { style: { fontSize: 15 } }, '✦'),
            h('strong', null, 'Muse 多账号并发分工'),
            h('span', {
              className: 'dsh-muse-pill',
              style: isRunning
                ? { color: '#6366f1', background: 'rgba(99,102,241,0.16)' }
                : { color: '#10b981', background: 'rgba(16,185,129,0.15)' }
            }, isRunning
              ? `执行中 · 待完成 ${data.pendingCount ?? tasks.length}`
              : `已完成 ${data.successfulCount ?? tasks.length}/${tasks.length}`)
          ),
          h('button', {
            type: 'button',
            className: 'dsh-muse-btn',
            onClick: () => openDrawer('tasks')
          }, '打开 Muse 实时监控')
        ),
        tasks.length > 0 ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8 } },
          tasks.slice(0, 10).map((t, idx) => {
            const st = statusBadgeInfo(t.status || (isSettled ? 'completed' : 'running'));
            return h('div', {
              key: t.taskId || idx,
              style: {
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                padding: '6px 9px',
                borderRadius: 7,
                background: 'rgba(128,128,128,0.07)',
                fontSize: 12
              }
            },
              h('div', { style: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
                h('strong', null, t.title || t.taskType || `任务 #${idx + 1}`),
                t.message ? h('span', { style: { opacity: 0.72, marginLeft: 8 } }, t.message) : null
              ),
              h('div', { style: { display: 'flex', alignItems: 'center', gap: 6 } },
                h('span', { className: 'dsh-muse-pill', style: { color: st.color, background: st.bg } }, st.label),
                t.media?.filePath ? h('button', {
                  type: 'button',
                  className: 'dsh-muse-btn',
                  style: { padding: '2px 7px', fontSize: 11 },
                  onClick: () => rpc('revealFile', { filePath: t.media.projectPath || t.media.filePath }).catch(() => {})
                }, '文件') : null,
                t.taskId ? h('button', {
                  type: 'button',
                  className: 'dsh-muse-btn',
                  style: { padding: '2px 7px', fontSize: 11 },
                  onClick: () => rpc('openTaskChat', { taskId: t.taskId, accountId: t.accountId }).catch(() => {})
                }, '对话') : null
              )
            );
          })
        ) : null,
        tasks.filter(t => t.media?.previewUrl).map((t, idx) => h('div', { key: 'media-' + (t.taskId || idx), style: { marginTop: 8 } },
          t.media.kind === 'video'
            ? h('video', { className: 'dsh-muse-video', controls: true, playsInline: true, preload: 'metadata', src: t.media.previewUrl })
            : h('img', { className: 'dsh-muse-img', src: t.media.previewUrl, alt: t.title || 'Muse 生成图片', onClick: () => rpc('openExternalFile', { filePath: t.media.projectPath || t.media.filePath }).catch(() => {}) })
        ))
      );
    }

    // =========================================================================
    // 2B. Native Video / Image Generation Tool Card
    // =========================================================================
    function MediaGenToolCard({ block, rpc }) {
      ensureStyles();
      const isSettled = block && ('kind' in block);
      const argsRaw = isSettled ? (block.call?.argsRaw || '{}') : (block?.argsRaw || '{}');
      const args = React.useMemo(() => safeParseJSON(argsRaw, {}), [argsRaw]);
      const data = React.useMemo(() => isSettled ? extractToolResultData(block) : {}, [block, isSettled]);
      const [elapsed, setElapsed] = React.useState(0);

      const isVideo = (data.tool === 'generate_video') || (data.kind === 'video') || (block?.call?.name === 'mcp__muse__generate_video') || (block?.name === 'mcp__muse__generate_video');
      const isRunning = !isSettled || ['pending', 'running', 'waiting_response'].includes(data.status);
      React.useEffect(() => {
        if (!isRunning) return;
        const start = Date.now();
        const timer = setInterval(() => setElapsed(Math.floor((Date.now() - start) / 1000)), 1000);
        return () => clearInterval(timer);
      }, [isRunning]);

      const media = data.media || null;
      const isError = Boolean(isSettled && (block.isError || data.status === 'failed' || data.status === 'needs_attention'));
      const title = data.title || args.title || (isVideo ? 'Muse 视频生成' : 'Muse 图片生成');
      const prompt = data.prompt || args.prompt || '';
      const pct = Number(data.progress) || 0;
      const targetFile = media?.projectPath || media?.filePath || '';

      const badge = isRunning
        ? { label: `${isVideo ? '渲染中' : '生图中'}${pct ? ` ${pct}%` : ''} · ${elapsed}s`, color: '#0fa98a', bg: 'rgba(15,169,138,0.16)' }
        : isError
          ? { label: data.status === 'needs_attention' ? '需人工处理' : '生成失败', color: '#ef4444', bg: 'rgba(239,68,68,0.15)' }
          : { label: isVideo ? '视频已生成' : '图片已生成', color: '#10b981', bg: 'rgba(16,185,129,0.15)' };

      return h('div', { className: 'dsh-muse-card', 'data-muse-card': isVideo ? 'generate-video' : 'generate-image' },
        h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' } },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 } },
            h('span', { style: { fontSize: 15 } }, isVideo ? '🎬' : '🖼'),
            h('strong', { style: { fontSize: 13.5 } }, title),
            h('span', { className: 'dsh-muse-pill', style: { color: badge.color, background: badge.bg } },
              isRunning ? h('span', { style: { width: 6, height: 6, borderRadius: '50%', background: badge.color, animation: 'dshMusePulse 1.2s infinite' } }) : null,
              badge.label
            )
          ),
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
            targetFile ? h('button', {
              type: 'button',
              className: 'dsh-muse-btn',
              onClick: () => rpc('revealFile', { filePath: targetFile }).catch(() => {})
            }, '📂 定位文件') : null,
            targetFile ? h('button', {
              type: 'button',
              className: 'dsh-muse-btn',
              onClick: () => rpc('openExternalFile', { filePath: targetFile }).catch(() => {})
            }, isVideo ? '▶ 播放器打开' : '🔍 原图打开') : null,
            data.taskId ? h('button', {
              type: 'button',
              className: 'dsh-muse-btn',
              onClick: () => rpc('openTaskChat', { taskId: data.taskId, accountId: data.accountId }).catch(() => {})
            }, '查看 Muse 对话') : null,
            h('button', {
              type: 'button',
              className: 'dsh-muse-btn',
              onClick: () => rpc('openStudio').catch(() => {})
            }, '🎬 视频创作台')
          )
        ),
        prompt ? h('div', { style: { marginTop: 7, color: 'var(--dsw-alias-label-secondary)', fontSize: 12.5, wordBreak: 'break-word' } }, prompt.slice(0, 220) + (prompt.length > 220 ? '…' : '')) : null,
        h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 } },
          isVideo ? h('span', { className: 'dsh-muse-pill' }, `${data.duration || args.duration || 6}s`) : null,
          h('span', { className: 'dsh-muse-pill' }, data.aspectRatio || args.aspectRatio || args.size || (isVideo ? '16:9' : '1:1')),
          media?.bytes ? h('span', { className: 'dsh-muse-pill' }, media.bytes >= 1048576 ? `${(media.bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(media.bytes / 1024))} KB`) : null,
          media?.relativePath ? h('span', { className: 'dsh-muse-pill' }, media.relativePath) : null
        ),
        isRunning ? h('div', { className: 'dsh-muse-shimmer-box' },
          h('div', { style: { fontSize: 12.5, fontWeight: 500 } }, isVideo ? 'Muse 账号正在后台渲染视频（通常需 2–6 分钟）…' : 'Muse 账号正在后台生成图片…'),
          pct > 0 ? h('div', { style: { width: '72%', marginTop: 4 } },
            h('div', { className: 'dsh-muse-quota-track' }, h('div', { className: 'dsh-muse-quota-fill', style: { width: `${Math.min(100, pct)}%` } }))
          ) : null
        ) : null,
        !isRunning && !isError && media?.previewUrl ? (
          media.kind === 'video'
            ? h('video', { className: 'dsh-muse-video', controls: true, playsInline: true, preload: 'metadata', src: media.previewUrl })
            : h('img', { className: 'dsh-muse-img', src: media.previewUrl, alt: title, onClick: () => targetFile && rpc('openExternalFile', { filePath: targetFile }).catch(() => {}) })
        ) : null,
        isError ? h('div', {
          style: { marginTop: 10, padding: '9px 12px', borderRadius: 8, background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.28)', color: '#ef4444', fontSize: 12.5 }
        },
          h('div', { style: { fontWeight: 500, marginBottom: 6 } }, block?.error || data.message || '生成未完成，请在监控中心检查账号状态。'),
          h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
            data.accountId ? h('button', { type: 'button', className: 'dsh-muse-btn', onClick: () => rpc('openAccount', { accountId: data.accountId, openWorker: true }).catch(() => {}) }, '打开账号窗口') : null,
            h('button', { type: 'button', className: 'dsh-muse-btn', onClick: () => openDrawer('tasks') }, '打开监控中心')
          )
        ) : null
      );
    }

    // =========================================================================
    // 2C. Quota & Media Gallery Tool Cards
    // =========================================================================
    function QuotaToolCard({ block }) {
      ensureStyles();
      const isSettled = block && ('kind' in block);
      const data = React.useMemo(() => isSettled ? extractToolResultData(block) : {}, [block, isSettled]);
      const accounts = Array.isArray(data.accounts) ? data.accounts : [];
      return h('div', { className: 'dsh-muse-card', 'data-muse-card': 'check-quota' },
        h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 } },
          h('strong', null, '📊 Muse 账号周额度查询'),
          h('button', { type: 'button', className: 'dsh-muse-btn', onClick: () => openDrawer('accounts') }, '查看账号池')
        ),
        !isSettled ? h('div', { style: { marginTop: 8, opacity: 0.72, fontSize: 12 } }, '正在读取 Muse 设置面板周额度…') : null,
        accounts.length > 0 ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 8, marginTop: 10 } },
          accounts.map((a, i) => {
            const left = typeof a.weekly_used_pct === 'number' ? Math.max(0, 100 - a.weekly_used_pct) : null;
            return h('div', { key: a.account_id || i, style: { display: 'flex', flexDirection: 'column', gap: 4 } },
              h('div', { style: { display: 'flex', justifyContent: 'space-between', fontSize: 12 } },
                h('span', null, a.account_name || a.account_id || `账号 #${i + 1}`),
                h('span', { style: { color: a.ok === false ? '#ef4444' : '#4fe3c1' } },
                  a.ok === false ? (a.error || '读取失败') : left !== null ? `周余 ${left}%${a.weekly_reset ? ` · 重置 ${a.weekly_reset}` : ''}` : '暂无数据'
                )
              ),
              left !== null ? h('div', { className: 'dsh-muse-quota-track' }, h('div', { className: 'dsh-muse-quota-fill', style: { width: `${left}%` } })) : null
            );
          })
        ) : null
      );
    }

    function MediaGalleryToolCard({ block, rpc }) {
      ensureStyles();
      const isSettled = block && ('kind' in block);
      const data = React.useMemo(() => isSettled ? extractToolResultData(block) : {}, [block, isSettled]);
      const items = Array.isArray(data.items) ? data.items : [];
      return h('div', { className: 'dsh-muse-card', 'data-muse-card': 'list-media' },
        h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 } },
          h('strong', null, `🎞 Muse 已生成媒体 (${items.length})`),
          h('button', { type: 'button', className: 'dsh-muse-btn', onClick: () => rpc('openStudio').catch(() => {}) }, '🎬 视频创作台')
        ),
        items.length === 0 ? h('div', { style: { marginTop: 8, opacity: 0.7, fontSize: 12 } }, isSettled ? '暂无已生成的视频或图片。' : '正在加载媒体列表…') : h('div', { className: 'dsh-muse-media-grid' },
          items.slice(0, 8).map(item => h('div', {
            key: item.id,
            style: { border: '1px solid rgba(128,128,128,0.22)', borderRadius: 8, padding: 6, display: 'flex', flexDirection: 'column', gap: 5 }
          },
            item.kind === 'video'
              ? h('video', { style: { width: '100%', height: 96, objectFit: 'cover', borderRadius: 6, background: '#0a0d16' }, controls: true, preload: 'metadata', src: item.previewUrl })
              : h('img', { style: { width: '100%', height: 96, objectFit: 'cover', borderRadius: 6 }, src: item.previewUrl, alt: item.title }),
            h('div', { style: { fontSize: 11.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, item.title),
            h('div', { style: { display: 'flex', gap: 4 } },
              h('button', { type: 'button', className: 'dsh-muse-btn', style: { padding: '2px 6px', fontSize: 11 }, onClick: () => rpc('revealFile', { filePath: item.projectPath || item.filePath }).catch(() => {}) }, '定位'),
              h('button', { type: 'button', className: 'dsh-muse-btn', style: { padding: '2px 6px', fontSize: 11 }, onClick: () => rpc('openExternalFile', { filePath: item.projectPath || item.filePath }).catch(() => {}) }, '打开')
            )
          ))
        )
      );
    }

    // =========================================================================
    // 3. Native Sidebar Footer Live Muse Status Button (sidebar.footer.action)
    // =========================================================================
    function SidebarStatusButton({ wide, rpc }) {
      ensureStyles();
      const snap = useUIState();
      React.useEffect(() => {
        let alive = true;
        const poll = async () => {
          if (typeof document !== 'undefined' && document.hidden && !uiState.drawerOpen) return;
          try {
            const res = await rpc('health');
            if (alive) {
              uiState.health = res;
              notifyUI();
            }
          } catch {}
        };
        poll();
        const interval = setInterval(poll, 10000);
        return () => { alive = false; clearInterval(interval); };
      }, []);

      const health = snap.health;
      const online = Boolean(health?.online);
      const activeCount = health?.activeCount || 0;
      const attentionCount = health?.attentionCount || 0;
      const confirmedCount = (health?.accounts || []).filter(a => a.confirmed && a.enabled).length;

      const dotColor = !online
        ? '#9ca3af'
        : attentionCount > 0
          ? '#f59e0b'
          : activeCount > 0
            ? '#6366f1'
            : '#8b5cf6';

      const statusText = !online
        ? '未启动'
        : attentionCount > 0
          ? `${attentionCount} 需处理`
          : activeCount > 0
            ? `${activeCount} 运行中`
            : `${confirmedCount} 在线`;

      if (!wide) {
        return h('button', {
          type: 'button',
          className: 'dsh-muse-sidebar-btn',
          title: `Muse 实时监控 (${statusText})`,
          style: { justifyContent: 'center', padding: 6, position: 'relative' },
          onClick: () => (snap.drawerOpen ? closeDrawer() : openDrawer('tasks'))
        },
          h('span', { style: { fontSize: 15, color: '#8b5cf6', fontWeight: 700 } }, 'M'),
          h('span', {
            style: {
              position: 'absolute',
              right: 8,
              bottom: 6,
              width: 8,
              height: 8,
              borderRadius: '50%',
              background: dotColor,
              boxShadow: '0 0 0 2px var(--dsw-alias-bg-base, #1e1f23)'
            }
          })
        );
      }

      return h('button', {
        type: 'button',
        className: 'dsh-muse-sidebar-btn',
        onClick: () => (snap.drawerOpen ? closeDrawer() : openDrawer('tasks'))
      },
        h('span', {
          style: {
            width: 8,
            height: 8,
            borderRadius: '50%',
            background: dotColor,
            flexShrink: 0,
            ...(activeCount > 0 ? { animation: 'dshMusePulse 1.2s infinite' } : {})
          }
        }),
        h('span', { style: { flex: 1, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, 'Muse 实时状态'),
        h('span', {
          className: 'dsh-muse-pill',
          style: {
            fontSize: 11,
            color: dotColor,
            background: 'rgba(128,128,128,0.12)'
          }
        }, statusText)
      );
    }

    // =========================================================================
    // 4. Slide-Over Muse Monitor Drawer (shell.overlay)
    // =========================================================================
    function MonitorOverlay({ rpc }) {
      ensureStyles();
      const snap = useUIState();
      const [busy, setBusy] = React.useState('');
      const [toast, setToast] = React.useState('');
      const [observations, setObservations] = React.useState({});
      const [editingId, setEditingId] = React.useState('');
      const [editForm, setEditForm] = React.useState({ role: '', skills: '', maxOpenTasks: '3' });
      const [quickPrompt, setQuickPrompt] = React.useState('');
      const [quickTarget, setQuickTarget] = React.useState('');
      const [quickMode, setQuickMode] = React.useState('continue');
      const [quickKind, setQuickKind] = React.useState('chat');
      const [quickDuration, setQuickDuration] = React.useState('6');
      const [quickAspect, setQuickAspect] = React.useState('16:9');

      const flash = msg => {
        setToast(msg);
        setTimeout(() => setToast(''), 3000);
      };

      const fetchDashboard = React.useCallback(async () => {
        try {
          const data = await rpc('dashboard');
          uiState.dashboard = data;
          uiState.health = data;
          notifyUI();
        } catch (err) {
          flash(err.message || '刷新失败');
        }
      }, [rpc]);

      React.useEffect(() => {
        if (!snap.drawerOpen) return;
        fetchDashboard();
        const timer = setInterval(fetchDashboard, 2500);
        return () => clearInterval(timer);
      }, [snap.drawerOpen, fetchDashboard]);

      React.useEffect(() => {
        if (!snap.drawerOpen) return;
        const onKey = e => {
          if (e.key === 'Escape' && uiState.drawerOpen) closeDrawer();
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
      }, [snap.drawerOpen]);

      const runAction = async (label, fn) => {
        if (busy) return;
        setBusy(label);
        try {
          await fn();
          await fetchDashboard();
        } catch (e) {
          flash(e.message || '操作失败');
        } finally {
          setBusy('');
        }
      };

      if (!snap.drawerOpen) return null;

      const dash = snap.dashboard || snap.health || {};
      const accounts = Array.isArray(dash.accounts) ? dash.accounts : [];
      const activeTasks = Array.isArray(dash.activeTasks) ? dash.activeTasks : [];
      const recentTasks = Array.isArray(dash.recentTasks) ? dash.recentTasks : [];
      const metrics = dash.metrics || {};
      const roleOptions = [...new Set(accounts.map(a => a.role).filter(r => r && r !== '未设置职责'))];

      return h('div', {
        className: 'dsh-muse-drawer-backdrop',
        onClick: e => { if (e.target === e.currentTarget) closeDrawer(); }
      },
        h('aside', { className: 'dsh-muse-drawer', 'aria-label': 'Muse 实时监控中心' },
          // Header
          h('div', {
            style: {
              padding: '14px 16px',
              borderBottom: '1px solid var(--dsw-alias-border-l2, rgba(128,128,128,0.22))',
              display: 'flex',
              flexDirection: 'column',
              gap: 10
            }
          },
            h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 } },
              h('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
                h('strong', { style: { fontSize: 15 } }, 'Muse 实时监控中心'),
                h('span', {
                  className: 'dsh-muse-pill',
                  style: dash.online
                    ? { color: '#10b981', background: 'rgba(16,185,129,0.15)' }
                    : { color: '#ef4444', background: 'rgba(239,68,68,0.15)' }
                }, dash.online ? `已连接 v${dash.version || '1.3.0'}` : '未连接')
              ),
              h('button', { type: 'button', className: 'dsh-muse-btn', onClick: closeDrawer }, '✕ 关闭')
            ),

            // 4-metric overview bar
            h('div', {
              style: {
                display: 'grid',
                gridTemplateColumns: 'repeat(4, 1fr)',
                gap: 8,
                background: 'rgba(128,128,128,0.08)',
                padding: '8px 10px',
                borderRadius: 9,
                fontSize: 11.5
              }
            },
              h('div', null,
                h('div', { style: { opacity: 0.65 } }, '可用账号'),
                h('strong', { style: { fontSize: 14 } }, `${accounts.filter(a => a.confirmed && a.enabled).length}/${accounts.length}`)
              ),
              h('div', null,
                h('div', { style: { opacity: 0.65 } }, '进行中'),
                h('strong', { style: { fontSize: 14, color: activeTasks.length ? '#6366f1' : 'inherit' } }, String(activeTasks.length))
              ),
              h('div', null,
                h('div', { style: { opacity: 0.65 } }, '成功率'),
                h('strong', { style: { fontSize: 14, color: '#10b981' } }, metrics.successRate !== null && metrics.successRate !== undefined ? `${metrics.successRate}%` : '—')
              ),
              h('div', null,
                h('div', { style: { opacity: 0.65 } }, '平均耗时'),
                h('strong', { style: { fontSize: 14 } }, metrics.avgDurationSeconds ? `${metrics.avgDurationSeconds}s` : '—')
              )
            ),

            // Toolbar
            h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' } },
              h('button', {
                type: 'button',
                className: 'dsh-muse-btn dsh-muse-btn-primary',
                disabled: !!busy,
                onClick: () => runAction('正在启动管理器…', async () => {
                  await rpc('openManager');
                  flash('已唤起 Muse AI 账号管理器');
                })
              }, dash.online ? '🖥 显示管理器窗口' : '🚀 启动 Muse 管理器'),
              dash.online ? h('button', {
                type: 'button',
                className: 'dsh-muse-btn',
                disabled: !!busy,
                onClick: () => runAction('正在打开视频创作台…', async () => {
                  const res = await rpc('openStudio');
                  flash(res?.online ? '已打开视频创作台 (8787)' : '已唤起视频创作台');
                })
              }, '🎬 视频创作台') : null,
              h('button', {
                type: 'button',
                className: 'dsh-muse-btn',
                disabled: !!busy,
                onClick: () => runAction('刷新中…', fetchDashboard)
              }, '🔄 立即刷新'),
              (recentTasks.length > 0 || activeTasks.some(t => t.status === 'failed')) ? h('button', {
                type: 'button',
                className: 'dsh-muse-btn',
                disabled: !!busy,
                onClick: () => runAction('清理历史中…', async () => {
                  await rpc('taskAction', { action: 'clear', statuses: ['completed', 'cancelled', 'failed'] });
                  flash('已清理已完成、取消和失败的历史任务');
                })
              }, '🧹 清理历史') : null,
              busy ? h('span', { style: { fontSize: 12, opacity: 0.75 } }, busy) : null,
              toast ? h('span', { style: { fontSize: 12, color: '#10b981' } }, toast) : null
            ),

            // Tabs
            h('div', { style: { display: 'flex', gap: 6, marginTop: 2 } },
              [
                ['tasks', `⚡ 实时任务 (${activeTasks.length})`],
                ['accounts', `👥 账号池 (${accounts.length})`],
                ['quick', '🚀 快速派单']
              ].map(([key, label]) => h('button', {
                key,
                type: 'button',
                className: 'dsh-muse-btn',
                style: snap.activeTab === key
                  ? { background: 'var(--dsw-alias-interactive-bg-hover, rgba(99,102,241,0.22))', fontWeight: 600, borderColor: '#6366f1' }
                  : { opacity: 0.78 },
                onClick: () => { uiState.activeTab = key; notifyUI(); }
              }, label))
            )
          ),

          // Body
          h('div', { style: { flex: 1, overflowY: 'auto', padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 12 } },
            !dash.online ? h('div', {
              style: {
                padding: 14,
                borderRadius: 10,
                background: 'rgba(245,158,11,0.12)',
                border: '1px solid rgba(245,158,11,0.3)',
                fontSize: 13
              }
            },
              h('strong', null, 'Muse AI 账号管理器当前未连接'),
              h('p', { style: { margin: '6px 0 0', opacity: 0.85 } }, dash.message || '点击上方「启动 Muse 管理器」即可自动唤起后台服务。')
            ) : null,

            // TAB 1: TASKS
            snap.activeTab === 'tasks' ? h(React.Fragment, null,
              dash.online ? h('div', { style: { fontSize: 12, opacity: 0.7 } },
                `并发上限 ${dash.maxConcurrency || 5} 账号 · 自动发送${dash.allowSubmit ? '已开启' : '未开启'} · 提示词策略 ${dash.promptMode || 'auto'}`
              ) : null,
              activeTasks.length === 0 ? h('div', {
                style: { padding: '22px 12px', textAlign: 'center', opacity: 0.65, border: '1px dashed rgba(128,128,128,0.25)', borderRadius: 10, fontSize: 12.5 }
              }, '当前没有正在执行或待处理的任务。在 DeepSeek 对话中直接让 Muse 执行任务，或在「快速派单」发送。') : activeTasks.map(t => {
                const st = statusBadgeInfo(t.status);
                return h('div', {
                  key: t.id,
                  style: {
                    border: '1px solid var(--dsw-alias-border-l2, rgba(128,128,128,0.25))',
                    borderRadius: 10,
                    padding: 12,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                    background: 'rgba(128,128,128,0.05)'
                  }
                },
                  h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 } },
                    h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 } },
                      t.kind === 'video' ? h('span', { className: 'dsh-muse-pill', style: { color: '#4fe3c1', background: 'rgba(15,169,138,0.16)' } }, '🎬 视频') : null,
                      t.kind === 'image' ? h('span', { className: 'dsh-muse-pill', style: { color: '#a5b4fc', background: 'rgba(99,102,241,0.16)' } }, '🖼 图片') : null,
                      t.source === 'studio' ? h('span', { className: 'dsh-muse-pill' }, '创作台') : null,
                      h('strong', { style: { fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, t.title)
                    ),
                    h('span', { className: 'dsh-muse-pill', style: { color: st.color, background: st.bg } }, `${st.label}${t.progress && t.status === 'waiting_response' ? ` ${t.progress}%` : ''} · ${t.elapsedSeconds}s`)
                  ),
                  h('div', { style: { fontSize: 12, opacity: 0.8 } }, `${t.accountName} (${t.accountRole})`),
                  t.message ? h('div', { style: { fontSize: 12, color: t.status === 'needs_attention' || t.status === 'failed' ? '#f59e0b' : 'var(--dsw-alias-label-secondary)' } }, t.message) : null,
                  t.partialResult ? h('pre', { className: 'dsh-muse-pre', style: { maxHeight: 96 } }, t.partialResult) : null,
                  h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
                    h('button', {
                      type: 'button',
                      className: 'dsh-muse-btn',
                      onClick: () => rpc('openTaskChat', { taskId: t.id, accountId: t.accountId }).catch(() => {})
                    }, '查看原对话'),
                    t.accountId ? h('button', {
                      type: 'button',
                      className: 'dsh-muse-btn',
                      onClick: () => rpc('openAccount', { accountId: t.accountId, openWorker: true }).catch(() => {})
                    }, '打开执行/验证窗口') : null,
                    ['needs_attention', 'failed', 'ready'].includes(t.status) ? h('button', {
                      type: 'button',
                      className: 'dsh-muse-btn',
                      onClick: () => runAction('正在重试…', () => rpc('taskAction', { action: 'retry', taskId: t.id }))
                    }, '重试') : null,
                    ['pending', 'running', 'waiting_response', 'needs_attention', 'ready'].includes(t.status) ? h('button', {
                      type: 'button',
                      className: 'dsh-muse-btn',
                      onClick: () => runAction('正在停止…', () => rpc('taskAction', { action: 'cancel', taskId: t.id }))
                    }, ['running', 'waiting_response'].includes(t.status) ? '停止' : '取消') : null
                  )
                );
              }),

              recentTasks.length > 0 ? h(React.Fragment, null,
                h('div', { style: { fontWeight: 600, fontSize: 12.5, marginTop: 6, opacity: 0.8 } }, '最近已结束任务'),
                recentTasks.slice(0, 12).map(t => {
                  const st = statusBadgeInfo(t.status);
                  return h('div', {
                    key: t.id,
                    style: {
                      border: '1px solid var(--dsw-alias-border-l2, rgba(128,128,128,0.18))',
                      borderRadius: 9,
                      padding: 10,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 6,
                      fontSize: 12
                    }
                  },
                    h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 } },
                      h('strong', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, t.title),
                      h('span', { className: 'dsh-muse-pill', style: { color: st.color, background: st.bg } }, `${st.label} · ${t.elapsedSeconds}s`)
                    ),
                    h('div', { style: { opacity: 0.72 } }, `${t.accountName} · ${t.accountRole}`),
                    t.media?.previewUrl ? (
                      t.media.kind === 'video'
                        ? h('video', { className: 'dsh-muse-video', style: { maxHeight: 200 }, controls: true, playsInline: true, preload: 'metadata', src: t.media.previewUrl })
                        : h('img', { className: 'dsh-muse-img', style: { maxHeight: 180 }, src: t.media.previewUrl, alt: t.title })
                    ) : null,
                    t.resultExcerpt ? h('details', null,
                      h('summary', { style: { cursor: 'pointer', opacity: 0.85 } }, '查看结果摘要'),
                      h('pre', { className: 'dsh-muse-pre', style: { marginTop: 6, maxHeight: 140 } }, t.resultExcerpt)
                    ) : null,
                    h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
                      t.media?.filePath ? h('button', {
                        type: 'button',
                        className: 'dsh-muse-btn',
                        style: { padding: '2px 8px', fontSize: 11.5 },
                        onClick: () => rpc('revealFile', { filePath: t.media.filePath }).catch(() => {})
                      }, '📂 定位文件') : null,
                      t.media?.filePath ? h('button', {
                        type: 'button',
                        className: 'dsh-muse-btn',
                        style: { padding: '2px 8px', fontSize: 11.5 },
                        onClick: () => rpc('openExternalFile', { filePath: t.media.filePath }).catch(() => {})
                      }, t.media.kind === 'video' ? '▶ 播放' : '🔍 打开') : null,
                      h('button', {
                        type: 'button',
                        className: 'dsh-muse-btn',
                        style: { padding: '2px 8px', fontSize: 11.5 },
                        onClick: () => rpc('openTaskChat', { taskId: t.id, accountId: t.accountId }).catch(() => {})
                      }, '查看原对话'),
                      t.resultExcerpt ? h('button', {
                        type: 'button',
                        className: 'dsh-muse-btn',
                        style: { padding: '2px 8px', fontSize: 11.5 },
                        onClick: () => { navigator.clipboard?.writeText(t.resultExcerpt).then(() => flash('已复制结果摘要')).catch(() => {}); }
                      }, '复制结果') : null
                    )
                  );
                })
              ) : null
            ) : null,

            // TAB 2: ACCOUNTS POOL
            snap.activeTab === 'accounts' ? h(React.Fragment, null,
              accounts.length > 0 ? h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 } },
                h('span', { style: { fontSize: 12, opacity: 0.72 } }, '所有账号与视频创作台、DeepSeek 共用同一调度锁'),
                h('button', {
                  type: 'button',
                  className: 'dsh-muse-btn',
                  disabled: !!busy,
                  onClick: () => runAction('正在刷新全池额度…', async () => {
                    await rpc('checkQuota', { all: true, force: true });
                    flash('已刷新可用账号周额度');
                  })
                }, '📊 刷新全池额度')
              ) : null,
              accounts.length === 0 ? h('div', { style: { opacity: 0.7, textAlign: 'center', padding: 20 } }, '暂无账号，请先在 Muse 管理器中添加并登录。') : accounts.map(a => {
                const obs = observations[a.id];
                const isEditing = editingId === a.id;
                const quotaLeft = typeof a.quota?.weekly_used_pct === 'number' ? Math.max(0, 100 - a.quota.weekly_used_pct) : null;
                return h('div', {
                  key: a.id,
                  style: {
                    border: '1px solid var(--dsw-alias-border-l2, rgba(128,128,128,0.22))',
                    borderRadius: 10,
                    padding: 12,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 7
                  }
                },
                  h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 } },
                    h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 } },
                      h('span', {
                        style: {
                          width: 8,
                          height: 8,
                          borderRadius: '50%',
                          flexShrink: 0,
                          background: !a.enabled ? '#9ca3af' : a.confirmed ? '#10b981' : '#f59e0b'
                        }
                      }),
                      h('strong', { style: { fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, a.name),
                      h('span', { className: 'dsh-muse-pill', style: { color: '#8b5cf6', background: 'rgba(139,92,246,0.14)' } }, a.role)
                    ),
                    h('span', { className: 'dsh-muse-pill' }, `待办 ${a.workload?.open ?? 0}/${a.maxOpenTasks || 3}`)
                  ),
                  h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 5 } },
                    h('span', { className: 'dsh-muse-pill' }, a.availability?.reason || (a.confirmed ? '可分配' : '待登录')),
                    ...(a.skills || []).slice(0, 6).map(s => h('span', { key: s, className: 'dsh-muse-pill' }, s))
                  ),
                  quotaLeft !== null ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4 } },
                    h('div', { style: { display: 'flex', justifyContent: 'space-between', fontSize: 11.5, color: '#4fe3c1' } },
                      h('span', null, `周额度剩余 ${quotaLeft}%`),
                      h('span', { style: { opacity: 0.8 } }, a.quota.weekly_reset ? `重置 ${a.quota.weekly_reset}` : (a.quota.extra_left || ''))
                    ),
                    h('div', { className: 'dsh-muse-quota-track' }, h('div', { className: 'dsh-muse-quota-fill', style: { width: `${quotaLeft}%` } }))
                  ) : null,
                  a.website?.title ? h('div', { style: { fontSize: 11.5, opacity: 0.65, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, `当前页面：${a.website.title}`) : null,
                  obs ? h('div', { style: { padding: 8, borderRadius: 7, background: 'rgba(99,102,241,0.08)', fontSize: 11.5, display: 'flex', flexDirection: 'column', gap: 4 } },
                    h('div', null, `页面状态：${obs.state || '未知'} · ${obs.generating ? '正在生成' : '空闲'} · ${obs.composerAvailable ? '输入框就绪' : '输入框未就绪'}`),
                    obs.message ? h('div', { style: { color: '#f59e0b' } }, obs.message) : null,
                    obs.conversationText ? h('pre', { className: 'dsh-muse-pre', style: { maxHeight: 80 } }, obs.conversationText.slice(-360)) : null
                  ) : null,
                  isEditing ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 6, padding: 8, borderRadius: 8, background: 'rgba(128,128,128,0.08)' } },
                    h('input', {
                      className: 'dsh-muse-input',
                      value: editForm.role,
                      placeholder: '职责名称（如：资料调研）',
                      onChange: e => setEditForm(prev => ({ ...prev, role: e.target.value }))
                    }),
                    h('input', {
                      className: 'dsh-muse-input',
                      value: editForm.skills,
                      placeholder: '能力标签（逗号分隔）',
                      onChange: e => setEditForm(prev => ({ ...prev, skills: e.target.value }))
                    }),
                    h('div', { style: { display: 'flex', gap: 6, alignItems: 'center' } },
                      h('span', { style: { fontSize: 12, opacity: 0.75 } }, '待办上限'),
                      h('input', {
                        type: 'number',
                        min: 1,
                        max: 50,
                        className: 'dsh-muse-input',
                        style: { width: 72 },
                        value: editForm.maxOpenTasks,
                        onChange: e => setEditForm(prev => ({ ...prev, maxOpenTasks: e.target.value }))
                      }),
                      h('button', {
                        type: 'button',
                        className: 'dsh-muse-btn dsh-muse-btn-primary',
                        onClick: () => runAction('保存分工…', async () => {
                          await rpc('updateAccountProfile', {
                            accountId: a.id,
                            profile: {
                              role: editForm.role.trim(),
                              skills: editForm.skills.split(/[,，\n]/).map(s => s.trim()).filter(Boolean),
                              instructions: a.instructions,
                              enabled: a.enabled,
                              maxOpenTasks: Math.min(50, Math.max(1, Number(editForm.maxOpenTasks) || 3))
                            }
                          });
                          setEditingId('');
                          flash('账号分工已保存');
                        })
                      }, '保存'),
                      h('button', { type: 'button', className: 'dsh-muse-btn', onClick: () => setEditingId('') }, '取消')
                    )
                  ) : null,
                  h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 2 } },
                    h('button', {
                      type: 'button',
                      className: 'dsh-muse-btn',
                      onClick: () => runAction('正在打开账号窗口…', () => rpc('openAccount', { accountId: a.id }))
                    }, '打开窗口'),
                    h('button', {
                      type: 'button',
                      className: 'dsh-muse-btn',
                      onClick: async () => {
                        try {
                          const res = await rpc('observeAccount', { accountId: a.id, maxChars: 2000 });
                          setObservations(prev => ({ ...prev, [a.id]: res }));
                          flash(`已刷新 ${a.name} 网页状态`);
                        } catch (e) { flash(e.message); }
                      }
                    }, '实时观察'),
                    h('button', {
                      type: 'button',
                      className: 'dsh-muse-btn',
                      disabled: !!busy,
                      onClick: () => runAction(`正在读取 ${a.name} 额度…`, async () => {
                        const q = await rpc('checkQuota', { accountId: a.id, force: true });
                        flash(`${a.name} 周余 ${typeof q?.weekly_used_pct === 'number' ? Math.max(0, 100 - q.weekly_used_pct) + '%' : '已更新'}`);
                      })
                    }, '查额度'),
                    h('button', {
                      type: 'button',
                      className: 'dsh-muse-btn',
                      onClick: () => {
                        if (isEditing) { setEditingId(''); return; }
                        setEditingId(a.id);
                        setEditForm({ role: a.role === '未设置职责' ? '' : a.role, skills: (a.skills || []).join('，'), maxOpenTasks: String(a.maxOpenTasks || 3) });
                      }
                    }, isEditing ? '收起编辑' : '编辑分工'),
                    h('button', {
                      type: 'button',
                      className: 'dsh-muse-btn',
                      onClick: () => runAction('正在切换状态…', () => rpc('updateAccountProfile', {
                        accountId: a.id,
                        profile: {
                          role: a.role === '未设置职责' ? '' : a.role,
                          skills: a.skills,
                          instructions: a.instructions,
                          enabled: !a.enabled,
                          maxOpenTasks: a.maxOpenTasks || 3
                        }
                      }))
                    }, a.enabled ? '暂停接单' : '恢复接单')
                  )
                );
              })
            ) : null,

            // TAB 3: QUICK DISPATCH
            snap.activeTab === 'quick' ? h('form', {
              style: { display: 'flex', flexDirection: 'column', gap: 10 },
              onSubmit: e => {
                e.preventDefault();
                if (!quickPrompt.trim()) return;
                runAction(quickKind === 'video' ? '正在提交视频任务…' : quickKind === 'image' ? '正在提交生图任务…' : '正在派发任务…', async () => {
                  const isUuid = /^[a-f0-9-]{36}$/i.test(quickTarget);
                  if (quickKind === 'video' || quickKind === 'image') {
                    await rpc('quickMedia', {
                      kind: quickKind,
                      prompt: quickPrompt.trim(),
                      duration: Number(quickDuration) || 6,
                      aspectRatio: quickAspect,
                      ...(isUuid ? { accountId: quickTarget } : {})
                    });
                  } else {
                    await rpc('quickRun', {
                      prompt: quickPrompt.trim(),
                      ...(isUuid ? { accountId: quickTarget } : quickTarget ? { taskType: quickTarget } : {}),
                      conversationMode: quickMode
                    });
                  }
                  setQuickPrompt('');
                  uiState.activeTab = 'tasks';
                  notifyUI();
                  flash(quickKind === 'video' ? '视频任务已派发至 Muse 账号池' : quickKind === 'image' ? '生图任务已派发至 Muse 账号池' : '任务已派发至 Muse 账号队列');
                });
              }
            },
              h('div', { style: { display: 'flex', gap: 6 } },
                [['chat', '✦ 文本问答'], ['video', '🎬 生成视频'], ['image', '🖼 生成图片']].map(([k, label]) => h('button', {
                  key: k,
                  type: 'button',
                  className: 'dsh-muse-btn',
                  style: quickKind === k ? { borderColor: '#6366f1', background: 'rgba(99,102,241,0.2)', fontWeight: 600 } : { opacity: 0.78 },
                  onClick: () => setQuickKind(k)
                }, label))
              ),
              h('div', { style: { fontSize: 12.5, opacity: 0.78 } }, quickKind === 'video'
                ? '直接从监控中心下发视频任务，完成后自动落盘并可在「实时任务」直接播放；如需画布与参考素材编排可点上方「视频创作台」。'
                : '直接从监控中心向 Muse 账号池派发单条自动执行任务，结果会实时回传到「实时任务」页。'),
              h('label', { style: { display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12 } },
                h('span', null, '分配目标（按职责或指定账号）'),
                h('select', {
                  className: 'dsh-muse-input',
                  value: quickTarget,
                  onChange: e => setQuickTarget(e.target.value)
                },
                  h('option', { value: '' }, '自动按内容与空闲负载匹配'),
                  ...(quickKind === 'chat' ? roleOptions.map(role => h('option', { key: 'role-' + role, value: role }, `按职责：${role}`)) : []),
                  ...accounts.map(a => h('option', { key: a.id, value: a.id }, `指定账号：${a.role} · ${a.name}`))
                )
              ),
              quickKind === 'chat' ? h('label', { style: { display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12 } },
                h('span', null, '上下文模式'),
                h('select', {
                  className: 'dsh-muse-input',
                  value: quickMode,
                  onChange: e => setQuickMode(e.target.value)
                },
                  h('option', { value: 'continue' }, '沿用当前对话（默认）'),
                  h('option', { value: 'new' }, '重新加载首页开启干净上下文')
                )
              ) : h('div', { style: { display: 'grid', gridTemplateColumns: quickKind === 'video' ? '1fr 1fr' : '1fr', gap: 8 } },
                quickKind === 'video' ? h('label', { style: { display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12 } },
                  h('span', null, '视频时长'),
                  h('select', { className: 'dsh-muse-input', value: quickDuration, onChange: e => setQuickDuration(e.target.value) },
                    ['5', '6', '8', '10'].map(s => h('option', { key: s, value: s }, `${s} 秒`))
                  )
                ) : null,
                h('label', { style: { display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12 } },
                  h('span', null, '画幅比例'),
                  h('select', { className: 'dsh-muse-input', value: quickAspect, onChange: e => setQuickAspect(e.target.value) },
                    ['16:9', '9:16', '1:1', '4:3', '3:4'].map(ar => h('option', { key: ar, value: ar }, ar))
                  )
                )
              ),
              h('label', { style: { display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12 } },
                h('span', null, quickKind === 'video' ? '视频镜头描述' : quickKind === 'image' ? '图片描述' : '任务提示词'),
                h('textarea', {
                  className: 'dsh-muse-input',
                  rows: 5,
                  placeholder: quickKind === 'video'
                    ? '例如：6s 16:9. Cinematic drone shot gliding over neon-lit rainy Tokyo street at night, reflections on wet asphalt, steady push-in...'
                    : '输入要交给 Muse 账号完成的任务内容…',
                  value: quickPrompt,
                  onChange: e => setQuickPrompt(e.target.value)
                })
              ),
              h('button', {
                type: 'submit',
                className: 'dsh-muse-btn dsh-muse-btn-primary',
                style: { padding: '8px 14px', fontSize: 13 },
                disabled: !!busy || !quickPrompt.trim()
              }, quickKind === 'video' ? '🎬 提交视频生成任务' : quickKind === 'image' ? '🖼 提交图片生成任务' : '🚀 发送并自动收集结果')
            ) : null
          )
        )
      );
    }

    // =========================================================================
    // 5. Plugin Settings Page (plugins.bundle.config)
    // =========================================================================
    const muted = { opacity: 0.65, fontSize: 13, lineHeight: 1.7 };
    function Page({ view, rpc }) {
      ensureStyles();
      const [status, setStatus] = React.useState(null);
      const [busy, setBusy] = React.useState('');
      const [error, setError] = React.useState('');
      const [notice, setNotice] = React.useState('');
      const [token, setToken] = React.useState('');
      const mounted = React.useRef(false);
      const pending = React.useRef(false);

      const perform = async (label, action) => {
        if (pending.current) return;
        pending.current = true;
        setBusy(label);
        setError('');
        setNotice('');
        try {
          await action();
        } catch (e) {
          if (mounted.current) setError(e.message || '请求失败，请重试。');
        } finally {
          pending.current = false;
          if (mounted.current) setBusy('');
        }
      };

      const refresh = async () => {
        const result = await rpc('health');
        uiState.health = result;
        notifyUI();
        if (mounted.current) setStatus(result);
      };

      React.useEffect(() => {
        mounted.current = true;
        if (view === 'page') perform('正在检测连接…', refresh);
        return () => { mounted.current = false; };
      }, [view]);

      if (view !== 'page') return h('span', null, '原生接入 Muse 多账号池，支持单任务快问、并发分工与侧边栏实时监控。');

      const check = () => perform('正在检测原生工具…', async () => {
        await refresh();
        const result = await rpc('nativeCheck');
        if (mounted.current) setNotice(`检测通过：${result.toolsRegistered} 个原生工具已就绪，可调度 ${result.accountCount} 个 Muse 账号。`);
      });

      const start = () => perform('正在打开管理器…', async () => {
        await rpc('openManager');
        for (let n = 0; n < 12; n++) {
          const result = await rpc('health');
          if (!mounted.current) return;
          setStatus(result);
          if (result.online) { setNotice('Muse 管理器已连接。'); return; }
          await new Promise(resolve => setTimeout(resolve, 1000));
        }
        if (mounted.current) setNotice('已启动管理器；打开后请再检测连接。');
      });

      const button = (text, action) => h(P.Button, { variant: 'outline', disabled: !!busy, onClick: action }, text);
      const accountCount = status?.accounts?.length || 0;

      return h('section', { 'data-muse-bridge': 'settings', style: { paddingTop: 16, maxWidth: 850 } },
        h('div', { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: 12 } },
          h('h3', { style: { margin: '0 0 12px' } }, 'Muse 账号协作与视频创作 (v1.3.0)'),
          h('span', { role: 'status', style: { color: status?.online ? '#5bba9c' : 'inherit', fontSize: 14 } },
            status ? (status.online ? '已连接' : '未连接') : '正在检测…'
          )
        ),
        h('p', { style: { lineHeight: 1.7, marginTop: 0 } },
          '在 DeepSeek 桌面端对话中直接让 Muse 执行文本协作、文生/图生视频、原生生图与周额度查询；与 Muse 桌面管理器及 museAPI-video 无限画布创作台共享同一批账号与调度锁，无需导出 Cookie。'
        ),
        h('div', { style: { display: 'flex', gap: 10, flexWrap: 'wrap' } },
          h('button', {
            type: 'button',
            className: 'dsh-muse-btn dsh-muse-btn-primary',
            style: { padding: '7px 14px', fontSize: 13 },
            onClick: () => openDrawer('tasks')
          }, '📊 打开 Muse 实时监控中心'),
          button('🎬 打开视频创作台', () => perform('正在打开视频创作台…', async () => {
            const res = await rpc('openStudio');
            if (mounted.current) setNotice(`已在浏览器打开视频创作台：${res?.url || 'http://127.0.0.1:8787'}`);
          })),
          button('检测连接', check),
          button('打开 Muse 管理器', start),
          button('刷新账号分工', () => perform('正在刷新…', refresh))
        ),
        busy ? h('p', { role: 'status', style: muted }, busy) : null,
        error ? h('p', { role: 'alert', style: { color: '#e47779', lineHeight: 1.7 } }, error) : null,
        notice ? h('p', { role: 'status', style: { color: '#5bba9c', lineHeight: 1.7 } }, notice) : null,
        status && !status.online ? h('p', { role: 'alert', style: muted }, status.message) : null,
        h('p', { style: muted },
          status
            ? `工具 ${status.toolsRegistered}/${status.toolsExpected}${status.online ? ` · 账号 ${accountCount} · Muse ${status.version} · ${status.allowSubmit ? '允许自动发送' : '仅准备草稿'} · 最大并发 ${status.maxConcurrency || 5}` : ''}`
            : '读取本机连接状态…'
        ),
        status?.online ? h(React.Fragment, null,
          h('h4', { style: { margin: '26px 0 8px' } }, '账号分工'),
          !accountCount
            ? h('p', { style: muted }, '还没有账号。请先在 Muse 管理器添加并登录。')
            : h('ul', { style: { listStyle: 'none', padding: 0, margin: 0 } },
                status.accounts.map(a => h('li', {
                  key: a.id,
                  style: { display: 'flex', alignItems: 'center', gap: 16, padding: '12px 0', borderBottom: '1px solid var(--dsw-alias-border-l4)' }
                },
                  h('div', { style: { flex: 1, minWidth: 0 } },
                    h('div', null, a.role, !a.enabled ? h('span', { style: muted }, ' · 暂停接收任务') : null),
                    h('div', { style: { ...muted, overflowWrap: 'anywhere' } }, a.email || a.name),
                    h('div', { style: muted }, `${a.skills.join('、') || '暂无能力标签'} · 待办 ${a.workload.open ?? a.workload.openTasks ?? 0}/${a.maxOpenTasks || 3}`)
                  ),
                  button('打开账号', () => perform('正在打开账号…', async () => {
                    await rpc('openAccount', { accountId: a.id });
                    if (mounted.current) setNotice(`已在 Muse 打开「${a.role}」。`);
                  }))
                ))
              ),
          h('p', { style: muted }, '单任务推荐使用 ask_muse，多账号并发推荐使用 run_tasks。任务未结束时 AI 会自动继续等待并返回正文结果。')
        ) : null,
        h('details', { style: { marginTop: 24 } },
          h('summary', { style: { cursor: 'pointer', padding: '8px 0' } }, '更新连接令牌'),
          h('p', { style: muted }, '首次连接或 Muse 更换 API 令牌时，在 Muse「设置 → 外部 AI 接入」复制令牌到这里。令牌使用当前 Windows 用户加密保存。'),
          h('form', {
            onSubmit: e => {
              e.preventDefault();
              perform('正在保存令牌…', async () => {
                const result = await rpc('setCredential', { token });
                if (mounted.current) {
                  setToken('');
                  setStatus(result);
                  setNotice(result.online ? '令牌已加密保存，连接成功。' : '令牌已加密保存；请按连接提示继续。');
                }
              });
            },
            style: { display: 'flex', gap: 10, flexWrap: 'wrap' }
          },
            h('input', {
              type: 'password',
              value: token,
              disabled: !!busy,
              autoComplete: 'off',
              spellCheck: false,
              'aria-label': 'Muse API 令牌',
              placeholder: '粘贴 64 位 API 令牌',
              maxLength: 128,
              style: { flex: 1, minWidth: 220, borderRadius: 8, border: '1px solid var(--dsw-alias-border-l4)', background: 'transparent', color: 'inherit', padding: '9px 12px' },
              onChange: e => setToken(e.target.value)
            }),
            h(P.Button, { type: 'submit', variant: 'outline', disabled: !!busy || !token.trim() }, '加密保存')
          )
        ),
        h('p', { style: { ...muted, marginTop: 22 } }, '升级此插件不会改变 Muse 账号 UUID、浏览器登录态或任务记录。关闭插件仅断开 Harness 接入。')
      );
    }

    function apply(ctx) {
      const rpc = async (method, request) => {
        const result = await ctx.connection.rpc.call('/api', `museBridge/${method}`, {
          args: request === undefined ? {} : { request }
        });
        if (!result.ok) throw new Error(result.error?.message || '插件服务不可用，请确认已启用。');
        return result.value;
      };

      // 1. Settings page slot
      ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
        name: 'plugins.bundle.config',
        key: 'dsh-muse-manager',
        id: 'muse-manager-settings',
        inject: () => ({ rpc })
      }, Page));

      // 2. Native tool call cards in chat stream
      ctx.slots.inject('tool.call.toolview', () => {
        const disposers = [
          ctx.slots.register({ name: 'tool.call.toolview', key: 'mcp__muse__ask_muse', id: 'muse-ask-toolview', order: 10, inject: () => ({ rpc }) }, AskMuseToolCard),
          ctx.slots.register({ name: 'tool.call.toolview', key: 'mcp__muse__generate_video', id: 'muse-video-toolview', order: 10, inject: () => ({ rpc }) }, MediaGenToolCard),
          ctx.slots.register({ name: 'tool.call.toolview', key: 'mcp__muse__generate_image', id: 'muse-image-toolview', order: 10, inject: () => ({ rpc }) }, MediaGenToolCard),
          ctx.slots.register({ name: 'tool.call.toolview', key: 'mcp__muse__check_quota', id: 'muse-quota-toolview', order: 10, inject: () => ({ rpc }) }, QuotaToolCard),
          ctx.slots.register({ name: 'tool.call.toolview', key: 'mcp__muse__list_media', id: 'muse-media-gallery-toolview', order: 10, inject: () => ({ rpc }) }, MediaGalleryToolCard),
          ctx.slots.register({ name: 'tool.call.toolview', key: 'mcp__muse__run_tasks', id: 'muse-run-tasks-toolview', order: 10, inject: () => ({ rpc }) }, MultiTaskToolCard),
          ctx.slots.register({ name: 'tool.call.toolview', key: 'mcp__muse__wait_for_results', id: 'muse-wait-results-toolview', order: 10, inject: () => ({ rpc }) }, MultiTaskToolCard)
        ];
        return () => {
          for (const d of disposers) { try { d?.(); } catch {} }
        };
      });

      // 3. Sidebar footer live Muse status button
      ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
        name: 'sidebar.footer.action',
        id: 'muse-monitor-sidebar-trigger',
        order: 46,
        inject: () => ({ rpc })
      }, SidebarStatusButton));

      // 4. Shell overlay for slide-over Muse Monitor Drawer
      ctx.slots.inject('shell.overlay', () => ctx.slots.register({
        name: 'shell.overlay',
        id: 'muse-monitor-shell-overlay',
        order: 91,
        inject: () => ({ rpc })
      }, MonitorOverlay));
    }

    return { apply, inject: ['slots', 'connection'] };
  }
});
