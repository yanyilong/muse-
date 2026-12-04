import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';

const MEDIA_MIMES = {
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif'
};

export function mimeForPath(filePath) {
  return MEDIA_MIMES[path.extname(String(filePath || '')).toLowerCase()] || null;
}

export function kindForPath(filePath) {
  const mime = mimeForPath(filePath) || '';
  return mime.startsWith('video/') ? 'video' : mime.startsWith('image/') ? 'image' : '';
}

export function detectMediaExt(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 12) return null;
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4E && bytes[3] === 0x47) return '.png';
  if (bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF) return '.jpg';
  if (bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP') return '.webp';
  if (bytes.subarray(0, 4).toString('ascii') === 'GIF8') return '.gif';
  if (bytes[0] === 0x1A && bytes[1] === 0x45 && bytes[2] === 0xDF && bytes[3] === 0xA3) return '.webm';
  if (bytes.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = bytes.subarray(8, 12).toString('ascii').toLowerCase();
    return brand.startsWith('qt') ? '.mov' : '.mp4';
  }
  return null;
}

function safeSlug(text, fallback = 'muse-media') {
  const cleaned = String(text || '')
    .replace(/[^\p{L}\p{N}_-]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36);
  return cleaned || fallback;
}

function assetIdForPath(absPath) {
  return createHash('sha256').update(path.resolve(absPath).toLowerCase()).digest('hex').slice(0, 20);
}

async function fileExists(filePath) {
  try { return (await fs.stat(filePath)).isFile(); } catch { return false; }
}

async function uniquePath(desiredPath) {
  if (!(await fileExists(desiredPath))) return desiredPath;
  const parsed = path.parse(desiredPath);
  for (let n = 2; n < 1000; n++) {
    const candidate = path.join(parsed.dir, `${parsed.name}-${n}${parsed.ext}`);
    if (!(await fileExists(candidate))) return candidate;
  }
  return path.join(parsed.dir, `${parsed.name}-${Date.now()}${parsed.ext}`);
}

export class MediaAssetRegistry {
  constructor(indexFile) {
    this.indexFile = path.resolve(indexFile);
    this.entries = new Map();
    this.loaded = false;
    this.saving = Promise.resolve();
  }

  async ensureLoaded() {
    if (this.loaded) return;
    this.loaded = true;
    try {
      const raw = JSON.parse(await fs.readFile(this.indexFile, 'utf8'));
      if (raw && typeof raw === 'object' && Array.isArray(raw.items)) {
        for (const item of raw.items) {
          if (item && typeof item.id === 'string' && typeof item.filePath === 'string' && mimeForPath(item.filePath)) {
            this.entries.set(item.id, item);
          }
        }
      }
    } catch {}
  }

  async persist() {
    const items = [...this.entries.values()].slice(-500);
    this.entries = new Map(items.map(i => [i.id, i]));
    this.saving = this.saving.catch(() => {}).then(async () => {
      await fs.mkdir(path.dirname(this.indexFile), { recursive: true });
      const tmp = `${this.indexFile}.${process.pid}.${Date.now()}.tmp`;
      await fs.writeFile(tmp, JSON.stringify({ version: 1, items }, null, 2), 'utf8');
      await fs.rename(tmp, this.indexFile).catch(async () => { await fs.unlink(tmp).catch(() => {}); });
    });
    return this.saving;
  }

  async register({
    filePath,
    projectPath = '',
    relativePath = '',
    kind = '',
    title = '',
    taskId = '',
    accountId = '',
    accountName = '',
    prompt = '',
    width = 0,
    height = 0,
    bytes = 0,
    duration = 0,
    aspectRatio = ''
  }) {
    await this.ensureLoaded();
    const resolved = path.resolve(filePath);
    const mime = mimeForPath(resolved);
    if (!mime) return null;
    const mediaKind = kind || kindForPath(resolved);
    const id = assetIdForPath(resolved);
    const existing = this.entries.get(id);
    const entry = {
      id,
      kind: mediaKind,
      mime,
      filePath: resolved,
      projectPath: projectPath ? path.resolve(projectPath) : (existing?.projectPath || ''),
      relativePath: relativePath || existing?.relativePath || '',
      title: title || existing?.title || (mediaKind === 'video' ? 'Muse 生成视频' : 'Muse 生成图片'),
      taskId: taskId || existing?.taskId || '',
      accountId: accountId || existing?.accountId || '',
      accountName: accountName || existing?.accountName || '',
      prompt: prompt || existing?.prompt || '',
      width: width || existing?.width || 0,
      height: height || existing?.height || 0,
      bytes: bytes || existing?.bytes || 0,
      duration: duration || existing?.duration || 0,
      aspectRatio: aspectRatio || existing?.aspectRatio || '',
      previewUrl: `/api/dsh-muse-manager/media?id=${id}`,
      createdAt: existing?.createdAt || new Date().toISOString()
    };
    this.entries.set(id, entry);
    await this.persist();
    return entry;
  }

  async resolve(id) {
    await this.ensureLoaded();
    if (typeof id !== 'string' || !/^[a-f0-9]{12,40}$/i.test(id)) return null;
    const entry = this.entries.get(id);
    if (!entry) return null;
    const candidates = [entry.projectPath, entry.filePath].filter(Boolean);
    for (const candidate of candidates) {
      const mime = mimeForPath(candidate);
      if (mime && await fileExists(candidate)) {
        return { filePath: candidate, mime, kind: kindForPath(candidate), entry };
      }
    }
    return null;
  }

  async listRecent(limit = 48, kindFilter = '') {
    await this.ensureLoaded();
    const all = [...this.entries.values()].reverse();
    const alive = [];
    for (const item of all) {
      if (alive.length >= limit) break;
      if (kindFilter && item.kind !== kindFilter) continue;
      const target = item.projectPath || item.filePath;
      if (target && await fileExists(target)) alive.push(item);
    }
    return alive;
  }
}

function resolveProjectTarget({ cwd, outputDir, outputPath, slug, ext, kind }) {
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const safeBase = `${slug}-${stamp}${ext}`;
  if (outputPath && typeof outputPath === 'string' && outputPath.trim()) {
    const raw = outputPath.trim();
    const resolved = path.isAbsolute(raw) ? path.resolve(raw) : (cwd ? path.resolve(cwd, raw) : path.resolve(raw));
    const parsed = path.parse(resolved);
    if (parsed.ext && MEDIA_MIMES[parsed.ext.toLowerCase()]) {
      return path.join(parsed.dir, `${parsed.name}${ext}`);
    }
    return path.join(resolved, safeBase);
  }
  if (cwd && typeof cwd === 'string' && cwd.trim()) {
    const fallbackDir = kind === 'video' ? 'generated-videos' : 'generated-images';
    const dirName = (typeof outputDir === 'string' && outputDir.trim()) ? outputDir.trim() : fallbackDir;
    const targetDir = path.isAbsolute(dirName) ? path.resolve(dirName) : path.resolve(cwd, dirName);
    return path.join(targetDir, safeBase);
  }
  return '';
}

export async function syncTaskMediaToProject({
  task,
  cwd = '',
  outputDir = '',
  outputPath = '',
  registry = null,
  fetchManagerMedia = null,
  accountName = ''
}) {
  const media = task?.mediaResult;
  if (!media || typeof media !== 'object') return null;

  const kind = media.kind || (task.kind === 'video' ? 'video' : 'image');
  let sourcePath = typeof media.path === 'string' && media.path.trim() ? path.resolve(media.path) : '';
  let ext = mimeForPath(sourcePath) ? path.extname(sourcePath).toLowerCase() : (kind === 'video' ? '.mp4' : '.webp');
  let bytes = null;
  let byteLength = Number(media.bytes) || 0;

  if (sourcePath && await fileExists(sourcePath)) {
    try {
      const stat = await fs.stat(sourcePath);
      byteLength = stat.size;
      // Only read header for extension verification; copyFile streams large MP4s efficiently!
      const fh = await fs.open(sourcePath, 'r');
      const head = Buffer.alloc(16);
      await fh.read(head, 0, 16, 0);
      await fh.close();
      const detected = detectMediaExt(head);
      if (detected) ext = detected;
    } catch {
      sourcePath = '';
    }
  } else {
    sourcePath = '';
  }

  if (!sourcePath && media.filename && typeof fetchManagerMedia === 'function') {
    try {
      const fetched = await fetchManagerMedia(media.filename);
      if (fetched && Buffer.isBuffer(fetched) && fetched.length > 0) {
        bytes = fetched;
        byteLength = fetched.length;
        const detected = detectMediaExt(fetched);
        if (detected) ext = detected;
      }
    } catch {}
  }

  if (!sourcePath && !bytes) return null;

  const baseSlug = safeSlug(task.title || task.prompt || `muse-${kind}`, `muse-${kind}`);
  const desired = resolveProjectTarget({ cwd, outputDir, outputPath, slug: baseSlug, ext, kind });
  let projectPath = '';
  let relativePath = '';

  if (desired) {
    try {
      await fs.mkdir(path.dirname(desired), { recursive: true });
      const target = await uniquePath(desired);
      if (sourcePath) {
        await fs.copyFile(sourcePath, target);
      } else if (bytes) {
        await fs.writeFile(target, bytes);
      }
      projectPath = target;
      if (cwd) {
        const rel = path.relative(path.resolve(cwd), target);
        if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
          relativePath = rel.replace(/\\/g, '/');
        }
      }
    } catch {}
  }

  const primaryPath = projectPath || sourcePath;
  if (!primaryPath) return null;

  let registered = null;
  if (registry) {
    registered = await registry.register({
      filePath: sourcePath || primaryPath,
      projectPath,
      relativePath,
      kind,
      title: task.title || (kind === 'video' ? 'Muse 生成视频' : 'Muse 生成图片'),
      taskId: task.taskId || task.id || '',
      accountId: task.accountId || '',
      accountName,
      prompt: task.mediaParams?.rawPrompt || task.prompt || '',
      width: media.w || 0,
      height: media.h || 0,
      bytes: byteLength,
      duration: task.mediaParams?.duration || 0,
      aspectRatio: task.mediaParams?.size || ''
    });
  }

  const previewUrl = registered?.previewUrl || '';
  const displayPath = relativePath || projectPath || sourcePath;
  const markdown = kind === 'image' && previewUrl
    ? `![${task.title || 'Muse 生成图片'}](${previewUrl})\n\n已保存至：\`${displayPath}\``
    : `已生成视频并保存至：\`${displayPath}\`${previewUrl ? `（可在上方视频卡片直接播放）` : ''}`;

  return {
    id: registered?.id || '',
    kind,
    mime: registered?.mime || mimeForPath(primaryPath) || (kind === 'video' ? 'video/mp4' : 'image/webp'),
    filename: media.filename || path.basename(primaryPath),
    filePath: sourcePath || primaryPath,
    projectPath,
    relativePath,
    bytes: byteLength,
    width: media.w || 0,
    height: media.h || 0,
    previewUrl,
    markdown
  };
}
