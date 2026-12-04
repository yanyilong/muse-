'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');

const MIB = 1024 * 1024;
const MAX_ATTACHMENTS = 10;
const MAX_SINGLE_BYTES = 40 * MIB;
const MAX_TOTAL_BYTES = 100 * MIB;
const MAX_VIDEO_DURATION_SEC = 120;

const EXT_TO_MIME = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.heic': 'image/heic',
  '.avif': 'image/avif',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.ogg': 'audio/ogg',
  '.aac': 'audio/aac',
  '.pdf': 'application/pdf'
};

const MIME_TO_EXT = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/heic': '.heic',
  'image/avif': '.avif',
  'video/mp4': '.mp4',
  'video/quicktime': '.mov',
  'video/webm': '.webm',
  'audio/mpeg': '.mp3',
  'audio/mp3': '.mp3',
  'audio/wav': '.wav',
  'audio/x-wav': '.wav',
  'audio/mp4': '.m4a',
  'audio/ogg': '.ogg',
  'audio/aac': '.aac',
  'application/pdf': '.pdf'
};

function mimeForExt(filePath) {
  return EXT_TO_MIME[path.extname(String(filePath || '')).toLowerCase()] || '';
}

function extForMime(mime, fallbackUrl = '', expect = 'image') {
  const clean = String(mime || '').split(';')[0].trim().toLowerCase();
  if (MIME_TO_EXT[clean]) return MIME_TO_EXT[clean];
  const urlExt = path.extname(String(fallbackUrl || '').split('?')[0]).toLowerCase();
  if (EXT_TO_MIME[urlExt]) return urlExt;
  return expect === 'video' ? '.mp4' : '.webp';
}

function sniffMime(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return '';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47) return 'image/png';
  if (buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) return 'image/jpeg';
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  if (buf.subarray(0, 4).toString('ascii') === 'GIF8') return 'image/gif';
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WAVE') return 'audio/wav';
  if (buf.subarray(0, 4).toString('ascii') === '%PDF') return 'application/pdf';
  if (buf.subarray(0, 4).toString('ascii') === 'OggS') return 'audio/ogg';
  if (buf.subarray(0, 3).toString('ascii') === 'ID3' || (buf[0] === 0xFF && (buf[1] & 0xE0) === 0xE0)) return 'audio/mpeg';
  if (buf[0] === 0x1A && buf[1] === 0x45 && buf[2] === 0xDF && buf[3] === 0xA3) return 'video/webm';
  if (buf.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = buf.subarray(8, 12).toString('ascii').toLowerCase();
    if (brand.startsWith('qt')) return 'video/quicktime';
    if (brand === 'avif' || brand === 'avis') return 'image/avif';
    if (brand === 'heic' || brand === 'heix' || brand === 'mif1') return 'image/heic';
    if (brand === 'm4a ') return 'audio/mp4';
    return 'video/mp4';
  }
  return '';
}

function referenceKind(mime) {
  const m = String(mime || '').toLowerCase();
  if (m.startsWith('video/')) return 'video';
  if (m.startsWith('audio/')) return 'audio';
  if (m === 'application/pdf') return 'document';
  return 'image';
}

function mp4DurationSeconds(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 24) return null;
  function scan(start, end) {
    let pos = start;
    while (pos + 8 <= end) {
      let size = buf.readUInt32BE(pos);
      const type = buf.subarray(pos + 4, pos + 8).toString('ascii');
      let header = 8;
      if (size === 1) {
        if (pos + 16 > end) break;
        size = Number(buf.readBigUInt64BE(pos + 8));
        header = 16;
      } else if (size === 0) {
        size = end - pos;
      }
      if (!Number.isFinite(size) || size < header || pos + size > end) break;
      const bodyStart = pos + header;
      const bodyEnd = pos + size;
      if (type === 'moov') {
        const found = scan(bodyStart, bodyEnd);
        if (found != null) return found;
      } else if (type === 'mvhd') {
        if (bodyStart + 20 > bodyEnd) return null;
        const version = buf[bodyStart];
        if (version === 1) {
          if (bodyStart + 32 > bodyEnd) return null;
          const timescale = buf.readUInt32BE(bodyStart + 20);
          const duration = Number(buf.readBigUInt64BE(bodyStart + 24));
          return timescale > 0 ? duration / timescale : null;
        }
        const timescale = buf.readUInt32BE(bodyStart + 12);
        const duration = buf.readUInt32BE(bodyStart + 16);
        return timescale > 0 ? duration / timescale : null;
      }
      pos = bodyEnd;
    }
    return null;
  }
  try { return scan(0, buf.length); } catch { return null; }
}

function describeKinds(kinds) {
  const labels = { image: '图片', video: '视频', audio: '音频', document: '文档' };
  const counts = {};
  for (const k of kinds) counts[k] = (counts[k] || 0) + 1;
  return Object.entries(counts).map(([k, n]) => `${n} 个${labels[k] || '素材'}`).join('、');
}

function referenceLegend(kinds) {
  const labels = { image: '图', video: '视频', audio: '音频', document: '文件' };
  const seen = {};
  return kinds.map(k => {
    seen[k] = (seen[k] || 0) + 1;
    return `[${labels[k] || '素材'}${seen[k]}]`;
  }).join('、');
}

function buildVideoPrompt({ prompt, duration, size, aspectRatio, resolution, extra, refKinds = [] }) {
  const userPrompt = String(prompt || '').trim();
  if (!userPrompt) throw new Error('请输入视频画面描述');
  const ar = String(aspectRatio || '').trim().toLowerCase();
  const sz = String(size || '').trim().toLowerCase();
  const dur = Number(duration) || 6;
  const hasRef = refKinds.length > 0;
  let referenceInstruction = '';
  if (hasRef) {
    if (refKinds.some(k => k !== 'image')) {
      referenceInstruction = `基于我本次上传的参考素材（${describeKinds(refKinds)}）生成视频（${referenceLegend(refKinds)}；只使用本次上传的这些附件，严禁使用历史素材；各附件的用途以下面的描述为准）`;
    } else if (refKinds.length > 1 && /(?:\[图\d+\]|@图|图\s*\d+|第[一二三四五六七八九十\d]+张)/.test(userPrompt)) {
      referenceInstruction = `基于我本次上传的 ${refKinds.length} 张参考图片生成视频（${referenceLegend(refKinds)}；各图片的用途以下面的描述为准，未说明时以第一张作为主要起始画面；严禁使用历史图片或其他图像）`;
    } else if (refKinds.length > 1) {
      referenceInstruction = `基于我本次上传的 ${refKinds.length} 张参考图片生成视频（以第一张作为主要起始画面，其余图片作为主体、场景与风格参考，严禁使用历史图片或其他图像）`;
    } else {
      referenceInstruction = '基于我本次上传的参考图片附件作为第一帧参考图（严禁使用历史图片或任何其他图像，必须严格以我当前刚刚上传并附带在此处的这张图片为起始帧）';
    }
  }
  const genWord = refKinds.every(k => k === 'image') ? '图生视频' : '视频';
  const verticalKeys = ['9:16', '9/16', 'portrait', '竖屏', '720x1280', '1080x1920'];
  const landscapeKeys = ['16:9', '16/9', 'landscape', '横屏', '1280x720', '1920x1080'];
  const squareKeys = ['1:1', 'square', '方形', '1024x1024'];
  const isVertical = verticalKeys.some(k => ar.includes(k) || sz.includes(k));
  const isLandscape = landscapeKeys.some(k => ar.includes(k) || sz.includes(k));
  const isSquare = squareKeys.some(k => ar.includes(k) || sz.includes(k));

  const parts = [];
  if (isVertical) {
    parts.push(hasRef
      ? `${referenceInstruction}：生成一个严格9:16竖屏手机满屏的动态${genWord}（9:16 vertical portrait video，720x1280，高大于宽的手机全屏竖版画面，严禁生成横屏或黑边，时长严格为 ${dur} 秒）：${userPrompt}`
      : `全新文生视频创作（纯文本全新生成，严禁参考任何历史图片或上下文）：生成一个严格9:16竖屏手机满屏视频（9:16 vertical portrait video，720x1280，高大于宽的手机全屏竖版画面，严禁生成横屏或带有左右黑边，保持垂直构图，时长严格为 ${dur} 秒）：${userPrompt}`);
  } else if (isLandscape) {
    parts.push(hasRef
      ? `${referenceInstruction}：生成一个16:9宽屏横屏${genWord}（16:9 widescreen landscape video，时长严格为 ${dur} 秒）：${userPrompt}`
      : `全新文生视频创作（纯文本全新生成，严禁参考任何历史图片或上下文）：生成一个16:9横屏宽屏视频（16:9 widescreen landscape video，时长严格为 ${dur} 秒）：${userPrompt}`);
  } else if (isSquare) {
    parts.push(hasRef
      ? `${referenceInstruction}：生成一个1:1方形画幅${genWord}（1:1 square video，时长严格为 ${dur} 秒）：${userPrompt}`
      : `全新文生视频创作（纯文本全新生成，严禁参考任何历史图片或上下文）：生成一个1:1方形画幅视频（1:1 square video，时长严格为 ${dur} 秒）：${userPrompt}`);
  } else {
    parts.push(hasRef
      ? `${referenceInstruction}：生成动态${genWord}（时长严格为 ${dur} 秒）：${userPrompt}`
      : `全新文生视频创作（纯文本全新生成，严禁参考任何历史图片或上下文）：生成一个视频（时长严格为 ${dur} 秒）：${userPrompt}`);
  }
  if (resolution) parts.push(`画质规格：${String(resolution).trim()}`);
  if (extra) parts.push(String(extra).trim().slice(0, 500));
  return parts.join('，');
}

function buildImagePrompt({ prompt, size, aspectRatio, extra, refKinds = [] }) {
  const userPrompt = String(prompt || '').trim();
  if (!userPrompt) throw new Error('请输入图片描述');
  const ratio = String(aspectRatio || size || '').trim();
  const hasRef = refKinds.length > 0;
  const parts = [];
  if (hasRef) {
    parts.push(`基于我本次上传的 ${refKinds.length} 个参考素材（严禁参考历史图片）生成高质量图片${ratio ? `（画幅 ${ratio}）` : ''}：${userPrompt}`);
  } else {
    parts.push(`全新文生图创作（严禁参考任何历史图片或上下文），直接生成一张高质量图片${ratio ? `（画幅 ${ratio}）` : ''}：${userPrompt}`);
  }
  if (extra) parts.push(String(extra).trim().slice(0, 500));
  return parts.join('，');
}

/**
 * Resolve mixed reference inputs (local paths or data URLs) into disk files
 * under tempDir (if data URLs) plus SHA-256 hashes & kinds.
 */
function prepareReferenceFiles(rawRefs, { tempRoot } = {}) {
  const list = Array.isArray(rawRefs) ? rawRefs.filter(Boolean) : [];
  if (!list.length) return { paths: [], hashes: [], kinds: [], tempDir: '' };
  if (list.length > MAX_ATTACHMENTS) throw new Error(`参考素材最多支持 ${MAX_ATTACHMENTS} 个`);

  let totalBytes = 0;
  let tempDir = '';
  const paths = [];
  const hashes = [];
  const kinds = [];

  try {
    for (let i = 0; i < list.length; i++) {
      const entry = list[i];
      const value = typeof entry === 'string' ? entry.trim() : String(entry?.path || entry?.url || '').trim();
      const declaredMime = typeof entry === 'object' && entry?.mime ? String(entry.mime).trim().toLowerCase() : '';
      if (!value) continue;

      let buf;
      let filePath = '';
      let mime = declaredMime;

      if (/^data:([^;,]+);base64,/i.test(value)) {
        const match = /^data:([^;,]+);base64,(.+)$/is.exec(value);
        if (!match) throw new Error(`第 ${i + 1} 个参考素材 Data URL 无效`);
        mime = mime || match[1].trim().toLowerCase();
        buf = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
      } else if (/^https?:\/\//i.test(value)) {
        throw new Error(`第 ${i + 1} 个参考素材请传本地路径或 Data URL（暂不支持直接远程 URL 拉取）`);
      } else {
        const resolved = path.resolve(value);
        if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
          throw new Error(`第 ${i + 1} 个参考素材不存在：${resolved}`);
        }
        buf = fs.readFileSync(resolved);
        filePath = resolved;
        mime = mime || mimeForExt(resolved);
      }

      if (!buf.length) throw new Error(`第 ${i + 1} 个参考素材为空文件`);
      if (buf.length > MAX_SINGLE_BYTES) throw new Error(`第 ${i + 1} 个参考素材超过 40 MB 上限`);
      totalBytes += buf.length;
      if (totalBytes > MAX_TOTAL_BYTES) throw new Error('参考素材总大小超过 100 MB 上限');

      const sniffed = sniffMime(buf);
      mime = sniffed || mime;
      if (!mime || !/^(image|video|audio)\/|application\/pdf/.test(mime)) {
        throw new Error(`第 ${i + 1} 个参考素材格式不受支持（仅支持图片/视频/音频/PDF）`);
      }

      if (mime === 'video/mp4' || mime === 'video/quicktime') {
        const sec = mp4DurationSeconds(buf);
        if (sec != null && sec > MAX_VIDEO_DURATION_SEC + 0.5) {
          throw new Error(`第 ${i + 1} 个参考视频时长 ${Math.round(sec)}s 超过 ${MAX_VIDEO_DURATION_SEC}s 上限`);
        }
      }

      if (!filePath) {
        if (!tempDir) {
          const base = tempRoot || path.join(process.cwd(), 'tmp-refs');
          fs.mkdirSync(base, { recursive: true });
          tempDir = path.join(base, `ref-${Date.now()}-${randomUUID().slice(0, 8)}`);
          fs.mkdirSync(tempDir, { recursive: true });
        }
        const ext = extForMime(mime, '', referenceKind(mime));
        filePath = path.join(tempDir, `reference_${i + 1}${ext}`);
        fs.writeFileSync(filePath, buf);
      }

      paths.push(filePath);
      hashes.push(createHash('sha256').update(buf).digest('hex'));
      kinds.push(referenceKind(mime));
    }
    return { paths, hashes, kinds, tempDir };
  } catch (err) {
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
    throw err;
  }
}

function cleanupTempDir(tempDir) {
  if (!tempDir) return;
  try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch {}
}

function mediaStatusPending(text) {
  const s = String(text || '');
  if (/(?:未|没(?:有)?|无法|不能|未能)[^。！？!?\n]{0,16}(?:生成|制作|提供|完成)|(?:生成|制作|渲染|处理)[^。！？!?\n]{0,12}(?:失败|未成功)|\b(?:not|never|hasn['’]t|wasn['’]t|isn['’]t)\s+(?:(?:be|been|successfully)\s+){0,3}(?:generated|created|completed|ready)|\b(?:no|without)\s+(?:video|clip|image|picture|animation)\b[^.\n]{0,60}\b(?:generated|created|ready)|\b(?:failed|cannot|can['’]t|could not|couldn['’]t|unable to)\b[^.\n]{0,60}\b(?:generat(?:e|ed|ing)|creat(?:e|ed|ing)|render|provide|video|image)\b|\b(?:video|image|render|upload)\b[^.\n]{0,32}\bfailed\b/i.test(s)) {
    return false;
  }
  return /\.(?:webp|png|jpe?g|mp4|webm)|imagine_media|deliverable|generated\s+.*image|verified\s+generated|artifact|^(?:已(?:经)?(?:成功)?生成|生成好了|生成完毕|已完成|做好了)(?:[，。！\s]|$)|(?:视频|影片|短片|图片|图像)[^。！？!?\n]{0,40}(?:已(?:经)?(?:成功)?生成|生成(?:成功|好了|完毕|完成)|已(?:经)?完成|做好了)|(?:已(?:经)?(?:成功)?生成|生成好了|生成完毕|已完成|做好了)[^。！？!?\n]{0,32}(?:视频|影片|短片|图片|图像)|\b(?:video|clip|image|picture|animation)\b[^.\n]{0,60}\b(?:generated|created|rendered|completed|ready)\b|\b(?:generated|created|rendered|completed)\b[^.\n]{0,32}\b(?:video|clip|image|picture|animation)\b/i.test(s);
}

function mediaRefusalText(text, expect = 'video') {
  if (!text) return '';
  const patterns = expect === 'video'
    ? [
        /^(?:没生成成|视频没生成成功|视频未生成成功|视频生成失败)[^\n]{0,240}(?:国家|地区|country|region)[^\n]{0,160}(?:不支持|不可用|无法|not available|unavailable|not supported)/i,
        /^(?:could not|couldn't|cannot|can't|unable to)[^\n]{0,120}video[^\n]{0,160}(?:country|region|not available|unavailable|not supported)/i,
        /^(?:视频没生成成功|视频未生成成功|视频生成失败|无法生成视频)/i
      ]
    : [
        /^(?:图片没生成成功|图片未生成成功|图片生成失败|无法生成图片)/i,
        /^(?:could not|couldn't|cannot|can't|unable to)[^\n]{0,120}image/i
      ];
  const lines = String(text).split(/\r?\n/).reverse();
  for (const line of lines) {
    const clean = line.replace(/\s+/g, ' ').trim().slice(0, 240);
    if (clean && patterns.some(p => p.test(clean))) return clean;
  }
  return '';
}

async function scrollChatToBottom(contents) {
  if (!contents || contents.isDestroyed()) return;
  try {
    await contents.executeJavaScript(`(() => {
      const els = [...document.querySelectorAll('*')].filter(e => {
        const s = getComputedStyle(e);
        return (s.overflowY === 'auto' || s.overflowY === 'scroll') && e.scrollHeight > e.clientHeight + 100;
      }).sort((a, b) => b.scrollHeight - a.scrollHeight);
      if (els[0]) els[0].scrollTop = els[0].scrollHeight;
      const se = document.scrollingElement || document.body;
      if (se) se.scrollTop = se.scrollHeight;
      return true;
    })()`);
  } catch {}
}

async function mediaSnapshot(contents) {
  return contents.executeJavaScript(`(() => {
    const list = [];
    const seen = new Set();
    const userSel = 'form, [class*="chat-user-bubble"], [class*="group/msg"], [data-message-role="user"]';
    function addEl(el, tid) {
      if (!el || seen.has(el)) return;
      seen.add(el);
      if (el.closest(userSel)) return;
      const v = el.tagName === 'VIDEO' ? el : el.querySelector('video');
      const img = el.tagName === 'IMG' ? el : el.querySelector('img');
      const isVid = (tid || '').toLowerCase().includes('video') || Boolean(v);
      const primary = isVid ? (v || img) : (img || v);
      const src = primary ? (primary.currentSrc || primary.src || '') : '';
      const vSrc = v ? (v.currentSrc || v.src || (v.querySelector('source')?.src || '')) : '';
      const iSrc = img ? (img.currentSrc || img.src || '') : '';
      const key = vSrc || src || iSrc;
      if (key && !seen.has(key)) {
        seen.add(key);
        list.push({
          tid: tid || el.getAttribute('data-testid') || (isVid ? 'video' : 'image'),
          hasVideo: Boolean(v),
          hasImg: Boolean(img),
          src: src || vSrc || iSrc,
          vSrc,
          iSrc,
          w: primary ? (primary.videoWidth || primary.naturalWidth || 0) : 0,
          h: primary ? (primary.videoHeight || primary.naturalHeight || 0) : 0
        });
      }
    }
    document.querySelectorAll('[data-testid^="hatch-chat-attachment-presentation-"]').forEach(a => addEl(a, a.getAttribute('data-testid')));
    document.querySelectorAll('div[class*="hatch-agent-bubble-bg"] video, div[class*="hatch-agent-bubble-bg"] img, [data-message-role="assistant"] video, [data-message-role="assistant"] img, [data-muse-media] video, [data-muse-media] img').forEach(m => {
      const s = m.currentSrc || m.src || (m.tagName === 'VIDEO' ? (m.querySelector('source')?.src || '') : '');
      if (s && !/avatar|emoji|favicon/i.test(s)) addEl(m.parentElement || m, 'agent-media');
    });
    const bubbles = [...document.querySelectorAll('div[class*="hatch-chat-groupable-bubble"], [data-message-role="assistant"]')]
      .filter(b => /hatch-agent-bubble-bg/.test(b.className || '') || b.getAttribute('data-message-role') === 'assistant');
    const lastAgentText = bubbles.length ? (bubbles[bubbles.length - 1].innerText || '').trim().slice(0, 4000) : '';
    const hasStop = Boolean(
      document.querySelector('[data-testid="hatch-composer-stop-button"]') ||
      document.querySelector('button[aria-label*="Stop" i]') ||
      document.querySelector('button[aria-label*="停止"]')
    );
    return {
      attachments: list,
      agentCount: bubbles.length,
      lastAgentText,
      hasStop,
      url: location.href || '',
      pathname: location.pathname || ''
    };
  })()`);
}

function collectSources(attachments) {
  const out = new Set();
  for (const a of attachments || []) {
    for (const k of ['src', 'vSrc', 'iSrc']) if (a?.[k]) out.add(a[k]);
  }
  return out;
}

function pickMatchingAttachment(attachments, { expect = 'video', baselineSources = new Set() } = {}) {
  const matching = [];
  for (const a of attachments || []) {
    const tid = String(a.tid || '').toLowerCase();
    const hasVideo = Boolean(a.hasVideo);
    const src = String(a.src || '');
    const vSrc = String(a.vSrc || '');
    const isVideoExt = /\.(mp4|webm|mov)(\?|$)/i.test(src);
    if (expect === 'video') {
      // Never accept a static cover <img> when expecting a video.
      if (hasVideo || Boolean(vSrc) || isVideoExt) {
        const checkSrc = vSrc || (isVideoExt ? src : '');
        if (checkSrc && !baselineSources.has(checkSrc)) {
          matching.push({ ...a, selectedSrc: checkSrc });
        }
      }
    } else {
      const isImg = tid.includes('image') || (!hasVideo && !isVideoExt);
      if (isImg && src && !baselineSources.has(src)) {
        matching.push({ ...a, selectedSrc: src });
      }
    }
  }
  return matching.length ? matching[matching.length - 1] : null;
}

async function fetchMediaBytesFromPage(contents, src) {
  // Prefer Electron session.fetch for http(s) URLs (streams natively in main process with account cookies, zero renderer b64 overhead).
  if (/^https?:\/\//i.test(src) && contents.session && typeof contents.session.fetch === 'function') {
    try {
      const res = await contents.session.fetch(src);
      if (res.ok) {
        const ab = await res.arrayBuffer();
        const buf = Buffer.from(ab);
        if (buf.length > 0) {
          return { buffer: buf, mime: res.headers.get('content-type') || '', via: 'session-fetch' };
        }
      }
    } catch {}
  }
  // Fallback / primary for blob: and data: URLs inside page context using native FileReader.
  const info = await contents.executeJavaScript(`(async (src) => {
    try {
      const r = await fetch(src);
      if (!r.ok) return { ok: false, err: 'media-http-' + r.status };
      const blob = await r.blob();
      const dataUrl = await new Promise((resolve, reject) => {
        const fr = new FileReader();
        fr.onload = () => resolve(String(fr.result || ''));
        fr.onerror = () => reject(new Error('FileReader failed'));
        fr.readAsDataURL(blob);
      });
      const comma = dataUrl.indexOf(',');
      return { ok: true, mime: blob.type || '', size: blob.size, b64: comma >= 0 ? dataUrl.slice(comma + 1) : '' };
    } catch (e) {
      return { ok: false, err: String(e) };
    }
  })(${JSON.stringify(src)})`);
  if (!info?.ok || !info.b64) throw new Error(info?.err || '未能从网页读取媒体内容');
  return { buffer: Buffer.from(info.b64, 'base64'), mime: info.mime || '', via: 'page-blob' };
}

async function downloadButtonFallback(contents, src, mediaDir, timeoutMs = 45000) {
  const ses = contents.session;
  if (!ses) return null;
  let savePath = '';
  let resolved = false;
  return new Promise(resolve => {
    let timer;
    const finish = val => {
      if (resolved) return;
      resolved = true;
      clearTimeout(timer);
      ses.removeListener('will-download', onDownload);
      resolve(val);
    };
    const onDownload = (_event, item) => {
      const suggested = item.getFilename() || `muse-${Date.now()}.bin`;
      const ext = path.extname(suggested).toLowerCase() || '.bin';
      const name = `${randomUUID().replace(/-/g, '')}${ext}`;
      savePath = path.join(mediaDir, name);
      fs.mkdirSync(mediaDir, { recursive: true });
      item.setSavePath(savePath);
      item.once('done', (_e, state) => {
        if (state === 'completed' && fs.existsSync(savePath) && fs.statSync(savePath).size > 0) {
          finish({ path: savePath, filename: name, mime: item.getMimeType() || '', via: 'download' });
        } else {
          try { if (savePath && fs.existsSync(savePath)) fs.unlinkSync(savePath); } catch {}
          finish(null);
        }
      });
    };
    ses.on('will-download', onDownload);
    timer = setTimeout(() => finish(null), timeoutMs);
    contents.executeJavaScript(`((src) => {
      const media = [...document.querySelectorAll('img,video')].find(m => (m.currentSrc || m.src || '') === src || (m.querySelector?.('source')?.src || '') === src);
      let node = media && (media.closest('[data-testid^="hatch-chat-attachment-presentation-"]') || media.parentElement);
      if (!node) return 'none';
      node = node.closest('[class*="group/widget-presentation"]') || node;
      const b = [...node.querySelectorAll('button,[role=button]')].find(x => /下载|保存|download/i.test((x.getAttribute('aria-label') || '') + ' ' + (x.innerText || '')));
      if (!b) return 'none';
      b.click();
      return 'ok';
    })(${JSON.stringify(src)})`).then(clicked => {
      if (clicked !== 'ok') finish(null);
    }).catch(() => finish(null));
  });
}

async function extractMediaFromPage(contents, { attachment, expect = 'video', mediaDir, uploadHashes = new Set() }) {
  const src = attachment?.selectedSrc || attachment?.vSrc || attachment?.src || '';
  if (!src) throw new Error('媒体地址为空');
  fs.mkdirSync(mediaDir, { recursive: true });

  let buf = null;
  let mime = '';
  let via = '';
  let downloadedFile = '';

  try {
    const fetched = await fetchMediaBytesFromPage(contents, src);
    buf = fetched.buffer;
    mime = fetched.mime;
    via = fetched.via;
  } catch {
    const dl = await downloadButtonFallback(contents, src, mediaDir);
    if (dl) {
      downloadedFile = dl.path;
      buf = fs.readFileSync(dl.path);
      mime = dl.mime;
      via = dl.via;
    }
  }

  if (!buf || !buf.length) throw new Error('未能提取生成媒体字节');

  const sha = createHash('sha256').update(buf).digest('hex');
  if (uploadHashes.has(sha)) {
    if (downloadedFile) try { fs.unlinkSync(downloadedFile); } catch {}
    return { isUploadedRef: true, sha };
  }

  const sniffed = sniffMime(buf);
  const finalMime = sniffed || String(mime || '').split(';')[0].trim().toLowerCase() || (expect === 'video' ? 'video/mp4' : 'image/webp');
  const ext = extForMime(finalMime, src, expect);
  const kind = ['.mp4', '.webm', '.mov'].includes(ext) ? 'video' : 'image';

  if (expect === 'video' && kind !== 'video') {
    if (downloadedFile) try { fs.unlinkSync(downloadedFile); } catch {}
    throw new Error(`期望生成视频，但提取成品类型为图片 (${ext})，拒绝以图片冒充视频交付`);
  }

  const filename = `${randomUUID().replace(/-/g, '')}${ext}`;
  const dest = path.join(mediaDir, filename);
  if (downloadedFile) {
    fs.renameSync(downloadedFile, dest);
  } else {
    const tmp = `${dest}.tmp`;
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, dest);
  }

  return {
    isUploadedRef: false,
    filename,
    path: dest,
    bytes: buf.length,
    mime: finalMime,
    ext,
    kind,
    w: attachment?.w || 0,
    h: attachment?.h || 0,
    via,
    sha
  };
}

function isSafeMediaFilename(name) {
  return typeof name === 'string' && /^[a-zA-Z0-9._-]{1,120}$/.test(name) && !name.includes('..');
}

function serveMediaFile(req, res, mediaDir, filename) {
  if (!isSafeMediaFilename(filename)) {
    res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: '无效的媒体文件名' }));
    return;
  }
  const fullPath = path.join(mediaDir, filename);
  if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: '媒体文件不存在' }));
    return;
  }
  const stat = fs.statSync(fullPath);
  const mime = mimeForExt(fullPath) || 'application/octet-stream';
  const range = req.headers.range;
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/i.exec(String(range).trim());
    if (!m) {
      res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
      res.end();
      return;
    }
    const start = m[1] ? Number(m[1]) : Math.max(0, stat.size - Number(m[2] || 0));
    const end = m[2] ? Math.min(stat.size - 1, Number(m[2])) : stat.size - 1;
    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start < 0 || end >= stat.size) {
      res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
      res.end();
      return;
    }
    res.writeHead(206, {
      'Content-Type': mime,
      'Content-Length': String(end - start + 1),
      'Content-Range': `bytes ${start}-${end}/${stat.size}`,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'private, max-age=3600',
      'X-Content-Type-Options': 'nosniff'
    });
    fs.createReadStream(fullPath, { start, end }).pipe(res);
    return;
  }
  res.writeHead(200, {
    'Content-Type': mime,
    'Content-Length': String(stat.size),
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, max-age=3600',
    'X-Content-Type-Options': 'nosniff'
  });
  fs.createReadStream(fullPath).pipe(res);
}

function listGeneratedMedia(mediaDir, tasks = [], limit = 60) {
  const byFile = new Map();
  for (const t of tasks) {
    if (t.mediaResult?.filename) {
      byFile.set(t.mediaResult.filename, {
        filename: t.mediaResult.filename,
        path: t.mediaResult.path || path.join(mediaDir, t.mediaResult.filename),
        kind: t.mediaResult.kind || (t.kind === 'video' ? 'video' : 'image'),
        mime: t.mediaResult.mime || mimeForExt(t.mediaResult.filename),
        bytes: t.mediaResult.bytes || 0,
        w: t.mediaResult.w || 0,
        h: t.mediaResult.h || 0,
        taskId: t.id,
        accountId: t.accountId,
        title: t.title,
        prompt: t.prompt,
        source: t.source || 'local',
        createdAt: t.completedAt || t.updatedAt || t.createdAt
      });
    }
  }
  if (fs.existsSync(mediaDir)) {
    for (const entry of fs.readdirSync(mediaDir, { withFileTypes: true })) {
      if (!entry.isFile() || entry.name.endsWith('.tmp')) continue;
      const mime = mimeForExt(entry.name);
      if (!mime) continue;
      const fullPath = path.join(mediaDir, entry.name);
      const stat = fs.statSync(fullPath);
      const existing = byFile.get(entry.name);
      if (existing) {
        existing.bytes = existing.bytes || stat.size;
        existing.exists = true;
      } else {
        byFile.set(entry.name, {
          filename: entry.name,
          path: fullPath,
          kind: mime.startsWith('video/') ? 'video' : 'image',
          mime,
          bytes: stat.size,
          w: 0,
          h: 0,
          taskId: '',
          accountId: '',
          title: entry.name,
          prompt: '',
          source: 'local',
          createdAt: stat.mtime.toISOString(),
          exists: true
        });
      }
    }
  }
  return [...byFile.values()]
    .filter(item => fs.existsSync(item.path))
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
    .slice(0, limit);
}

module.exports = {
  MAX_ATTACHMENTS,
  MAX_SINGLE_BYTES,
  MAX_TOTAL_BYTES,
  MAX_VIDEO_DURATION_SEC,
  mimeForExt,
  extForMime,
  sniffMime,
  referenceKind,
  mp4DurationSeconds,
  buildVideoPrompt,
  buildImagePrompt,
  prepareReferenceFiles,
  cleanupTempDir,
  mediaStatusPending,
  mediaRefusalText,
  scrollChatToBottom,
  mediaSnapshot,
  collectSources,
  pickMatchingAttachment,
  extractMediaFromPage,
  isSafeMediaFilename,
  serveMediaFile,
  listGeneratedMedia
};
