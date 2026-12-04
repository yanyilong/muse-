'use strict';
class TaskStoppedError extends Error {
  constructor() { super('任务已停止'); this.name = 'TaskStoppedError'; }
}
function checkStopped(signal) { if (signal?.aborted) throw new TaskStoppedError(); }
function abortable(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) { Promise.resolve(promise).catch(() => {}); return Promise.reject(new TaskStoppedError()); }
  return new Promise((resolve, reject) => {
    const stop = () => reject(new TaskStoppedError());
    signal.addEventListener('abort', stop, { once: true });
    Promise.resolve(promise).then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}
module.exports = { TaskStoppedError, checkStopped, abortable };
