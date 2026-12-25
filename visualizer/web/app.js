import {icon} from './icons.js';
import {chip, makeHardware} from './hardware.js';
import {Execution, stages, names, esc, addr, short, dec, wide, prettyAsm, noteFor} from './model.js';

const $ = id => document.getElementById(id);
const all = selector => [...document.querySelectorAll(selector)];
const prefs = {speed:1, base:16, mode:'instruction', large:false, notes:true, machine:false, autoMemory:true, data:false};
try { Object.assign(prefs, JSON.parse(localStorage.getItem('y86-prefs') || '{}')); } catch {}
const savePrefs=()=>{try { localStorage.setItem('y86-prefs',JSON.stringify(prefs)); } catch {}};
let sim, programs=[], playing=false, timer, activeTab='memory', loadId=0, loading=true;
let toastTimeout, stoppedAt=null, lastLine, lastMem, lastFlow;
let anchor;
const pop=$('popover'), modal=$('modal');
const phaseMode=()=>prefs.mode==='phase';

all('[data-icon]').forEach(el=>{ el.outerHTML=icon(el.dataset.icon); });
$('stages').innerHTML=makeHardware()+stages.map(([name,en],i)=>`
  <button class="stage" data-phase="${i}" aria-pressed="false" title="查看${name}阶段">
    ${chip(i)}<span class="stage-name"><strong>${name}</strong><small>${en}</small></span>
    ${i<5?'<span class="wire"></span>':''}
  </button>`).join('');
const stageButtons = all('.stage');
function toast(msg) {
  clearTimeout(toastTimeout);
  $('toast').textContent=msg;
  $('toast').hidden=false;
  toastTimeout=setTimeout(()=>$('toast').hidden=true,3200);
}
function popup(node, html, style='') {
  if(anchor===node && pop.matches(':popover-open')) return pop.hidePopover();
  anchor?.setAttribute('aria-expanded','false');
  anchor=node; anchor.setAttribute('aria-expanded','true');
  pop.className=style;
  pop.innerHTML=html;
  pop.showPopover();
  const r=node.getBoundingClientRect(), pad=12;
  const x=r.left>innerWidth*.65?r.right-pop.offsetWidth:r.left;
  pop.style.left=Math.max(pad,Math.min(x,innerWidth-pop.offsetWidth-pad))+'px';
  pop.style.top=(innerHeight-r.bottom>pop.offsetHeight+pad || r.top<pop.offsetHeight+pad
    ?Math.min(r.bottom+8,innerHeight-pop.offsetHeight-pad):r.top-pop.offsetHeight-8)+'px';
}
pop.addEventListener('toggle',e=>{
  if(e.newState==='closed'){anchor?.setAttribute('aria-expanded','false');anchor=null;}
});
pop.addEventListener('click',e=>{if(e.target.closest('[data-dismiss]'))pop.hidePopover();});
document.addEventListener('pointerdown',e=>{
  if(anchor?.contains(e.target) && pop.matches(':popover-open')) {
    // Keep browser light-dismiss from reopening the same popover on click.
    const node=anchor;
    node.addEventListener('click',ev=>{ev.stopImmediatePropagation();pop.hidePopover();},{capture:true,once:true});
  }
});
window.addEventListener('resize',()=>{pop.hidePopover(); if(sim) {showRegs();focusPC();}});
function dialog(title, html, style='') {
  pause(); pop.hidePopover();
  $('modalTitle').textContent=title;
  $('modalBody').innerHTML=html;
  modal.className=style;
  if(!modal.open) modal.showModal();
  $('modalBody').scrollTop=0;
}
$('close').onclick=()=>modal.close();
modal.addEventListener('click',e=>{
  const r=modal.getBoundingClientRect();
  if(e.target===modal && (e.clientX<r.left || e.clientX>r.right || e.clientY<r.top || e.clientY>r.bottom))modal.close();
});

async function api(path, body) {
  const response=await fetch(path,body==null?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const data=await response.json();
  if(!response.ok) throw new Error(data.error || '读取失败。');
  return data;
}
async function load(name, source) {
  pause(); pop.hidePopover();
  const id=++loadId;
  loading=true; $('run').disabled=true;
  try {
    const data=await (source==null?api('/api/examples/'+encodeURIComponent(name)):api('/api/trace',source));
    if(id!==loadId) return;
    sim=new Execution(data,name,source!=null);
    activeTab='memory'; stoppedAt=null; 
    lastMem=lastFlow=lastLine=null;
    $('filename').textContent=name;
    $('filename').title=name;
    $('total').textContent=sim.limit;
    document.title=name+' · Y86-64 模拟器';
    buildSource(); buildRegs(); buildInspector();
    if(sim.limited) toast('已记录前 '+sim.limit+' 个周期，程序尚未停机。');
  } catch(e) {
    if(!sim) {
      $('explain').textContent='加载失败，请检查本地服务并刷新。';
      $('status').textContent='未连接';
    }
    toast(e.message==='Failed to fetch'?'未连接到本地模拟器，请检查服务。':e.message);
  } finally {
    if(id===loadId) {loading=false;if(sim) render();}
  }
}
$('program').onclick=()=>{
  pause();
  const option=name=>`<button data-example="${esc(name)}" data-dismiss><span><b>${esc(name)}</b><small>${esc(names[name]||'')}</small></span>${sim?.name===name&&!sim?.custom?icon('check'):''}</button>`;
  const featured=Object.keys(names).slice(0,5).filter(n=>programs.includes(n));
  popup($('program'),`<h3>汇报示例</h3>${featured.map(option).join('')}<h3>其他程序</h3>${programs.filter(n=>!featured.includes(n)).sort((a,b)=>a.localeCompare(b,'en',{numeric:true})).map(option).join('')}`,'program-list');
  all('[data-example]').forEach(b=>b.onclick=()=>load(b.dataset.example));
};
$('upload').onclick=()=>{pause();$('file').click();};
async function importFile(file) {
  if(!file) return;
  if(!file.name.toLowerCase().endsWith('.yo')) return toast('请选择 .yo 格式的程序文件。');
  if(file.size>256*1024) return toast('文件大小不能超过 256 KB。');
  try { await load(file.name,await file.text()); } catch {toast('无法读取文件，请重试。');}
}
$('file').onchange=e=>{importFile(e.target.files[0]);e.target.value='';};
window.addEventListener('dragover',e=>{
  if(e.dataTransfer.types.includes('Files')){e.preventDefault();if(!modal.open)$('drop').hidden=false;}
});
window.addEventListener('dragleave',e=>{if(!e.relatedTarget)$('drop').hidden=true;});
window.addEventListener('drop',e=>{e.preventDefault();$('drop').hidden=true;if(!modal.open)importFile(e.dataTransfer.files[0]);});

function showTransport() {
  const {index,ended,status,phase}=sim;
  const [label,color] = ended?({
    HLT:['已停机','halt'], ADR:['越界 · ADR','error'], INS:['非法 · INS','error'], LIMIT:['达到上限','paused'],
  })[status]:playing?['运行中','running']:stoppedAt===index?['断点','paused']:index||phase?['已暂停','paused']:['就绪','ready'];
  $('status').textContent=label;
  $('status').title='STAT = '+(status==='LIMIT'?'AOK':status);
  $('status').dataset.color=color;
  $('cycle').textContent=index;
  $('prev').disabled=!index && !phase;
  $('next').disabled=ended;
  $('run').disabled=loading;
  const title=playing?'暂停':ended?'重播':'运行';
  if($('run').dataset.state!==title) {
    $('run').innerHTML=icon(playing?'pause':ended?'reset':'play')+title;
    $('run').setAttribute('aria-label',title);
    $('run').dataset.state=title;
  }
  $('speed').firstElementChild.textContent=prefs.speed+'×';
  $('next').title=phaseMode()?'下一阶段 (→)':'单步执行 (→)';
  $('prev').title=phaseMode()?'上一阶段 (←)':'上一步 (←)';
}
function pause() {
  playing=false;clearTimeout(timer);
  if(sim){showTransport();showExplanation();}
}
function seek(i,phase=0) {
  if(!sim)return;
  pause(); stoppedAt=null;
  sim.seek(i,phase);render();
}
function step(d,byPhase=phaseMode()) {
  if(!sim||loading || (sim.ended && d>0))return;
  pause();stoppedAt=null;
  sim.move(d,byPhase); render();
}
function schedule() {
  const delay=phaseMode()?750:1200/sim.f.phases;
  timer=setTimeout(()=>{
    if(!playing)return;
    sim.move(1,true);
    if(sim.ended) playing=false;
    else if(sim.phase===0 && sim.breaks.has(Number(sim.currentPC))) {
      stoppedAt=sim.index; playing=false;
    }
    render();
    if(playing)schedule();
  },delay/prefs.speed);
}
function toggleRun() {
  if(!sim||loading)return;
  if(playing)return pause();
  if(sim.ended)seek(0);
  stoppedAt=null; playing=true;
  showTransport();showExplanation();schedule();
}
$('run').onclick=toggleRun;
$('next').onclick=()=>step(1);
$('prev').onclick=()=>step(-1);
function reset(){
  if(!sim)return;
  lastMem=lastFlow=null;
  $('inspector').scrollTop=0; $('listing').scrollTop=0;
  seek(0);
}
$('reset').onclick=reset;
$('speed').onclick=()=>{
  popup($('speed'),'<h3>播放速度</h3>'+[.25,.5,1,2,4,8].map(v=>`<button data-speed="${v}" data-dismiss>${v}× ${v===prefs.speed?icon('check'):''}</button>`).join(''),'speed-menu');
  all('[data-speed]').forEach(b=>b.onclick=()=>{
    prefs.speed=Number(b.dataset.speed);savePrefs();showTransport();
    if(playing){clearTimeout(timer);schedule();}
  });
};
$('clock').onclick=()=>{
  pause();
  popup($('clock'),`<div class="seek-title">执行进度 <b><span id="pos">${sim.index}</span> / ${sim.limit}</b></div>
    <input id="seek" aria-label="执行周期" type="range" min="0" max="${sim.limit}" value="${sim.index}">
    <div class="ends"><button data-to="0">回到开始</button><button data-to="${sim.limit}">跳至末尾</button></div>`,'timeline');
  $('seek').oninput=e=>{seek(+e.target.value);$('pos').textContent=sim.index;};
  all('[data-to]').forEach(b=>b.onclick=()=>{seek(+b.dataset.to); $('seek').value=$('pos').textContent=sim.index;});
};
stageButtons.forEach((b,i)=>b.onclick=()=>{
  if(sim.ended) {showDetails(i);return;}
  seek(sim.index,i);
});

function showExplanation() {
  const text=playing && !phaseMode()?sim.summary():sim.explain();
  $('explain').textContent=text;
  $('explain').title=text;
}
function render() {
  showTransport();
  const f=sim.f;
  stageButtons.forEach((b,i)=>{
    b.disabled=i>=f.phases;
    b.classList.toggle('active',i===sim.phase);
    b.classList.toggle('visited',i<sim.phase);
    b.setAttribute('aria-pressed',i===sim.phase);
  });
  $('pc').lastElementChild.textContent=addr(sim.currentPC);
  $('assembly').innerHTML=prettyAsm(sim.currentAsm);
  $('assembly').title=sim.currentAsm;
  showExplanation();
  showCurrentLine();
  showRegs();
  showInspector();
}

// Listing rows are stable DOM nodes. Playback changes only the affected rows.
function buildSource() {
  const list=$('listing'); lastLine=null;
  list.innerHTML=sim.listing.filter(row=>!row.data||prefs.data).map(row=>{
    const a=row.addr, label=sim.labels[a];
    const asm=row.asm||'.byte 0x'+row.bytes;
    const note=sim.custom?row.note:noteFor(asm);
    const bp=sim.breaks.has(a);
    return (label?`<div class="label"><code>${esc(label)}:</code></div>`:'')+
      `<div class="inst${bp?' has-bp':''}" id="line-${a}">
        <button class="address" data-bp="${a}" title="点击地址切换断点" aria-label="断点 ${addr(a)}" aria-pressed="${bp}"><span class="marker">${icon('pointer')}</span>${addr(a)}</button>
        <button class="src" data-line="${a}" title="查看指令和执行记录"><code>${prefs.machine?esc(row.bytes):prettyAsm(asm)}</code></button>
        ${prefs.notes&&!prefs.machine&&note?`<span class="note">${esc(note)}</span>`:''}</div>`;
  }).join('');
  list.scrollTop=list.scrollLeft=0;
  updateBreaks();
}
function updateBreaks(){
  $('breakbar').hidden=sim.breaks.size===0;
  $('breakbar').firstElementChild.textContent=sim.breaks.size+' 个断点';
}
function toggleBreakpoint(a) {
  const row=$('line-'+a);
  if(!row)return;
  sim.breaks.has(a)?sim.breaks.delete(a):sim.breaks.add(a);
  row.classList.toggle('has-bp',sim.breaks.has(a));
  row.querySelector('.address').setAttribute('aria-pressed',sim.breaks.has(a));
  if(stoppedAt===sim.index && !sim.breaks.has(Number(sim.currentPC))){stoppedAt=null;showTransport();}
  updateBreaks();
}
$('clear').onclick=()=>{for(const a of [...sim.breaks])toggleBreakpoint(a);};
$('listing').onclick=e=>{
  const row=e.target.closest('button'); if(!row)return;
  if('bp' in row.dataset)toggleBreakpoint(+row.dataset.bp);
  else showLine(+row.dataset.line);
};
function bringIntoView(box,el,force=false) {
  if(!el || !box.clientHeight)return;
  const dy=el.getBoundingClientRect().top-box.getBoundingClientRect().top;
  if(force || dy<0 || dy+el.offsetHeight>box.clientHeight) {
    const padding=box.id==='listing'?7:0;
    box.scrollTop+=dy-Math.floor((box.clientHeight*.36)/el.offsetHeight)*el.offsetHeight-padding;
  }
}
function focusPC(){
  bringIntoView($('listing'),lastLine,true);
  $('listing').scrollLeft=0;
}
$('pc').onclick=$('locate').onclick=focusPC;
function showCurrentLine(){
  const target=$('line-'+Number(sim.currentPC));
  if(lastLine!==target) {
    lastLine?.classList.remove('current','failed');
    lastLine?.removeAttribute('aria-current');
    lastLine=target;
    target?.classList.add('current');
    target?.setAttribute('aria-current','step');
    bringIntoView($('listing'),target);
  }
  target?.classList.toggle('failed',['INS','ADR'].includes(sim.status));
}
$('options').onclick=()=>{
  const choices={machine:'显示机器码',notes:'显示行内注释',data:'显示数据段'};
  popup($('options'),Object.entries(choices).map(([key,title])=>`<button data-opt="${key}" data-dismiss ${key==='notes'&&prefs.machine?'disabled':''}>${title}${prefs[key]?icon('check'):''}</button>`).join('')+
    '<hr><button data-dismiss id="export">导出执行记录</button>','code-menu');
  all('[data-opt]').forEach(b=>b.onclick=()=>{
    const k=b.dataset.opt;prefs[k]=!prefs[k];savePrefs();buildSource();showCurrentLine();
  });
  $('export').onclick=()=>{
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([JSON.stringify({program:sim.name,registers:sim.registers,initialMemory:sim.memory,frames:sim.frames},null,2)],{type:'application/json'}));
    a.download=sim.name.replace(/\.yo$/i,'')+'-trace.json';a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  };
};

function buildRegs(){
  $('regs').innerHTML=[...sim.registers,'PC'].map((r,i)=>`<button class="reg" data-reg="${i}" title="查看完整数值"><span>${i===15?r:'%'+r}</span><small></small></button>`).join('');
  $('flags').innerHTML='<span>条件码</span>'+['ZF','SF','OF'].map(id=>`<button data-flag="${id}" title="${({ZF:'零标志',SF:'符号标志',OF:'溢出标志'})[id]}">${id}<b></b></button>`).join('');
}
function showRegs(){
  const prev=sim.beforeWrite.regs;
  const current=sim.regFrame.regs;
  const changed=(sim.phase>=4?sim.f:sim.state).writes||[];
  const width=$('regs').clientWidth/2;
  [...current,sim.currentPC].forEach((value,i)=>{
    const row=$('regs').children[i];
    const text=i===15?addr(value):prefs.base===10?dec(value):value;
    const long=text.length>Math.max(5,Math.floor((width-100)/11));
    row.className='reg'+(i===15?' last':(prev[i]!==value || changed.some(([r])=>i===r))?' changed':value==='0x0'?' zero':'')+(long?' long':'')+(text.length>15?' wide':'');
    row.lastElementChild.textContent=text;
    row.title=wide(value)+'  ·  '+dec(value);
  });
  all('[data-flag]').forEach(b=>{
    const value=sim.flags[b.dataset.flag];
    b.lastElementChild.textContent=value;
    b.lastElementChild.classList.toggle('on',!!value);
  });
  all('[data-base]').forEach(b=>b.setAttribute('aria-pressed',+b.dataset.base===prefs.base));
}
$('regs').onclick=e=>{
  const b=e.target.closest('button');if(!b)return;
  const id=+b.dataset.reg;
  valueDialog(id===15?'程序计数器 PC':'寄存器 '+sim.reg(id),id===15?sim.currentPC:sim.regFrame.regs[id]);
};
all('[data-base]').forEach(b=>b.onclick=()=>{prefs.base=+b.dataset.base;savePrefs();showRegs();});
$('flags').onclick=e=>{
  const b=e.target.closest('button');if(!b)return;
  const id=b.dataset.flag;
  dialog('条件码 '+id,`<p>${({ZF:'零标志。运算的 64 位结果为 0 时置 1。',SF:'符号标志。运算结果的最高位为 1 时置 1。',OF:'溢出标志。带符号加减结果超出 64 位补码范围时置 1。'})[id]}</p>
    <p>当前值为 <b>${sim.flags[id]}</b>。只有 OPq 指令会更新条件码，跳转与条件传送会读取它们。</p>`);
};
const memAddress=a=>Math.max(0,Math.min(sim.bytes.length-8,Math.floor(a/8)*8));
function memRow(a,mark=false,tos=false) {
  const val=sim.word(a);
  const text=wide(val);
  const leading=text.match(/^[0 ]*/)[0].length-(val===0n?1:0);
  return `<button class="memline${mark?' mark':''}${tos?' tos':''}" data-addr="${a}" title="地址 ${addr(a)} · 十进制 ${dec(val)}">
    <span class="addr">${addr(a)}</span>${tos?'<em>rsp</em>':''}<code><span class="leading">${text.slice(0,leading)}</span>${text.slice(leading)}</code></button>`;
}
function buildInspector(){
  const body=$('inspector');
  all('[data-tab]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.tab===activeTab));
  $('find').hidden=activeTab==='flow';
  $('inspectorHead').innerHTML=({
    memory:'<span>地址</span><span>数据 (64 位)</span>',
    stack:'<span>栈地址</span><span>栈内容 (64 位)</span>',
    flow:'<span>控制转移记录</span><span>最近的在前</span>',
  })[activeTab];
  body.innerHTML='';lastMem=lastFlow=null;
  if(activeTab==='memory') {
    // The image is 8 KiB. Rows are created once and only written words are refreshed.
    body.innerHTML=Array.from({length:sim.bytes.length/8},(_,i)=>memRow(i*8)).join('');
    body.scrollTop=0;
    body.dataset.step=sim.memPos;
  }
}
function showInspector(){
  const body=$('inspector'), access=sim.access;
  const touched=access && Number(access[1])<=sim.bytes.length-8 ? Number(access[1]) : null;
  if(activeTab==='memory'){
    const old=+body.dataset.step;
    if(old!==sim.memPos) {
      const dirty=new Set();
      for(let i=Math.min(old,sim.memPos); i<Math.max(old,sim.memPos);i++){
        const {access:a,status}=sim.frames[i];
        if(a?.[0]==='write' && status==='AOK'){
          dirty.add(memAddress(Number(a[1])));dirty.add(memAddress(Number(a[1])+7));
        }
      }
      for(const pos of dirty)body.children[pos/8].outerHTML=memRow(pos);
      body.dataset.step=sim.memPos;
    }
    if(lastMem===sim.memPos)return;
    lastMem=sim.memPos;
    for(const row of body.querySelectorAll('.mark'))row.classList.remove('mark');
    if(touched!=null){
      const row=body.children[memAddress(touched)/8];
      row.classList.add('mark');
      body.children[memAddress(touched+7)/8].classList.add('mark');
      if(prefs.autoMemory)bringIntoView(body,row);
    }
  } else if(activeTab==='stack'){
    const sp=Number(sim.regFrame.regs[4]);
    const initialized=sp!==0||sim.frames.slice(0,sim.index).some(f=>f.writes.some(([id])=>id===4));
    if (!initialized && sim.stackBase==null) {
      $('inspectorHead').firstElementChild.textContent='%rsp  0x000';
      body.innerHTML='<p class="empty">栈指针尚未初始化。</p>';lastMem=null;return;
    }
    const ref=initialized?sp:Number(sim.stackBase);
    const marker=sim.memPos+'-'+sp;
    if(lastMem===marker)return;
    lastMem=marker;
    if(ref>sim.bytes.length) {
      $('inspectorHead').firstElementChild.textContent='无效栈地址';
      body.innerHTML='<p class="empty">栈指针越界，%rsp = '+short(sim.regFrame.regs[4])+'</p>';
      return;
    }
    let rows='';
    for(let a=Math.min(ref+8*8,sim.bytes.length-8-((sim.bytes.length-ref)%8)%8);a>=Math.max(0,ref-8*24);a-=8)
      rows+=memRow(a,touched===a,initialized&&a===sp);
    body.innerHTML=rows;
    $('inspectorHead').firstElementChild.textContent=initialized?'%rsp  '+addr(sp):'初始栈地址  '+addr(ref);
    bringIntoView(body,body.querySelector('[data-addr="'+ref+'"]'),true);
  } else {
    if(lastFlow===sim.index)return;
    lastFlow=sim.index;
    let rows=[];
    for(let i=sim.index-1; i>=0 && rows.length<250; i--){
      const f=sim.frames[i];
      if(![7,8,9].includes(f.icode)||f.status!=='AOK')continue;
      const op=f.asm.split(' ')[0];
      const destName=sim.labels[Number(f.next)];
      const note=f.icode===9?'返回':f.icode===8?'调用':f.cnd?'跳转':'未跳转';
      const label=destName && destName.length<9 && f.cnd!==false && f.icode!==9?' '+esc(destName):'';
      rows.push(`<button class="jump" data-to="${i}" title="回看第 ${i+1} 条指令"><span class="op">${op}</span><span>${addr(f.pc)}</span>${icon('arrow')}<span class="dest">${addr(f.next)}</span><em>${note}<span>${label}</span></em></button>`);
    }
    if(rows.length===250)rows.push('<p class="empty">仅列出最近 250 条控制流记录。</p>');
    body.innerHTML=rows.join('') || '<p class="empty">尚未执行跳转、调用或返回指令。执行后可点击记录回看对应周期。</p>';
    body.scrollTop=0;
  }
}
function selectTab(tab) {activeTab=tab;buildInspector();showInspector();}
all('[data-tab]').forEach(b=>b.onclick=()=>selectTab(b.dataset.tab));
$('inspector').onclick=e=>{
  const b=e.target.closest('button');if(!b)return;
  if(b.hasAttribute('data-to'))return seek(+b.dataset.to);
  const a=+b.dataset.addr;valueDialog('内存 '+addr(a),sim.word(a),a);
};
function findMemory(a){
  if(activeTab!=='memory')selectTab('memory');
  const pos=memAddress(a);
  const row=$('inspector').children[pos/8];
  bringIntoView($('inspector'),row,true);
  row.focus({preventScroll:true});
  row.animate([{background:'#cce1ff'},{background:'#e9f2ff'}],{duration:1700});
}
$('find').onclick=()=>{
  pause();
  popup($('find'),`<form id="findForm"><label for="query">内存地址</label><input id="query" placeholder="0x000 – 0x1fff" spellcheck="false" autocomplete="off">
    <span id="invalid"></span><button class="primary">定位</button></form>
    <hr>${[['程序计数器 PC',sim.currentPC],['栈指针 %rsp',sim.regFrame.regs[4]],...Object.entries(sim.labels).map(([n,k])=>[k,n])].slice(0,24).map(([l,n])=>`<button data-goto="${n}" ${Number(n)>=sim.bytes.length?'disabled':''}>${esc(l)}<code>${addr(n)}</code></button>`).join('')}`,'find-menu');
  $('query').focus();
  $('findForm').onsubmit=e=>{
    e.preventDefault();
    const s=$('query').value.trim(), a=Number(s);
    if(!/^(0x[\da-f]+|\d+)$/i.test(s)||a>=sim.bytes.length){$('invalid').textContent='请输入 0–8191 或对应的十六进制地址。';return;}
    pop.hidePopover();findMemory(a);
  };
  all('[data-goto]').forEach(b=>b.onclick=()=>{pop.hidePopover();findMemory(+b.dataset.goto);});
};

function valueDialog(title,value,pos=null) {
  const v=BigInt(value);
  const values=[['十六进制','0x'+v.toString(16).padStart(16,'0')],['有符号十进制',dec(v)],['无符号十进制',v.toString()]];
  if(pos!=null)values.push(['小端字节序',Array.from(sim.bytes.subarray(pos,pos+8),b=>b.toString(16).padStart(2,'0')).join(' ')]);
  dialog(title,values.map(([k,n])=>`<div class="pair"><span>${k}</span><code>${n}</code><button data-copy="${n}" aria-label="复制${k}">${icon('copy')}</button></div>`).join('')+
    (v<sim.bytes.length&&pos==null?'<button class="action" id="memoryAt">在内存中定位该地址 '+icon('right')+'</button>':''));
  all('[data-copy]').forEach(b=>b.onclick=async()=>{
    try{await navigator.clipboard.writeText(b.dataset.copy);b.innerHTML=icon('check');}
    catch{b.previousElementSibling.focus();b.title='请选中数值复制';}
  });
  if($('memoryAt'))$('memoryAt').onclick=()=>{modal.close();findMemory(Number(v));};
}
function showLine(a){
  const row=sim.lines.get(a);
  const visits=[];
  sim.frames.forEach((f,i)=>{if(Number(f.pc)===a) visits.push(i);});
  dialog('地址 '+addr(a),`<div class="line-sample"><code>${prettyAsm(row.asm)}</code><samp>${esc(row.bytes.match(/../g).join(' '))}</samp></div>
    <p>${esc(row.note||noteFor(row.asm))}</p>
    <button class="action" id="toggleBP">${sim.breaks.has(a)?'移除断点':'在此处设置断点'}</button>
    <h3>${visits.length?'跳到执行前的周期':'本次运行未执行此行'}</h3>
    <div class="visits">${visits.map(i=>`<button data-visit="${i}">${i}</button>`).join('')}</div>`);
  $('toggleBP').onclick=()=>{toggleBreakpoint(a);modal.close();};
  all('[data-visit]').forEach(b=>b.onclick=()=>{modal.close();seek(+b.dataset.visit);});
}
function showDetails(i=sim.phase){
  dialog('阶段详情',`<div class="line-sample"><code>${addr(sim.f.pc)}　${prettyAsm(sim.currentAsm)}</code><samp>${sim.f.bytes.match(/../g)?.join(' ')||'—'}</samp></div>
    <div class="phase-tabs">${stages.map(([zh],n)=>`<button data-detail="${n}" class="${i===n?'chosen':''}" ${n>=sim.f.phases?'disabled':''}>${zh}</button>`).join('')}</div>
    <p class="stage-note">${esc(sim.explain(i))}</p>
    <div class="signals">${sim.signals(i).map(([k,v])=>`<div class="pair"><span>${esc(k)}</span><code>${esc(v)}</code></div>`).join('')}</div>`,'details');
  all('[data-detail]').forEach(b=>b.onclick=()=>showDetails(+b.dataset.detail));
}
$('details').onclick=()=>showDetails();
function showHelp(){
  dialog('使用指南',`<p>选择内置示例，或将 .yo 文件拖入页面。程序会在本机运行，最多记录 5,000 个周期。</p>
    <h3>观察一条指令</h3>
    <p>蓝色箭头指向当前指令。点击六阶段图可以定位到相应阶段，读出该阶段的结果。阶段详情可预览该指令的全部信号。条件码、内存和寄存器分别在执行、访存和写回时更新。</p>
    <h3>断点与回放</h3>
    <p>点击代码地址切换断点，连续运行会在到达该地址时暂停。点击指令或周期数可跳转，重置保留断点。控制流记录也可以点击回看。</p>
    <h3>查看数据</h3>
    <p>点击寄存器或内存行查看完整数值。HEX 显示十六进制，DEC 显示带符号十进制。内存每行 8 字节，查找地址时自动定位到相应行。</p>
    <h3>键盘快捷键</h3>
    ${[['运行 / 暂停','Space'],['上一步 / 下一步','←  →'],['上一阶段 / 下一阶段','Shift + ←  →'],['重置程序','R'],['定位当前指令','L'],['全屏','F'],['使用指南','?']].map(([a,b])=>`<div class="pair">${a}<kbd>${b}</kbd></div>`).join('')}`);
}
$('help').onclick=showHelp;
function applyPrefs(){
  document.documentElement.classList.toggle('large',prefs.large);
  if(sim) {lastMem=null;render();focusPC();}
}
$('prefs').onclick=()=>{
  dialog('显示与运行设置',`<div class="setting"><label for="mode">单步执行单位</label><select id="mode">
      <option value="instruction">每次一条指令</option><option value="phase">每次一个阶段</option></select></div>
    <p class="hint">选择按阶段执行后，单步和回退都会逐阶段移动，自动运行也会放慢。</p>
    ${[['large','大字号演示'],['autoMemory','自动跟随内存读写'],['notes','显示代码注释']].map(([id,label])=>`<label class="setting">${label}<input type="checkbox" role="switch" data-pref="${id}" ${prefs[id]?'checked':''}></label>`).join('')}`);
  $('mode').value=prefs.mode;
  $('mode').onchange=e=>{prefs.mode=e.target.value;savePrefs();applyPrefs();};
  all('[data-pref]').forEach(el=>el.onchange=()=>{
    prefs[el.dataset.pref]=el.checked;savePrefs();buildSource();applyPrefs();
  });
};
async function fullscreen(){
  try{if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen();}
  catch {toast('浏览器未允许全屏，请尝试 F11。');}
}
$('expand').onclick=fullscreen;
document.addEventListener('fullscreenchange',()=>{
  const on=!!document.fullscreenElement;
  $('expand').innerHTML=icon(on?'shrink':'expand');
  $('expand').title=on?'退出全屏':'全屏 (F)';
  $('expand').setAttribute('aria-label',on?'退出全屏':'全屏');
});
document.addEventListener('keydown',e=>{
  if(!sim || e.altKey || e.ctrlKey || e.metaKey || modal.open || pop.matches(':popover-open')
    || e.target.matches('input,select,textarea,[contenteditable]'))return;
  const k=e.key.toLowerCase();
  const actions={' ':toggleRun,arrowleft:()=>step(-1,e.shiftKey||phaseMode()),arrowright:()=>step(1,e.shiftKey||phaseMode()),
    l:focusPC,r:reset,f:fullscreen,'?':showHelp};
  if(Object.hasOwn(actions,k)) {
    e.preventDefault();
    if(!e.repeat || k.startsWith('arrow'))actions[k]();
  }
});
document.addEventListener('visibilitychange',()=>{if(document.hidden) pause();});
applyPrefs();
try { programs=await api('/api/examples'); } catch {programs=Object.keys(names);}
await load('asum.yo');
