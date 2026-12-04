import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { MediaAssetRegistry, syncTaskMediaToProject, detectMediaExt } from '../lib/media-store.js';

test('MediaAssetRegistry registers, resolves, and syncs generated mp4 video to project directory', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-muse-media-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const managerMediaDir = path.join(root, 'manager-media');
  const projectDir = path.join(root, 'my-project');
  await fs.mkdir(managerMediaDir, { recursive: true });
  await fs.mkdir(projectDir, { recursive: true });

  // Valid minimal MP4 ftyp header
  const mp4Bytes = Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6F, 0x6D, 0x00, 0x00, 0x02, 0x00]);
  assert.equal(detectMediaExt(mp4Bytes), '.mp4');
  const sourceFile = path.join(managerMediaDir, 'clip-abc.mp4');
  await fs.writeFile(sourceFile, mp4Bytes);

  const registry = new MediaAssetRegistry(path.join(root, 'media-index.json'));
  const synced = await syncTaskMediaToProject({
    task: {
      id: '11111111-1111-4111-8111-111111111111',
      title: '霓虹雨夜航拍',
      kind: 'video',
      accountId: '22222222-2222-4222-8222-222222222222',
      mediaResult: { filename: 'clip-abc.mp4', path: sourceFile, kind: 'video', bytes: mp4Bytes.length }
    },
    cwd: projectDir,
    outputDir: 'generated-videos',
    registry
  });

  assert.equal(synced.kind, 'video');
  assert.equal(synced.mime, 'video/mp4');
  assert.match(synced.relativePath, /^generated-videos\/.*\.mp4$/);
  assert.match(synced.previewUrl, /^\/api\/dsh-muse-manager\/media\?id=/);

  const resolved = await registry.resolve(synced.id);
  assert.equal(resolved.mime, 'video/mp4');
  assert.equal(resolved.filePath, synced.projectPath);
  const recent = await registry.listRecent(10, 'video');
  assert.equal(recent.length, 1);
});
