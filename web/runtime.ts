// What the generated JavaScript runs on. It stands in for the MASM32 runtime calls,
// and worker.ts and the tests share it.

export const TIME_LIMIT_MS = 2000;
export const OUTPUT_LIMIT = 64_000;

const INT_MIN = -2147483648;
const INT_MAX = 2147483647;

export type RunEnd =
  | { kind: 'done' }
  | { kind: 'limit' }
  | { kind: 'fault'; message: string; line: number };

export interface WorkerRequest {
  js: string;
  input: string[];
}

export type WorkerReply = { kind: 'output'; text: string } | { kind: 'end'; end: RunEnd };

class Fault extends Error {
  constructor(
    message: string,
    readonly line: number,
  ) {
    super(message);
  }
}

class OutputLimit extends Error {}

/** crt_atoi: skips whitespace, reads a sign and digits, gives 0 if there are none. */
export function atoi(text: string): number {
  const found = /^[ \t\n\v\f\r]*([+-]?\d+)/.exec(text);
  if (!found) return 0;
  return Math.min(INT_MAX, Math.max(INT_MIN, Number(found[1])));
}

/** idiv raises #DE for both of these, and Windows then kills the process. */
function checkDivide(a: number, b: number, line: number, name: string) {
  if (b === 0) throw new Fault(`Runtime error ${line}: integer divide by zero`, line);
  if (a === INT_MIN && b === -1) throw new Fault(`Runtime error ${line}: integer overflow in ${name}`, line);
}

export function runProgram(js: string, input: string[], write: (text: string) => void): RunEnd {
  let written = 0;
  let nextInput = 0;

  const out = (value: number) => {
    const text = `${value}\n`;
    written += text.length;
    if (written > OUTPUT_LIMIT) throw new OutputLimit();
    write(text);
  };

  const read = (line: number) => {
    if (nextInput >= input.length) {
      throw new Fault(`Input on line ${line} is waiting for a number. Add one to the input box.`, line);
    }
    return atoi(input[nextInput++]);
  };

  const div = (a: number, b: number, line: number) => {
    checkDivide(a, b, line, 'Div');
    return (a / b) | 0;
  };

  const mod = (a: number, b: number, line: number) => {
    checkDivide(a, b, line, 'Mod');
    return (a % b) | 0;
  };

  const stale = (line: number): number => {
    throw new Fault(`Runtime error ${line}: unary operator generates no code, so this value is stack garbage`, line);
  };

  try {
    new Function('out', 'read', 'div', 'mod', 'stale', `"use strict";\n${js}`)(out, read, div, mod, stale);
    return { kind: 'done' };
  } catch (error) {
    if (error instanceof Fault) return { kind: 'fault', message: error.message, line: error.line };
    if (error instanceof OutputLimit) return { kind: 'limit' };
    return { kind: 'fault', message: 'The program could not run.', line: 0 };
  }
}
