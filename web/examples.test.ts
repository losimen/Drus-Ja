import { describe, expect, it } from 'vitest';
import { compile } from './codegen';
import { examples } from './examples';
import { runProgram } from './runtime';

// Worked out by hand, not read back from the program.
const expected: Record<string, string[]> = {
  'README sample': ['1'],
  // max(7, 3, 9), not all equal, none below 0, 7 is not above 3 + 9.
  'Conditions, from the repo': ['9', '0', '0', '10'],
  // 2971215073 and 4807526976 reduced to signed 32 bits.
  'Fibonacci, past 32 bits': [
    ...`1 1 2 3 5 8 13 21 34 55 89 144 233 377 610 987 1597 2584 4181 6765 10946 17711 28657
    46368 75025 121393 196418 317811 514229 832040 1346269 2178309 3524578 5702887 9227465
    14930352 24157817 39088169 63245986 102334155 165580141 267914296 433494437 701408733
    1134903170 1836311903`.split(/\s+/),
    '-1323752223',
    '512559680',
  ],
  // The well known figures for 27.
  Collatz: ['111', '9232'],
  'Number pyramid': ['1', '121', '12321', '1234321', '123454321'],
};

describe('examples', () => {
  it('has five or six programs', () => {
    expect(examples.length).toBeGreaterThanOrEqual(5);
    expect(examples.length).toBeLessThanOrEqual(6);
  });

  it.each(examples.map((example) => [example.title, example] as const))('%s', (title, example) => {
    const result = compile(example.source);
    if (!result.ok) throw new Error(result.message);

    let text = '';
    const input = example.input ? example.input.split('\n') : [];
    const end = runProgram(result.js, input, (chunk) => (text += chunk));

    expect(end).toEqual({ kind: 'done' });
    expect(text.trimEnd().split('\n')).toEqual(expected[title]);
  });

  it('wraps on a sixth pyramid row', () => {
    const example = examples.find((candidate) => candidate.title === 'Number pyramid')!;
    const result = compile(example.source.replace('Rounds 5', 'Rounds 6'));
    if (!result.ok) throw new Error(result.message);

    let text = '';
    runProgram(result.js, [], (chunk) => (text += chunk));
    // 111111 squared is 12345654321, which is 3755719729 modulo 2^32.
    expect(text.trimEnd().split('\n').at(-1)).toBe('-539247567');
  });
});
