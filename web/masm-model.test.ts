// A second opinion on codegen.ts. The JavaScript back end does not map one to one
// onto the asm, so this emits the asm that CodeGenerator.cpp writes, line by line,
// runs it on a small interpreter, and compares that with the JavaScript on random
// programs. It is a model written from reading the C++. It has not been checked
// against the C++ binary or against a real MASM32 executable.

import { describe, expect, it } from 'vitest';
import { compile } from './codegen';
import { tokenize } from './lexer';
import { parse, type BinNode, type Expr, type Node } from './parser';
import { atoi, runProgram } from './runtime';

const ELSE_JUMP: Record<string, [string, string]> = {
  EQUAL: ['jne', 'je'],
  NOTEQUAL: ['je', 'jne'],
  LESS: ['jge', 'jle'],
  GREATER: ['jle', 'jge'],
};

const BODY_JUMP: Record<string, [string, string]> = {
  EQUAL: ['je', 'jne'],
  NOTEQUAL: ['jne', 'je'],
  LESS: ['jle', 'jge'],
  GREATER: ['jge', 'jle'],
};

class AsmModel {
  readonly data = new Map<string, string>();
  readonly code: string[] = [];
  private ifCounter = 1;
  private forCounter = 1;

  generate(nodes: Node[]) {
    for (const node of nodes) this.node(node);
  }

  private node(node: Node) {
    const currentFor = this.forCounter;
    const currentIf = this.ifCounter;

    switch (node.kind) {
      case 'bin':
        this.bin(node);
        return;
      case 'unary':
        if (node.op.type === 'OUTPUT') {
          this.push(node.operand);
          this.code.push('push offset fmt', 'push offset buffer', 'call wsprintf', 'invoke StdOut, addr buffer');
        } else if (node.op.type === 'INPUT') {
          this.code.push('push 0', 'push offset InputNumberOfChars', 'push 32', 'push offset InputBufferElement');
          this.code.push('push hConsoleInput', 'call ReadConsoleA', 'push offset InputBufferElement', 'call crt_atoi');
          if (node.operand.kind === 'bin') {
            this.code.push('mov ');
            this.push(node.operand);
            this.code[this.code.length - 1] += ', eax';
          } else {
            const text = node.operand.kind === 'unary' ? '' : node.operand.token.value;
            this.code.push(`mov ${text}, eax`);
          }
        }
        return;
      case 'init':
        this.data.set(node.token.value, node.value.token.value);
        return;
      case 'for': {
        this.forCounter++;
        const st = node.start.token.value;
        this.code.push(`loop_${currentFor}_st:`, `mov eax, ${st}`, `cmp eax, ${node.end.token.value}`);
        this.code.push(`jl loop_${currentFor}_nd`);
        this.generate(node.body);
        this.code.push(`dec ${st}`, `jmp loop_${currentFor}_st`, `loop_${currentFor}_nd:`);
        return;
      }
      case 'if':
        this.ifCounter++;
        this.condition(node.condition, currentIf, 'UNDEFINED', false);
        this.code.push(`if_${currentIf}_bd:`);
        this.generate(node.ifBody);
        this.code.push(`jmp if_${currentIf}_nd`, `else_${currentIf}_bd:`);
        this.generate(node.elseBody);
        this.code.push(`if_${currentIf}_nd:`);
    }
  }

  /** generateCodeNode with the iterator at end: numbers and names are pushed. */
  private push(node: Expr) {
    if (node.kind === 'number' || node.kind === 'variable') this.code.push(`push ${node.token.value}`);
    else if (node.kind === 'bin') this.bin(node);
    else this.code.push('; no code for this unary');
  }

  private bin(node: BinNode) {
    const type = node.op.type;

    if (type === 'ASSIGMENT') {
      this.push(node.right);
      this.code.push('pop eax', `mov ${node.left.kind === 'bin' || node.left.kind === 'unary' ? '' : node.left.token.value}, eax`);
      return;
    }

    if (type === 'DIVIDE' || type === 'MOD') {
      this.push(node.left);
      this.push(node.right);
      this.code.push('pop ebx', 'pop eax', 'cdq', 'idiv ebx', type === 'DIVIDE' ? 'push eax' : 'push edx');
      return;
    }

    const opStr = type === 'PLUS' ? 'add' : type === 'MULTIPLY' ? 'imul' : type === 'MINUS' ? 'sub' : '';
    this.push(node.left);
    this.push(node.right);
    this.code.push('pop ebx', 'pop eax', `${opStr} eax, ebx`, 'push eax');
  }

  private condition(node: Expr, n: number, logic: 'AND' | 'OR' | 'UNDEFINED', isNot: boolean) {
    if (node.kind === 'bin') {
      const type = node.op.type;
      if (type === 'AND') {
        this.condition(node.left, n, 'AND', isNot);
        this.condition(node.right, n, 'AND', isNot);
      } else if (type === 'OR') {
        this.condition(node.left, n, 'OR', isNot);
        this.condition(node.right, n, 'OR', isNot);
        this.code.push(`jmp else_${n}_bd`);
      } else if (type in ELSE_JUMP) {
        this.push(node.left);
        this.push(node.right);
        this.code.push('pop ebx', 'pop eax', 'cmp eax, ebx');
        const index = isNot ? 1 : 0;
        if (logic === 'OR') this.code.push(`${BODY_JUMP[type][index]} if_${n}_bd`);
        else this.code.push(`${ELSE_JUMP[type][index]} else_${n}_bd`);
      } else {
        this.bin(node);
      }
    } else if (node.kind === 'unary') {
      if (node.op.type === 'NOT') this.condition(node.operand, n, logic, !isNot);
    } else {
      throw new Error('Unknown node type');
    }
  }
}

type Outcome = { output: string[]; end: string };

const LABEL = /^[a-z]+_\d+_[a-z]+:$/;
const OPERAND = /^(-?\d+|[A-Za-z]{6})$/;

/** Does `ml` take this line? Anything outside these shapes is refused. */
function assembles(line: string): boolean {
  if (LABEL.test(line) || line.startsWith(';') || line === 'cdq' || line === 'idiv ebx') return true;
  if (/^(pop (eax|ebx)|push (eax|edx|hConsoleInput)|push offset \w+)$/.test(line)) return true;
  if (/^(add|sub|imul) eax, ebx$/.test(line) || line === 'cmp eax, ebx') return true;
  if (/^(call \w+|invoke StdOut, addr buffer)$/.test(line)) return true;
  if (/^(jmp|jl|je|jne|jle|jge) [a-z]+_\d+_[a-z]+$/.test(line)) return true;
  if (/^dec [A-Za-z]{6}$/.test(line) || /^mov [A-Za-z]{6}, eax$/.test(line)) return true;

  const parts = /^(?:push |mov eax, |cmp eax, )(.+)$/.exec(line);
  return parts !== null && OPERAND.test(parts[1]) && fits(parts[1]);
}

const fits = (text: string) => !/^-?\d+$/.test(text) || BigInt(text) ** 2n <= 0xffffffffn ** 2n;

function runAsm(model: AsmModel, input: string[]): Outcome {
  const memory = new Map<string, number>();
  for (const [name, value] of model.data) {
    if (/^[A-Za-z]/.test(value)) memory.set(name, name === value ? 0 : memory.get(value)!);
    else memory.set(name, Number(BigInt.asIntN(32, BigInt(value))));
  }

  const labels = new Map<string, number>();
  model.code.forEach((line, index) => {
    if (line.endsWith(':')) labels.set(line.slice(0, -1), index);
  });

  const stack: number[] = [];
  const registers: Record<string, number> = { eax: 0, ebx: 0, edx: 0 };
  const output: string[] = [];
  let compareLeft = 0;
  let compareRight = 0;
  let formatted = '';
  let nextInput = 0;

  const read = (operand: string): number => {
    if (operand in registers) return registers[operand];
    if (memory.has(operand)) return memory.get(operand)!;
    return Number(BigInt.asIntN(32, BigInt(operand)));
  };

  const JUMPS: Record<string, () => boolean> = {
    jmp: () => true,
    jl: () => compareLeft < compareRight,
    je: () => compareLeft === compareRight,
    jne: () => compareLeft !== compareRight,
    jle: () => compareLeft <= compareRight,
    jge: () => compareLeft >= compareRight,
  };

  for (let pc = 0; pc < model.code.length; pc++) {
    const line = model.code[pc];
    if (line.endsWith(':')) continue;
    if (line.startsWith(';')) return { output, end: 'stale' };

    const [opcode, ...rest] = line.split(' ');
    const args = rest.join(' ').split(', ');

    if (opcode in JUMPS) {
      if (JUMPS[opcode]()) pc = labels.get(args[0])!;
    } else if (opcode === 'push') {
      stack.push(args[0].startsWith('offset') || args[0] === 'hConsoleInput' ? 0 : read(args[0]));
    } else if (opcode === 'pop') {
      registers[args[0]] = stack.pop()!;
    } else if (opcode === 'mov') {
      if (args[0] in registers) registers[args[0]] = read(args[1]);
      else memory.set(args[0], registers[args[1]]);
    } else if (opcode === 'add') {
      registers.eax = (registers.eax + registers.ebx) | 0;
    } else if (opcode === 'sub') {
      registers.eax = (registers.eax - registers.ebx) | 0;
    } else if (opcode === 'imul') {
      registers.eax = Math.imul(registers.eax, registers.ebx);
    } else if (opcode === 'idiv') {
      if (registers.ebx === 0) return { output, end: 'divide' };
      if (registers.eax === -2147483648 && registers.ebx === -1) return { output, end: 'overflow' };
      const dividend = registers.eax;
      registers.eax = (dividend / registers.ebx) | 0;
      registers.edx = (dividend % registers.ebx) | 0;
    } else if (opcode === 'cmp') {
      compareLeft = read(args[0]);
      compareRight = read(args[1]);
    } else if (opcode === 'dec') {
      memory.set(args[0], (memory.get(args[0])! - 1) | 0);
    } else if (line === 'call wsprintf') {
      formatted = String(stack[stack.length - 3]);
    } else if (opcode === 'invoke') {
      output.push(formatted);
    } else if (line === 'call ReadConsoleA') {
      stack.length -= 5;
      if (nextInput >= input.length) return { output, end: 'input' };
    } else if (line === 'call crt_atoi') {
      registers.eax = atoi(input[nextInput++]);
    } else if (opcode !== 'cdq') {
      throw new Error(`Model cannot run: ${line}`);
    }
  }

  return { output, end: 'done' };
}

function viaModel(source: string, input: string[]): string | Outcome {
  const model = new AsmModel();
  try {
    model.generate(parse(tokenize(source)));
  } catch (error) {
    return (error as Error).message;
  }
  const bad = model.code.some((line) => !assembles(line)) || ![...model.data.values()].every(fits);
  return bad ? 'refused by ml' : runAsm(model, input);
}

function viaJs(source: string, input: string[]): string | Outcome {
  const result = compile(source);
  if (!result.ok) return result.message.startsWith('Assembly error') ? 'refused by ml' : result.message;

  let text = '';
  const end = runProgram(result.js, input, (chunk) => (text += chunk));
  const output = text.trimEnd().split('\n').filter(Boolean);

  if (end.kind === 'done') return { output, end: 'done' };
  if (end.kind === 'limit') throw new Error('Unexpected output limit');
  if (end.message.includes('divide by zero')) return { output, end: 'divide' };
  if (end.message.includes('integer overflow')) return { output, end: 'overflow' };
  if (end.message.includes('stack garbage')) return { output, end: 'stale' };
  if (end.message.includes('waiting')) return { output, end: 'input' };
  throw new Error(end.message);
}

/** mulberry32, so a failure can be replayed from its seed. */
function randomFrom(seed: number) {
  return (limit: number) => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (((t ^ (t >>> 14)) >>> 0) % limit) as number;
  };
}

const NAMES = ['Aaaaaa', 'Bbbbbb', 'Cccccc', 'Dddddd'];
const NUMBERS = ['0', '1', '2', '-1', '3', '7', '-5', '2147483647', '-2147483648', '4294967295', '65536'];

function program(seed: number): string {
  const pick = randomFrom(seed);
  const one = <T,>(items: T[]) => items[pick(items.length)];
  const blanks = () => (pick(2) ? ' ' : '  ');

  // Most programs stay clean so they run to the end. The rest reach the odd cases.
  const wild = seed % 4 === 0;
  const odd = (odds: number) => wild && pick(odds) === 0;

  let marker = 100;

  const expr = (depth: number): string => {
    if (depth > 0) {
      if (odd(6)) return `-${one(NAMES)}`;
      if (odd(6)) return `!!(${expr(depth - 1)})`;
      if (odd(6)) return `(${expr(depth - 1)} ${one(['Ge', '==', '&&'])} ${expr(depth - 1)})`;
    }
    const roll = pick(depth <= 0 ? 4 : 8);
    if (roll < 2) return one(NAMES);
    if (roll < 4) return one(NUMBERS);
    const op = one(['+', '-', 'Mul', 'Div', 'Mod']);
    const safe = (op === 'Div' || op === 'Mod') && !wild;
    return `(${expr(depth - 1)}${blanks()}${op}${blanks()}${safe ? one(['2', '3', '7', '-5', pick(20) ? '2' : '0']) : expr(depth - 1)})`;
  };

  const leaf = (): string => `(${expr(1)} ${one(['==', '!=', 'Ge', 'Le'])} ${expr(1)})`;

  const condition = (depth: number): string => {
    if (odd(30)) return one(NAMES);
    const roll = pick(depth <= 0 ? 5 : 16);
    if (roll < 4) return leaf();
    if (roll === 4) return `(${expr(0)} + ${expr(0)})`;
    if (roll < 9) return `(${condition(depth - 1)} && ${condition(depth - 1)})`;
    if (roll < 12) return `(${condition(depth - 1)} || ${condition(depth - 1)})`;
    if (roll === 12) return `(${condition(depth - 1)} || ${condition(depth - 1)} || ${condition(depth - 1)})`;
    const inner = condition(depth - 1);
    return inner.startsWith('(') ? `!!${inner}` : `!!(${inner})`;
  };

  let loops = 0;

  const statement = (depth: number): string => {
    const roll = pick(depth <= 0 ? 4 : 8);
    if (roll < 2) return `Output ${expr(2)};`;
    if (roll === 2) return `${one(NAMES)} -> ${expr(2)};`;
    if (roll === 3) return `Input ${odd(4) ? expr(1) : one(NAMES)};`;
    if (roll < 7) {
      // A marker in each branch makes the branch taken show up in the output.
      const body = `Output ${marker++};\n${statements(depth - 1)}`;
      const elseBody = pick(3) ? `\nElse;\nOutput ${marker++};\n${statements(depth - 1)}` : '';
      return `If (${condition(3)});\n${body}${elseBody}\nEndIf;`;
    }
    // Only these counters are never assigned, so every loop ends.
    if (loops >= 3) return `Output ${one(NAMES)};`;
    const counter = ['Loopaa', 'Loopbb', 'Loopcc'][loops++];
    const inner = statements(depth - 1);
    return `${counter} -> ${pick(4)};\nFor ${counter};\n${inner}\nDownto ${one(['0', '1', '2'])};`;
  };

  const statements = (depth: number): string =>
    Array.from({ length: 1 + pick(3) }, () => statement(depth)).join('\n');

  const declarations = [...NAMES, 'Loopaa', 'Loopbb', 'Loopcc']
    .map((name) => `Integer ${name} ${one(NUMBERS)};`)
    .join('\n');
  return `Program TestIk;\nVar;\n${declarations}\nStart;\n${statements(3)}\nFinish;\n`;
}

describe('JavaScript against the asm model', () => {
  it('runs the same as the model on 8000 random programs', { timeout: 60_000 }, () => {
    const tally: Record<string, number> = {};

    for (let seed = 1; seed <= 8000; seed++) {
      const source = program(seed);
      const input = ['5', 'abc', '-3', '7'];
      const js = viaJs(source, input);
      const asm = viaModel(source, input);

      expect(js, `seed ${seed}\n${source}`).toEqual(asm);

      const key = typeof asm === 'string' ? asm : asm.end;
      tally[key] = (tally[key] ?? 0) + 1;
    }


    // Every outcome has to be exercised, or the comparison proves little.
    for (const outcome of ['done', 'divide', 'stale', 'input', 'refused by ml', 'Unknown node type']) {
      expect(tally[outcome], outcome).toBeGreaterThan(10);
    }
  });
});
