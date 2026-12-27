'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const pkg = require('../package.json');
const project = path.resolve(__dirname, '..');
const output = path.resolve(project, process.env.MUSE_GREEN_OUTPUT || pkg.build.directories.output);
const name = 'Muse-AI-Manager-' + pkg.version;
const zip = path.join(output, name + '-Windows-x64.zip');
const runtime = path.dirname(require('electron'));
if (process.platform !== 'win32' || process.arch !== 'x64' ||
    fs.readFileSync(path.join(runtime, 'version'), 'utf8').trim() !== pkg.devDependencies.electron) {
  throw Error('请在 Windows x64 上执行 npm ci 安装指定版本的 Electron');
}
fs.mkdirSync(output, {recursive:true});
const stage = fs.mkdtempSync(path.join(output, '.tmp-green-'));
const root = path.join(stage, name);
const app = path.join(root, 'resources', 'app');
try {
  // Use the stock runtime with an unpacked app, as in the 1.5.10 ZIP.
  fs.cpSync(runtime, root, {recursive:true,filter:file=>file!==path.join(runtime,'resources')});
  fs.renameSync(path.join(root, 'electron.exe'), path.join(root, 'Muse-AI-Manager.exe'));
  fs.mkdirSync(app, {recursive:true});
  for (const file of ['src','assets','bridge','relay','package.json','README.md','LICENSE']) {
    fs.cpSync(path.join(project,file), path.join(app,file), {recursive:true});
  }
  for (const file of ['START-HERE.txt','Start-Muse-Manager-With-Token.cmd','claim-git.json']) {
    fs.copyFileSync(path.join(__dirname,'green',file), path.join(root,file));
  }
  const archive = path.join(stage, path.basename(zip));
  execFileSync('tar.exe', ['-a','-cf',archive,'-C',stage,name], {stdio:'inherit'});
  fs.renameSync(archive,zip);
  console.log(zip);
} finally {
  fs.rmSync(stage,{recursive:true,force:true});
}
