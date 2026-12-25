export const stages = [
  ['取指','Fetch'], ['译码','Decode'], ['执行','Execute'],
  ['访存','Memory'], ['写回','Write Back'], ['更新 PC','Update'],
];
export const names = {
  'asum.yo':'数组求和', 'asumi.yo':'数组求和 · 循环', 'asumr.yo':'数组求和 · 递归',
  'abs-asum-cmov.yo':'绝对值求和 · 条件传送', 'abs-asum-jmp.yo':'绝对值求和 · 条件跳转',
  'cjr.yo':'条件跳转与返回', 'j-cc.yo':'标志位与跳转', 'poptest.yo':'出栈到 %rsp',
  'pushtest.yo':'压栈与出栈', 'pushquestion.yo':'压入 %rsp', 'ret-hazard.yo':'返回地址',
  'prog1.yo':'加法 · 3 个 nop', 'prog2.yo':'加法 · 2 个 nop', 'prog3.yo':'加法 · 1 个 nop',
  'prog4.yo':'简单加法', 'prog5.yo':'内存读写', 'prog6.yo':'调用与返回', 'prog7.yo':'条件分支',
  'prog8.yo':'连续写回', 'prog9.yo':'跳过非法指令', 'prog10.yo':'栈越界异常',
};
export const esc = s => String(s).replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const addr = n => '0x'+BigInt(n).toString(16).padStart(3,'0');
export const dec = n => String(BigInt.asIntN(64,BigInt(n)));
export const wide = n => BigInt(n).toString(16).padStart(16,'0').match(/.{4}/g).join(' ');
export const short = n => BigInt(n) >= 2n ** 63n ? dec(n) : n;
export const prettyAsm = asm => {
  const [op, ...args] = asm.split(' ');
  const spans = args.join(' ').split(/(%\w+|\$-?(?:0x[\da-f]+|\d+)|\b0x[\da-f]+\b)/gi).map((v,i)=>
    i%2 ? `<span class="${v.startsWith('%')?'arg':'imm'}">${esc(v)}</span>` : esc(v));
  return `<span class="op">${esc(op)}</span>${args.length?' ':''}<span class="sym">${spans.join('')}</span>`;
};
const notes = {
  'irmovq stack, %rsp':'初始化栈指针', 'irmovq Stack, %rsp':'初始化栈指针',
  'irmovq array, %rdi':'数组首地址', 'irmovq $4, %rsi':'元素个数',
  'irmovq $8, %r8':'元素大小', 'irmovq $1, %r9':'循环步长',
  'xorq %rax, %rax':'累加器清零', 'andq %rsi, %rsi':'设置条件码',
  'jmp test':'检查循环条件', 'mrmovq (%rdi), %r10':'读取元素',
  'addq %r10, %rax':'累加求和', 'addq %r8, %rdi':'指向下个元素',
  'subq %r9, %rsi':'剩余个数减一', 'jne loop':'继续循环',
  'cmovg %r11, %r10':'取绝对值','call main':'调用主函数',
  'rrmovq %rax, %rdx':'复制寄存器', 'halt':'停机', 'ret':'函数返回',
};
export function noteFor(asm) {
  if(notes[asm]) return notes[asm];
  const [op,arg] = asm.split(' ');
  if(op==='call') return '调用 '+arg;
  return ({irmovq:'写入立即数', mrmovq:'读取内存', rmmovq:'写入内存', pushq:'压栈',popq:'出栈',
    addq:'相加', subq:'相减', xorq:'按位异或', andq:'按位与', rrmovq:'复制寄存器', nop:'空操作',
    jmp:'跳转', je:'相等时跳转', jle:'小于等于时跳转', jne:'不等时跳转'})[op] || '';
}

export class Execution {
  constructor(data, name, custom=false) {
    Object.assign(this, data);
    this.name = name;
    this.custom = custom;
    this.lines = new Map(this.listing.map(line=>[line.addr,line]));
    this.limit = this.frames.length;
    this.initial = {cc:this.cc, regs:this.registers.map(()=>'0x0')};
    this.bytes = Uint8Array.from(this.memory.match(/../g), hex=>parseInt(hex,16));
    this.image = this.bytes.slice();
    this.view = new DataView(this.bytes.buffer);
    this.memPos = 0;
    this.breaks = new Set();
    this.stackBase = Object.keys(this.labels).find(k=>this.labels[k].toLowerCase()==='stack');
    this.seek(0);
  }
  get ended() { return this.index===this.limit; }
  get f() { return this.frames[Math.min(this.index,this.limit-1)]; }
  get currentPC() { return this.ended?this.f.next:this.f.pc; }
  get currentAsm() {
    const line = this.lines.get(Number(this.f.pc));
    return (line?.asm && line.bytes===this.f.bytes) ? line.asm : this.f.asm;
  }
  get state() { return this.frames[this.index-1] || this.initial; }
  get regFrame() { return this.phase>=4?this.f:this.state; }
  get flags() { return this.phase>=2?this.f.cc:this.state.cc; }
  get access() { return (this.phase>=3?this.f:this.state).access; }
  get beforeWrite() { return this.frames[this.index-(this.phase>=4 && !this.ended ? 1:2)] || this.initial; }
  get status() { return this.ended ? (this.limited?'LIMIT':this.f.status) : this.phase>=3 && this.f.status==='ADR' ? 'ADR' : 'AOK'; }
  reg(i) { return i===15?'—':'%'+this.registers[i]; }
  word(a) { return this.view.getBigUint64(a,true); }
  seek(index, phase=0) {
    this.index = Math.max(0,Math.min(index,this.limit));
    this.phase = this.ended ? this.f.phases-1 : Math.min(phase,this.f.phases-1);
    // Apply actual write events in order; reconstruct from the image on rewind.
    const target = this.index + Number(this.phase>=3 && !this.ended);
    if(target < this.memPos) {
      this.bytes.set(this.image);
      this.memPos=0;
    }
    for(;this.memPos<target;this.memPos++) {
      const {access,status}=this.frames[this.memPos];
      if(access?.[0]==='write' && status==='AOK')
        this.view.setBigUint64(Number(access[1]),BigInt(access[2]),true);
    }
  }
  move(direction, byPhase=false) {
    if (byPhase) {
      if(direction>0 && !this.ended && this.phase+1<this.f.phases)
        return this.seek(this.index,this.phase+1);
      if(direction<0) {
        if(!this.ended && this.phase>0) return this.seek(this.index,this.phase-1);
        if(this.index>0) return this.seek(this.index-1,this.frames[this.index-1].phases-1);
      }
    }
    this.seek(this.index+direction);
  }
  explain(phase=this.phase) {
    const f=this.f, op=f.icode;
    const pc=addr(f.pc), r=i=>this.reg(i);
    if(this.ended && this.limited) return '已到达 '+this.limit+' 周期的记录上限，未检测到停机。';
    if(f.phases===1) {
      if(f.status==='HLT') return this.ended?'处理器已正常停机，PC 保持不变。':'读到 halt 指令，执行后将停机。';
      if(f.status==='INS') return '非法指令 0x'+f.bytes+'，后续阶段不执行。';
      return '指令地址越界，无法完整取指。';
    }
    if(phase>=f.phases) return '访存越界，写回后停机，不更新 PC。';
    switch(phase) {
      case 0: return `从 ${pc} 取出 ${f.bytes.length/2} 字节，顺序地址 valP = ${addr(f.valP)}`;
      case 1: {
        const pairs = f.reads.map((id,i)=>id===15?null:r(id)+' → val'+(i?'B':'A')).filter(Boolean);
        return pairs.length ? pairs.join('，') : '这条指令无需读取寄存器。';
      }
      case 2:
        if(op===7 || (op===2 && f.ifun)) return `条件${f.cnd?'成立':'不成立'}，${op===7?(f.cnd?'跳转到 '+addr(f.valC):'顺序执行'):(f.cnd?'允许写回':'取消写回')}`;
        if(op===6) return `${dec(f.valB)} ${['+','−','&','^'][f.ifun]} ${dec(f.valA)} → ${dec(f.valE)}${f.cc.OF?'（溢出）':''}`;
        if([8,9,10,11].includes(op)) return `栈指针 ${addr(f.valB)} ${[8,10].includes(op)?'−': '+'} 8 → ${short(f.valE)}`;
        if(op===4||op===5) return `基址 ${f.valB} 加偏移 ${dec(f.valC)}，有效地址为 ${short(f.valE)}`;
        if(op===2||op===3) return `${op===3?'立即数 valC':'操作数 valA'} → valE = ${short(f.valE)}`;
        return '无需执行算术或逻辑运算。';
      case 3:
        if(!f.access) return '这条指令无需访问数据内存。';
        if(f.status==='ADR') return '地址 '+short(f.access[1])+' 越界，'+(f.access[0]==='write'?'写入被拦截。':'读取返回 0。');
        return f.access[0]==='write'? `${op===8?'返回地址 ':''}${f.access[2]} → M[${addr(f.access[1])}]` : `M[${addr(f.access[1])}] → valM = ${f.valM}`;
      case 4:
        if(f.status==='ADR') return this.ended?'访存异常，完成写回后停机，PC 保持不变。':'访存异常，仍执行寄存器写回。';
        if(!f.writes.length) return op===2?'传送条件不成立，不写回。':'这条指令无需写回寄存器。';
        return f.writes.map(([id,v])=>short(v)+' → '+r(id)).join('，再将 ');
      case 5:
        return `${op===9?'从栈中返回':op===8?'调用函数':op===7?(f.cnd?'跳转':'条件不成立，顺序执行'):'顺序执行'}，PC 从 ${pc} 更新为 ${addr(f.next)}`;
    }
  }
  summary() {
    // Keep one explanation readable for the whole cycle during instruction playback.
    const f=this.f;
    if(f.status!=='AOK') return this.explain();
    if(f.icode===8) return `返回地址 ${addr(f.valP)} 压栈，调用 ${addr(f.next)} 处的函数`;
    if(f.icode===9 || f.icode===7) return this.explain(5);
    if(f.access) return this.explain(3);
    if(f.writes.length) return this.explain(4);
    return f.icode===2?this.explain(2):this.explain(5);
  }
  signals(phase) {
    const f = this.f;
    if(phase>=f.phases) return [['STAT',f.status],['阶段','未执行']];
    if(!phase) {
      const data=[['PC',addr(f.pc)],['机器码',f.bytes || '—'],['icode',f.icode==null?'—':'0x'+f.icode.toString(16)],['ifun',f.ifun??'—']];
      if(f.phases===1) return [...data,['STAT',f.status]];
      if(f.rA!==15||f.rB!==15) data.push(['rA',this.reg(f.rA)],['rB',this.reg(f.rB)]);
      if([3,4,5,7,8].includes(f.icode)) data.push(['valC',f.valC]);
      return [...data,['valP',addr(f.valP)]];
    }
    if(phase===1) return [['srcA',this.reg(f.reads[0])],['valA',f.valA],['srcB',this.reg(f.reads[1])],['valB',f.valB]];
    if(phase===2) {
      const data=[];
      if(f.icode===6) data.push(['运算',f.asm.split(' ')[0]],['aluA',f.valA],['aluB',f.valB]);
      if([4,5].includes(f.icode)) data.push(['基址',f.valB],['位移',dec(f.valC)]);
      if([8,9,10,11].includes(f.icode)) data.push(['原 %rsp',f.valB],['调整量',[8,10].includes(f.icode)?'−8':'+8']);
      if(![1,7].includes(f.icode)) data.push(['valE',f.valE]);
      if(f.cnd!==null && f.ifun) data.push(...Object.entries(f.cc));
      if(f.cnd!==null) data.push(['Cnd',f.cnd?'1':'0']);
      if(f.icode===6) data.push(...Object.entries(f.cc));
      return data.length?data:[['操作','无']];
    }
    if(phase===3) return f.access?[['操作',f.access[0]==='read'?'读 8 字节':'写 8 字节'],['地址',addr(f.access[1])],[f.access[0]==='read'?'valM':'写入值',f.access[2]],['STAT',f.status]]:[['操作','无']];
    if(phase===4) return f.writes.length?f.writes.flatMap(([id,v],n)=>{
      const viaMem=f.icode===5 || (f.icode===11 && n===1);
      return [[viaMem?'dstM':'dstE',this.reg(id)],[viaMem?'valM':'valE',v]];
    }):[['dstE','—'],['dstM','—']];
    return [['来源',f.icode===9?'valM':(f.icode===8 || f.icode===7 && f.cnd)?'valC':'valP'],['PC',addr(f.next)]];
  }
}
