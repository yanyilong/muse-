'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { UUID } = require('../relay/claim-notice');
const { atomicWrite } = require('./store');

const key = value => {
  if (typeof value !== 'string' || !UUID.test(value)) throw Error('记录编号不正确');
  return value;
};
const sha = s => typeof s === 'string' && /^[a-f0-9]{40}$/i.test(s);

// Only available to the trusted desktop renderer. Never expose drafts or
// personal review decisions through the local API, MCP or team repository.
function createDesk(root, encryption, store) {
  const folder = path.join(root,'workbench');
  const indexFile = path.join(folder,'index.bin');
  const draftFile = id => path.join(folder,'drafts',key(id)+'.bin');
  const recordFile = id => path.join(folder,'artifacts',key(id)+'.bin');
  function encrypt(data) {
    if (!encryption.isEncryptionAvailable()) throw Error('系统加密不可用，未保存到本机');
    return encryption.encryptString(JSON.stringify(data));
  }
  function load(file) {
    try {
      return JSON.parse(encryption.decryptString(fs.readFileSync(file)));
    } catch { throw Error('无法读取本机受保护的工作台资料，原文件已保留'); }
  }
  let cache;
  function index() {
    if (!cache) {
      const data = fs.existsSync(indexFile) ? load(indexFile) : {records:[],decisions:[]};
      if (!Array.isArray(data?.records) || !Array.isArray(data?.decisions)) throw Error('本机成果索引异常，已保留原文件');
      cache = data;
    }
    return cache;
  }
  function save(next) {
    atomicWrite(indexFile,encrypt(next));
    cache = next;
  }
  function readDraft({id}) {
    const file=draftFile(id);
    if (!fs.existsSync(file)) return null;
    const value=load(file);
    if (value?.id!==id) throw Error('草稿归属异常，请核对');
    return value;
  }
  function saveDraft(data) {
    const {id,text,recipients,memberIds,roomUpdatedAt='',requestId}=data;
    const file=draftFile(id);
    if (data.clear===true) { fs.rmSync(file,{force:true}); return; }
    if (typeof text!=='string' || text.length>10000 || !Array.isArray(memberIds) || !memberIds.length || memberIds.length>12 ||
        !Array.isArray(recipients) || recipients.length>12 || typeof roomUpdatedAt!=='string' || roomUpdatedAt.length>48 ||
        new Set(recipients).size!==recipients.length || new Set(memberIds).size!==memberIds.length ||
        !memberIds.every(x=>key(x)) || recipients.some(x=>!memberIds.includes(x))) throw Error('草稿或收件人无效，未覆盖原草稿');
    const value={id,text,recipients,memberIds,roomUpdatedAt,...(requestId?{requestId:key(requestId)}:{})};
    atomicWrite(file,encrypt(value));
  }
  function decide({roundId}) {
    const current=index();
    if (!current.decisions.includes(key(roundId))) save({...current,decisions:[...current.decisions,roundId]});
    return {roundId};
  }
  function read({id}) {
    const meta=index().records.find(r=>r.id===key(id));
    if (!meta) throw Error('找不到这份已验收成果');
    const data=load(recordFile(id));
    if (data?.id!==id || data.sha!==meta.sha || typeof data.content!=='string') throw Error('验收原件与索引不一致');
    return {...meta,content:data.content,note:data.note||'',discussion:data.discussion||null};
  }
  // Re-read the selected revision on the main side. Only the repository
  // preview can supply content and metadata; the renderer cannot forge it.
  function linkDiscussion(roundId,taskIds) {
    if (!roundId && !taskIds?.length) return null;
    if (!key(roundId) || !Array.isArray(taskIds) || !taskIds.length || taskIds.length>12 || new Set(taskIds).size!==taskIds.length)
      throw Error('请选择同一轮的有效意见');
    const selected=taskIds.map(id=>store.tasks().find(t=>t.id===key(id)) || store.archivedTask(id));
    const source=selected[0];
    if (selected.some(t=>!t || !t.chatRoomId || t.source!=='manager-chat' || t.chatRoundId!==roundId ||
        t.chatRoomId!==source?.chatRoomId || t.prompt!==source?.prompt || t.status!=='completed' || !t.result)) {
      throw Error('引用与原轮不一致，请重新选择意见');
    }
    return {roundId,roomId:source.chatRoomId,roomName:source.chatRoomName,prompt:source.prompt,
      replies:selected.map(t=>({taskId:t.id,member:t.chatMemberName||'原成员',text:t.result}))};
  }
  async function accept({file,artifact,sha:expected,ref,roundId,taskIds,note=''}, getBoard) {
    if (typeof note!=='string' || note.length>1000) throw Error('本机验收备注最多 1000 字');
    if (!sha(expected) || !sha(ref)) throw Error('请先打开当前版本的交付原件');
    const board=getBoard();
    const snapshot=await board.read({force:true});
    const card=snapshot.cards.find(c=>c.file===file);
    if (!card || !sha(card.cardSha) || snapshot.ref!==ref || snapshot.stale || !card.delivery?.files?.includes(artifact))
      throw Error('任务已更新或暂时无法验证，请刷新后核对原件');
    const original=await board.preview({file,artifact,ref});
    const latest=await board.read({cachedOnly:true});
    if (board!==getBoard() || latest.ref!==ref || original.sha!==expected || typeof original.content!=='string')
      throw Error('交付文件的版本已变化，请重新核对');
    const current=index();
    const found=current.records.find(r=>r.file===file && r.artifact===artifact && r.sha===expected && r.cardSha===card.cardSha);
    if (found) { read(found); return found; }
    const record={id:randomUUID(),file,artifact,sha:expected,ref,cardSha:card.cardSha,title:card.title,member:card.member,
      cat:card.cat,savedAt:new Date().toISOString()};
    const discussion=linkDiscussion(roundId,taskIds);
    atomicWrite(recordFile(record.id),encrypt({id:record.id,sha:expected,content:original.content,note:note.trim(),discussion}));
    save({...current,records:[record,...current.records]});
    return record;
  }
  return {readDraft,saveDraft,read,accept,decide,list:()=>structuredClone(index())};
}

module.exports={createDesk};
