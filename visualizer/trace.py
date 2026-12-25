"""Capture the six phases of the course CPU without changing cpu.py."""
import re
from io import StringIO
from pathlib import Path

import cpu

EXAMPLES = Path(__file__).resolve().parent.parent / 'test'
LIMIT = 5000
STAT = {cpu.AOK: 'AOK', cpu.ADR: 'ADR', cpu.HLT: 'HLT', cpu.INS: 'INS'}
REGISTERS = list(cpu.Y86Simulator().REG_NAMES.values())
SUFFIXES = ('', 'le', 'l', 'e', 'ne', 'ge', 'g')
OPS = ('halt', 'nop', 'rrmovq', 'irmovq', 'rmmovq', 'mrmovq', 'addq', 'jmp',
       'call', 'ret', 'pushq', 'popq')


class Registers(dict):
    """Keep actual port reads and writes, including repeated %rsp writes."""
    def __init__(self, initial):
        super().__init__(initial)
        self.reads = []
        self.writes = []

    def __getitem__(self, key):
        self.reads.append(key)
        return super().__getitem__(key)

    def __setitem__(self, key, value):
        self.writes.append([key, hex(value)])
        super().__setitem__(key, value)


class DebugCPU(cpu.Y86Simulator):
    def __init__(self):
        super().__init__()
        self.REG = Registers(self.REG)
        self.access = None

    def read_mem(self, addr, size):
        value = super().read_mem(addr, size)
        self.access = ['read', hex(addr), hex(value)]
        return value

    def write_mem(self, addr, size, val):
        self.access = ['write', hex(addr), hex(val)]
        super().write_mem(addr, size, val)

    def cycle(self):
        # Same stopping points as Y86Simulator.run: a data ADR still writes back.
        pc = self.PC
        self.REG.reads = []
        self.REG.writes = []
        self.fetch()
        valid = self.STAT == cpu.AOK
        raw = self.memory[pc:self.valP if valid else pc + 1].hex()
        self.access = None
        if valid:
            self.decode()
            self.execute()
            self.memory_stage()
            self.write_back()
            if self.STAT == cpu.AOK:
                self.update_pc()

        # Keep 64-bit words as strings. JS Number loses bits above 2**53.
        return {
            'pc': hex(pc), 'next': hex(self.PC), 'status': STAT[self.STAT],
            'bytes': raw, 'asm': disassemble(self) if valid else
            ('halt' if self.STAT == cpu.HLT else ('.byte 0x' + raw if raw else '—')),
            'icode': self.icode if raw else None, 'ifun': self.ifun if raw else None,
            'rA': self.rA if valid else cpu.RNONE, 'rB': self.rB if valid else cpu.RNONE,
            'valP': hex(self.valP) if valid else None, 'valC': hex(self.valC) if valid else None,
            'valA': hex(self.valA) if valid else None, 'valB': hex(self.valB) if valid else None,
            'valE': hex(self.valE) if valid else None, 'valM': hex(self.valM) if valid else None,
            'cnd': self.Cnd if valid and self.icode in (cpu.I_RRMOVQ, cpu.I_JMP) else None,
            'reads': self.REG.reads, 'writes': self.REG.writes, 'access': self.access,
            'regs': [hex(self.REG.get(r)) for r in range(cpu.RNONE)], 'cc': dict(self.CC),
            'phases': 1 if not valid else (5 if self.STAT == cpu.ADR else 6),
        }


def disassemble(sim):
    """Fallback for machine-only .yo lines and instructions changed in memory."""
    op, fn = sim.icode, sim.ifun
    name = OPS[op]
    if op == cpu.I_ALU:
        name = ('addq', 'subq', 'andq', 'xorq')[fn]
    elif fn:
        name = ('cmov' if op == cpu.I_RRMOVQ else 'j') + SUFFIXES[fn]
    a, b = ('%' + sim.REG_NAMES.get(r, 'none') for r in (sim.rA, sim.rB))
    disp = sim.to_signed64(sim.valC)
    mem = (str(disp) if disp else '') + '(' + b + ')'
    args = {
        cpu.I_RRMOVQ: f'{a}, {b}', cpu.I_ALU: f'{a}, {b}',
        cpu.I_IRMOVQ: '$' + f'{disp}, {b}', cpu.I_MRMOVQ: f'{mem}, {a}',
        cpu.I_RMMOVQ: f'{a}, {mem}', cpu.I_JMP: hex(sim.valC), cpu.I_CALL: hex(sim.valC),
        cpu.I_PUSHQ: a, cpu.I_POPQ: a,
    }
    return (name + ' ' + args.get(op, '')).strip()


def parse_listing(source, size):
    lines, labels = {}, {}
    for number, line in enumerate(source.splitlines(), 1):
        raw, _, annotation = line.partition('|')
        raw = raw.split('#', 1)[0].strip()
        if not raw:
            continue
        parts = re.fullmatch(r'(?:0[xX])?([0-9a-fA-F]{1,16})\s*:\s*([0-9a-fA-F \t]*)', raw)
        if not parts:
            raise ValueError(f'第 {number} 行格式错误，请导入包含地址和机器码的 .yo 文件。')
        addr = int(parts[1], 16)
        try:
            code = bytes.fromhex(parts[2])
        except ValueError:
            raise ValueError(f'第 {number} 行机器码不完整。') from None
        if addr + len(code) > size:
            raise ValueError(f'第 {number} 行超出 {size} 字节的内存范围。')
        asm, _, note = annotation.partition('#')
        if ':' in asm:
            label, asm = asm.split(':', 1)
            labels[addr] = label.strip()[:80]
        if not code:
            continue
        asm = re.sub(r',\s*', ', ', ' '.join(asm.split()))
        lines[addr] = {'addr': addr, 'bytes': code.hex(), 'asm': asm[:180],
                       'note': note.strip()[:240], 'data': asm.startswith(('.quad', '.long', '.align'))}
    if not lines:
        raise ValueError('没有读到机器码。请选择已汇编的 .yo 文件。')
    return lines, labels


def simulate(source, limit=LIMIT):
    sim = DebugCPU()
    lines, labels = parse_listing(source, sim.mem_size)
    sim.load_program(StringIO('\n'.join(f'{k:x}: {v["bytes"]}' for k, v in lines.items())))
    initial = sim.memory.hex()
    initial_cc = dict(sim.CC)
    frames = []
    for _ in range(limit):
        f = sim.cycle()
        frames.append(f)
        addr = int(f['pc'], 16)
        if addr < sim.mem_size:
            row = lines.setdefault(addr, {'addr': addr, 'asm': '', 'bytes': f['bytes'], 'note': ''})
            if not row['asm'] or row.get('data'):
                row.update(asm=f['asm'], data=False)
        if sim.STAT != cpu.AOK:
            break
    return {'frames': frames, 'memory': initial, 'labels': labels, 'cc': initial_cc,
            'listing': [lines[k] for k in sorted(lines)], 'registers': REGISTERS,
            'limited': sim.STAT == cpu.AOK}
