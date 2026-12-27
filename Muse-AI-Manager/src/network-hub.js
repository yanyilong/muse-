'use strict';
window.museNetwork=(()=>{
  const get=id=>document.getElementById('hub-'+id);
  const dlg=document.getElementById('network-hub');
  let state, contacts=[], bridge=null, directJob=null, timer, busy=false, chat=false;
  let selected='', pollInFlight=false;
  const drafts=new Map(), history=[];
  const direct=()=>get('mode').value==='direct';
  const accounts=()=>state.accounts.filter(a=>a.platformId==='muse');
  const localAccount=id=>accounts().find(a=>a.id===id);
  const recipient=()=>get('recipient').value;
  const key=()=>get('mode').value+'/'+recipient();
  const feedback=(message='',error=false)=>{
    get('feedback').classList.toggle('hub-error',error);
    get('feedback').textContent=message;
  };
  function action(btn,handler){
    btn.type='button';
    btn.onclick=async()=>{
      if(busy||btn.disabled)return;
      busy=true;btn.disabled=true;feedback();
      get('prompt').disabled=true;
      get('recipient').disabled=get('mode').disabled=get('host').disabled=true;
      try{await handler();}
      catch(err){feedback(err.message,true);}
      finally{
        busy=false;btn.disabled=false;
        get('recipient').disabled=get('mode').disabled=get('host').disabled=false;
        availability();
      }
    };
  }
  function button(label,run,style='secondary'){
    const btn=el('button',style,label);action(btn,run);return btn;
  }
  function fill(select,list,current){
    select.replaceChildren(...list.map(({id,name})=>new Option(name,id)));
    if(!list.length)select.append(new Option('暂无可用账号',''));
    if(list.some(a=>a.id===current))select.value=current;
  }
  function renderContacts(){
    const hostId=get('host').value;
    const peers=accounts().filter(a=>a.id!==hostId);
    const box=get('peers');box.replaceChildren();
    let linked=0;
    if(!peers.length)box.append(el('p','hub-caption',hostId?'添加另一个 Muse 账号或选择外部邀请。':'请先在左侧添加 Muse 账号。'));
    for(const peer of peers){
      const record=contacts.find(r=>(r.a===hostId&&r.b===peer.id)||(r.a===peer.id&&r.b===hostId));
      const confirmed=record?.status==='confirmed';
      if(confirmed)linked++;
      const row=el('div','hub-peer'),info=el('div','hub-peer-info');
      const label=el('strong','',peer.name);
      const extra=confirmed?'已互联 · 手动确认':record?'已尝试打开 · 待确认':peer.confirmed?'已标记登录':'需核对登录';
      info.append(label,el('small',confirmed?'hub-linked':'',extra+(record?' · '+date(record.at):'')));
      const actions=el('div','hub-peer-actions');
      const open=button('打开邀请',async()=>{
        const url=get('link').value.trim();
        if(!url)throw Error('请先粘贴官方邀请链接');
        contacts=await call('network-open',{accountId:peer.id,hostId,url});
        renderContacts();
        feedback('请在「'+peer.name+'」窗口完成确认。');
      });
      open.classList.add('hub-invite');
      actions.append(open);
      if(hostId)actions.append(button(confirmed?'清除标记':'标记已互联',async()=>{
        contacts=await call('network-mark',{a:hostId,b:peer.id,confirmed:!confirmed});
        renderContacts();feedback(confirmed?'本机标记已清除':'已记录手动确认');
      },'text-button'));
      actions.append(button('对话',()=>{get('mode').value='local';switchTab(true,peer.id);},'text-button'));
      row.append(info,actions);box.append(row);
    }
    get('summary').textContent=hostId?linked+' / '+peers.length+' 已确认':peers.length+' 个账号';
    availability();
  }
  function renderHistory(){
    const id=recipient(),box=get('thread');
    const list=direct()?history.filter(j=>j.accountId===id):state.tasks.filter(t=>t.accountId===id&&t.source==='manager-chat'&&!t.chatRoomId);
    const rows=list.slice(-10);
    const fingerprint=JSON.stringify([key(),rows.map(r=>[r.id,r.status,r.message,r.result])]);
    if(box.lastView===fingerprint)return;
    box.lastView=fingerprint;box.replaceChildren();
    if(!rows.length)box.append(el('p','hub-caption',id?'这里显示该账号最近的快捷对话。':'请选择接收账号'));
    for(const r of rows){
      const pair=el('article','hub-pair');
      pair.append(el('div','hub-question',r.prompt),el('div','hub-answer',r.result||r.message||'等待回复'));
      if(r.result&&r.status!=='completed')pair.append(el('small','hub-caption',r.message));
      box.append(pair);
    }
    box.scrollTop=box.scrollHeight;
  }
  function availability(){
    if(!dlg.open)return;
    const id=recipient(), dest=get('recipient').selectedOptions[0]?.textContent||'';
    const waiting=!direct()&&state.tasks.some(t=>t.source==='manager-chat'&&!t.chatRoomId&&t.accountId===id&&
      ['pending','running','waiting_response','needs_attention','ready'].includes(t.status));
    const acc=localAccount(id);
    const reason=direct()?(directJob?'已有消息等待核对':''):
      !state.automation.allowSubmit?'请先在设置中开启网页发送':!acc?.confirmed?'请先在账号中标记登录':
      !acc.profile?.enabled?'已暂停接收任务':waiting?'请在执行记录中核对上条消息':'';
    const log=get('execution-log');
    if(log)log.disabled=busy||!acc;
    get('destination').textContent=id?(reason||'发给 '+dest):'';
    get('send').disabled=busy||!id||!!reason||!get('prompt').value.trim();
    get('prompt').disabled=!id||busy;
    get('check').hidden=!(direct()&&directJob&&directJob.accountId===id&&directJob.taskId&&directJob.paused);
    get('network').disabled=busy||!get('host').value;
    for(const b of dlg.querySelectorAll('.hub-invite'))b.disabled=busy||!get('link').value.trim();
  }
  function displayRecipient(){
    selected=key();
    get('prompt').value=drafts.get(selected)||'';
    renderHistory();availability();
  }
  function renderChat(id){
    const server=direct();
    get('connector').hidden=!server;
    get('auth').hidden=!!bridge;get('disconnect').hidden=!bridge;
    const help=get('help');
    help.textContent=server?'仅发送给所选叠号账号，不自动切号或改用网页重发。对话记录仅在本次连接中显示。':
      '通过本机网页发送，沿用账号工作要求。可查看回复或打开执行窗口处理授权。';
    if(!server){
      const log=button('执行记录',()=>window.openExecutionLog(recipient()),'text-button');
      log.id='hub-execution-log';
      help.append(log);
    }
    const list=server?(bridge?.accounts||[]).map(a=>({id:a.id,name:a.name+' · '+a.id.slice(-6)+(a.remaining!=null?' · 上次余 '+a.remaining+'%':'')})):accounts();
    fill(get('recipient'),list,id);
    displayRecipient();
  }
  function switchTab(toChat,id){
    chat=toChat;feedback();
    get('contacts').hidden=chat;get('chat').hidden=!chat;
    get('contacts-tab').setAttribute('aria-pressed',String(!chat));
    get('chat-tab').setAttribute('aria-pressed',String(chat));
    if(chat)renderChat(id||recipient()||state.activeId);
    else renderContacts();
  }
  const statusText={queued:'已排队',sending:'发送中',pending:'等待回复',streaming:'正在回复',
    waiting_approval:'请在叠号处理授权',error:'对话出错，请在叠号核对',needs_auth:'需要在叠号重新登录',done:'回复已结束'};
  async function poll(job){
    if(!bridge||directJob!==job||pollInFlight)return;
    clearTimeout(timer);pollInFlight=true;
    try{
      const r=await call('direct-check',{id:bridge.id,requestId:job.id});
      if(job!==directJob)return;
      job.result=r.content;job.message=statusText[r.status];
      if(r.done){
        job.status=r.status==='done'?'completed':'error';
        if(!job.result&&r.status==='done')job.message='已结束，未返回文字，请在叠号查看原会话。';
        directJob=null;
      }else if(Date.now()-job.started<180000){
        timer=setTimeout(()=>poll(job),2200);
      }else {job.paused=true;job.message='等待时间较长，可重新核对，不会重发。';}
    }catch(err){job.message=err.message;job.paused=true;}
    finally{pollInFlight=false;if(dlg.open&&chat){renderHistory();availability();}}
  }
  action(get('connect'),async()=>{
    const token=get('token').value.trim();get('token').value='';
    bridge=await call('direct-connect',{port:Number(get('port').value),token});
    renderChat();
    feedback(bridge.accounts.length?'已连接，请核对接收账号和编号。':'连接成功，叠号中没有已登录的 Muse 账号。');
  });
  action(get('disconnect'),async()=>{
    if(directJob&&!get('disconnect').dataset.ask){
      get('disconnect').dataset.ask='1';feedback('仍有未核对消息。再次点击将断开本次连接，叠号中的任务会继续。');return;
    }
    await call('direct-disconnect',bridge.id);
    delete get('disconnect').dataset.ask;
    clearTimeout(timer);bridge=directJob=null;history.length=0;
    for(const k of drafts.keys())if(k.startsWith('direct/'))drafts.delete(k);
    renderChat();
  });
  action(get('send'),async()=>{
    const prompt=get('prompt').value.trim(), accountId=recipient(), requestId=crypto.randomUUID();
    const draftKey=selected;
    if(direct()){
      const job={id:requestId,accountId,prompt,started:Date.now(),message:'提交中'};
      directJob=job;history.push(job);renderHistory();
      try{
        const reply=await call('direct-send',{id:bridge.id,requestId,accountId,prompt});
        job.taskId=reply.taskId;job.message='叠号已受理，正在核对回复';
        void poll(job);
      }catch(err){
        job.message=err.message;
        if(err.message.includes('未提交'))directJob=null;
        renderHistory();throw err;
      }
    }else{
      await call('manager-chat',{requestId,accountId,prompt});
      feedback('已排队，回复会显示在对话中。');
    }
    drafts.delete(draftKey);
    if(selected===draftKey)get('prompt').value='';
    renderHistory();
  });
  action(get('check'),async()=>{
    if(!directJob)return;
    directJob.paused=false;directJob.started=Date.now();
    await poll(directJob);
  });
  action(get('network'),()=>call('network-open',{accountId:get('host').value}));
  get('host').onchange=()=>{get('link').value='';renderContacts();feedback();};
  get('mode').onchange=()=>{feedback();renderChat(state.activeId);};
  get('recipient').onchange=()=>{feedback();displayRecipient();};
  get('link').oninput=availability;
  get('prompt').oninput=()=>{drafts.set(selected,get('prompt').value);availability();};
  get('contacts-tab').onclick=()=>{if(!busy)switchTab(false);};
  get('chat-tab').onclick=()=>{if(!busy)switchTab(true);};
  get('close').onclick=()=>dlg.close();
  dlg.addEventListener('close',()=>{
    get('token').value=get('link').value='';
    syncOverlay().catch(err=>toast(err.message,true));
  });
  async function open(localId){
    if(dlg.open)return;
    try{
      await call('overlay',true);
      contacts=await call('network-info');
      const list=accounts();
      const id=list.find(a=>a.name==='诸葛')?.id||state.activeId;
      fill(get('host'),[...list,{name:'外部邀请',id:''}],id);
      // A shortcut on an account must never silently select another recipient.
      if(localId && (busy || state.activeId!==localId || !localAccount(localId))) {
        throw Error('账号状态已变化或正在操作，请稍后重新打开快捷对话。');
      }
      if(localId)get('mode').value='local';
      dlg.showModal();switchTab(!!localId,localId);
    }catch(err){await syncOverlay().catch(()=>{});toast(err.message,true);}
  }
  function update(next){
    state=next;
    if(dlg.open&&chat){renderHistory();availability();}
  }
  return {open,update};
})();
