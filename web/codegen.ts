// Port of CodeGenerator.cpp, with JavaScript as the target instead of MASM32.
//
// Nothing from the program text reaches the output as written. Names must pass
// SAFE_NAME and take a `v_` prefix, numbers are re-printed from their parsed value,
// and comments are never emitted, so a program cannot name anything in the worker.
//
// Programs the C++ accepts but `ml` would refuse are reported as Assembly errors,
// after any error the C++ itself would raise.

import { DrusError, tokenize, type Token } from './lexer';
import {
  parse,
  type BinNode,
  type Expr,
  type ForNode,
  type IfNode,
  type InitNode,
  type Node,
} from './parser';

const SAFE_NAME = /^[A-Za-z]{6}$/;

function safeName(token: Token): string {
  if (!SAFE_NAME.test(token.value)) throw new Error('Refusing to emit an unsafe identifier');
  return token.value;
}

const ident = (token: Token) => `v_${safeName(token)}`;

type Logic = 'AND' | 'OR' | 'UNDEFINED';
type Comparison = 'EQUAL' | 'NOTEQUAL' | 'LESS' | 'GREATER';
type Target = 'else' | 'body';

// One step of a compiled condition, in the order the asm would run it.
type Step =
  | { kind: 'jump'; left: string; op: string; right: string; to: Target }
  | { kind: 'eval'; code: string }
  | { kind: 'goto' };

// generateCodeCondition's jumps as JS tests: [plain, under !!]. Under AND or no
// logic a failing test jumps to else. Under OR a passing test jumps to the body.
// So Ge and Le are strict in the first table and inclusive in the second, and
// under !! neither table is a true negation of the other.
const JUMP_TO_ELSE: Record<Comparison, [string, string]> = {
  EQUAL: ['!==', '==='],
  NOTEQUAL: ['===', '!=='],
  LESS: ['>=', '<='],
  GREATER: ['<=', '>='],
};
const JUMP_TO_BODY: Record<Comparison, [string, string]> = {
  EQUAL: ['===', '!=='],
  NOTEQUAL: ['!==', '==='],
  LESS: ['<=', '>='],
  GREATER: ['>=', '<='],
};

const INVERSE: Record<string, string> = {
  '===': '!==',
  '!==': '===',
  '<=': '>',
  '>=': '<',
};

const isComparison = (type: string): type is Comparison => type in JUMP_TO_ELSE;
const isAddOrSub = (node: Expr) =>
  node.kind === 'bin' && (node.op.type === 'PLUS' || node.op.type === 'MINUS');

class Generator {
  private readonly lines: string[] = [];
  private depth = 0;
  private ifCounter = 1;
  private rejected: DrusError | null = null;

  generate(root: Node[]): string {
    this.block(root);
    if (this.rejected) throw this.rejected;
    return `${this.lines.join('\n')}\n`;
  }

  private emit(line: string) {
    this.lines.push('  '.repeat(this.depth) + line);
  }

  private indented(body: () => void) {
    this.depth++;
    body();
    this.depth--;
  }

  /** Records what `ml` would refuse. It reads the whole file, so the first one stands. */
  private reject(reason: string, { srcLine }: Token) {
    this.rejected ??= new DrusError(`Assembly error ${srcLine}: ${reason}`, srcLine);
  }

  private block(nodes: Node[]) {
    for (const node of nodes) this.statement(node);
  }

  private statement(node: Node) {
    switch (node.kind) {
      case 'programName':
        this.emit(`// Program ${safeName(node.token)}`);
        return;
      case 'init':
        this.init(node);
        return;
      case 'for':
        this.forLoop(node);
        return;
      case 'if':
        this.ifBlock(node);
        return;
      case 'bin':
        this.assign(node);
        return;
      case 'unary':
        if (node.op.type === 'OUTPUT') this.emit(`out(${this.value(node.operand)});`);
        else if (node.operand.kind === 'variable') {
          this.emit(`${ident(node.operand.token)} = read(${node.op.srcLine});`);
        } else this.reject('Input needs a variable', node.op);
    }
  }

  // `dd` with a name stores that name's address in the original. An address means
  // nothing here, so this copies the value. A name set from itself has no value yet.
  private init({ token, value }: InitNode) {
    const self = value.kind === 'variable' && value.token.value === token.value;
    this.emit(`let ${ident(token)} = ${self ? '0' : this.value(value)};`);
  }

  private assign(node: BinNode) {
    if (node.left.kind !== 'variable') {
      this.reject('cannot assign to a number', node.op);
      return;
    }
    this.emit(`${ident(node.left.token)} = ${this.value(node.right)};`);
  }

  private forLoop(node: ForNode) {
    if (node.start.kind !== 'variable') {
      this.reject('For needs a variable', node.token);
      this.block(node.body);
      return;
    }
    const name = ident(node.start.token);
    // jl leaves the loop only below the limit, and the limit is reread every pass.
    this.emit(`for (; ${name} >= ${this.value(node.end)}; ${name} = ${name} - 1 | 0) {`);
    this.indented(() => this.block(node.body));
    this.emit('}');
  }

  private ifBlock(node: IfNode) {
    const n = this.ifCounter++;
    const steps: Step[] = [];
    this.condition(node.condition, 'UNDEFINED', false, steps);

    // Everything after an unconditional jump is dead in the asm as well.
    const gotoAt = steps.findIndex((step) => step.kind === 'goto');
    const live = gotoAt < 0 ? steps : steps.slice(0, gotoAt + 1);

    const test = this.plainTest(live);
    if (test !== null) this.structuredIf(test, node);
    else this.labelledIf(n, live, node);
  }

  /** A test for `if`, when the jumps add up to a plain && or || chain. */
  private plainTest(steps: Step[]): string | null {
    const jumps = steps.filter((step) => step.kind === 'jump');
    if (jumps.length === 0) return null;

    if (steps.length === jumps.length && jumps.every((step) => step.to === 'else')) {
      return jumps.map((step) => `${step.left} ${INVERSE[step.op]} ${step.right}`).join(' && ');
    }

    const endsInGoto = steps.length === jumps.length + 1 && steps.at(-1)!.kind === 'goto';
    if (endsInGoto && jumps.every((step) => step.to === 'body')) {
      return jumps.map((step) => `${step.left} ${step.op} ${step.right}`).join(' || ');
    }

    return null;
  }

  private structuredIf(test: string, node: IfNode) {
    this.emit(`if (${test}) {`);
    this.indented(() => this.block(node.ifBody));
    if (node.elseBody.length > 0) {
      this.emit('} else {');
      this.indented(() => this.block(node.elseBody));
    }
    this.emit('}');
  }

  // Any other mix of && and || does not reduce to a boolean. The asm is a list of
  // forward jumps, and labelled breaks are exactly that.
  private labelledIf(n: number, steps: Step[], node: IfNode) {
    const jumpsToBody = steps.some((step) => step.kind === 'jump' && step.to === 'body');

    const runSteps = () => {
      for (const step of steps) {
        if (step.kind === 'eval') this.emit(`${step.code};`);
        else if (step.kind === 'goto') this.emit(`break else_${n};`);
        else {
          const target = step.to === 'else' ? `else_${n}` : `body_${n}`;
          this.emit(`if (${step.left} ${step.op} ${step.right}) break ${target};`);
        }
      }
    };

    this.emit(`if_${n}: {`);
    this.indented(() => {
      this.emit(`else_${n}: {`);
      this.indented(() => {
        if (jumpsToBody) {
          this.emit(`body_${n}: {`);
          this.indented(runSteps);
          this.emit('}');
        } else {
          runSteps();
        }
        this.block(node.ifBody);
        this.emit(`break if_${n};`);
      });
      this.emit('}');
      this.block(node.elseBody);
    });
    this.emit('}');
  }

  // generateCodeCondition. AND and OR pass their logic down to the leaves and forget
  // the enclosing one, and !! flips the leaves without swapping AND and OR.
  private condition(node: Expr, logic: Logic, isNot: boolean, steps: Step[]) {
    if (node.kind === 'bin') {
      const type = node.op.type;
      if (type === 'AND') {
        this.condition(node.left, 'AND', isNot, steps);
        this.condition(node.right, 'AND', isNot, steps);
      } else if (type === 'OR') {
        this.condition(node.left, 'OR', isNot, steps);
        this.condition(node.right, 'OR', isNot, steps);
        steps.push({ kind: 'goto' });
      } else if (isComparison(type)) {
        const to: Target = logic === 'OR' ? 'body' : 'else';
        const table = to === 'body' ? JUMP_TO_BODY : JUMP_TO_ELSE;
        const left = this.operand(node.left);
        const right = this.operand(node.right);
        steps.push({ kind: 'jump', left, op: table[type][isNot ? 1 : 0], right, to });
      } else {
        // Arithmetic: computed, left on the stack, no jump, so the body runs.
        steps.push({ kind: 'eval', code: this.value(node) });
      }
    } else if (node.kind === 'unary') {
      // A unary minus emits nothing at all here, so the body runs.
      if (node.op.type === 'NOT') this.condition(node.operand, logic, !isNot, steps);
    } else {
      throw new DrusError('Unknown node type', node.token.srcLine);
    }
  }

  /** generateCodeNode for an expression that pushes a value. */
  private value(node: Expr): string {
    switch (node.kind) {
      case 'number':
        return this.literal(node.token);
      case 'variable':
        return ident(node.token);
      case 'unary':
        // No code in the original, so the next pop takes whatever is on the stack.
        return `stale(${node.op.srcLine})`;
      case 'bin':
        return this.binary(node);
    }
  }

  private operand(node: Expr): string {
    return isAddOrSub(node) ? `(${this.value(node)})` : this.value(node);
  }

  private binary(node: BinNode): string {
    const line = node.op.srcLine;
    switch (node.op.type) {
      case 'PLUS':
        return `${this.operand(node.left)} + ${this.operand(node.right)} | 0`;
      case 'MINUS':
        return `${this.operand(node.left)} - ${this.operand(node.right)} | 0`;
      case 'MULTIPLY':
        return `Math.imul(${this.value(node.left)}, ${this.value(node.right)})`;
      case 'DIVIDE':
        return `div(${this.value(node.left)}, ${this.value(node.right)}, ${line})`;
      case 'MOD':
        return `mod(${this.value(node.left)}, ${this.value(node.right)}, ${line})`;
      default:
        // The original emits a line with no mnemonic here, which does not assemble.
        this.value(node.left);
        this.value(node.right);
        this.reject(`${node.op.value} only works in an If condition`, node.op);
        return '0';
    }
  }

  private literal(token: Token): string {
    const value = BigInt(token.value);
    const magnitude = value < 0n ? -value : value;
    if (magnitude > 0xffffffffn) {
      this.reject(`number ${token.value} does not fit in 32 bits`, token);
      return '0';
    }
    return String(BigInt.asIntN(32, value));
  }
}

export function generate(root: Node[]): string {
  return new Generator().generate(root);
}

export type CompileResult =
  | { ok: true; js: string }
  | { ok: false; message: string; line: number; countedLine?: number };

export function compile(source: string): CompileResult {
  try {
    return { ok: true, js: generate(parse(tokenize(source))) };
  } catch (error) {
    if (error instanceof DrusError) {
      return { ok: false, message: error.message, line: error.line, countedLine: error.countedLine };
    }
    if (error instanceof RangeError) {
      return { ok: false, message: 'Program is nested too deeply', line: 1 };
    }
    throw error;
  }
}
