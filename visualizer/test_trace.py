"""Check the debugger by replaying its deltas against every official snapshot."""
import json
import unittest
from .trace import EXAMPLES, STAT, simulate


def signed(value):
    return (int(value, 16) + 2**63) % 2**64 - 2**63


class TraceTests(unittest.TestCase):
    def test_snapshots(self):
        for path in sorted(EXAMPLES.glob('*.yo')):
            with self.subTest(program=path.stem):
                data = simulate(path.read_text())
                answer = json.loads((EXAMPLES.parent / 'answer' / (path.stem + '.json')).read_text())
                mem = bytearray.fromhex(data['memory'])
                self.assertEqual(len(data['frames']), len(answer))
                self.assertFalse(data['limited'])
                for step, expected in zip(data['frames'], answer):
                    if step['access'] and step['access'][0] == 'write' and step['status'] == 'AOK':
                        _, addr, word = step['access']
                        pos = int(addr, 16)
                        mem[pos:pos + 8] = int(word, 16).to_bytes(8, 'little')
                    words = {str(i): int.from_bytes(mem[i:i+8], 'little', signed=True)
                             for i in range(0, len(mem), 8) if any(mem[i:i+8])}
                    self.assertEqual(words, expected['MEM'])
                    self.assertEqual(step['cc'], expected['CC'])
                    self.assertEqual(dict(zip(data['registers'], map(signed, step['regs']))), expected['REG'])
                    self.assertEqual(int(step['next'], 16), expected['PC'])
                    self.assertEqual(step['status'], STAT[expected['STAT']])

    def test_exceptions_and_limits(self):
        self.assertEqual(simulate('0: ff')['frames'][0]['status'], 'INS')
        self.assertEqual(simulate('0: a00f')['frames'][0]['phases'], 5)
        self.assertTrue(simulate('0: 700000000000000000', 10)['limited'])
        for invalid in ('', 'bad input', '0x000: 10f', '0x2000: 10', '-1: 10'):
            with self.assertRaises(ValueError):
                simulate(invalid)

    def test_stack_precedence(self):
        data = simulate((EXAMPLES / 'poptest.yo').read_text())
        self.assertEqual(data['frames'][-2]['writes'], [[4, '0x100'], [4, '0xabcd']])
