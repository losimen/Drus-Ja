// One test per error condition, compile-time and at run time.
// The compile messages are the strings in the C++ source.

import { describe, expect, it } from 'vitest';
import { compile } from './codegen';
import { OUTPUT_LIMIT, runProgram } from './runtime';

function failure(source: string) {
  const result = compile(source);
  if (result.ok) throw new Error(`Expected an error, got:\n${result.js}`);
  return result;
}

const wrap = (main: string) => `Program TestIk;\nVar;\nInteger VaarrA 1;\nInteger VaarrB 0;\nStart;\n${main}\nFinish;\n`;

function run(main: string, input: string[] = []) {
  const result = compile(wrap(main));
  if (!result.ok) throw new Error(result.message);
  let text = '';
  const end = runProgram(result.js, input, (chunk) => (text += chunk));
  return { end, output: text.trimEnd().split('\n').filter(Boolean) };
}

describe('lexical errors', () => {
  it('reports an undefined token with its line', () => {
    expect(failure('Program TestIk;\nVar;\n?')).toMatchObject({
      message: 'Undefined token ? at 3 line',
      line: 3,
    });
  });

  it('reports a name of the wrong length that way', () => {
    expect(failure('Program Abc;').message).toBe('Undefined token A at 1 line');
  });
});

describe('structure errors', () => {
  it('needs Program first', () => {
    expect(failure('Start;\nFinish;')).toMatchObject({
      message: 'Syntax error: invalid program structure',
      line: 1,
    });
  });

  it('needs Finish', () => {
    expect(failure('Program TestIk;\nVar;\nStart;\nOutput 1;\n')).toMatchObject({
      message: 'Syntax error: expected finish',
      line: 4,
    });
  });

  it('reports a missing Var block as VARBLOCK', () => {
    expect(failure('Program TestIk;\nStart;').message).toBe('Syntax error 2 |p: 16: expected VARBLOCK');
  });

  it('reports a missing program name as VARIABLE', () => {
    expect(failure('Program ;').message).toBe('Syntax error 1 |p: 8: expected VARIABLE');
  });

  it('reports a missing semicolon with line and offset', () => {
    expect(failure(wrap('Output 1\nOutput 2;'))).toMatchObject({
      message: 'Syntax error 7 |p: 73: expected SEMICOLON',
      line: 7,
    });
  });

  it('reports the missing semicolon at the end of the file on the last token', () => {
    expect(failure('Program TestIk;\nVar;\nStart;\nFinish')).toMatchObject({
      message: 'Syntax error 4 |p: 28: expected SEMICOLON',
      line: 4,
    });
  });

  it('reports a missing bracket after If', () => {
    expect(failure(wrap('If VaarrA Ge 1; EndIf;')).message).toMatch(/expected LPAREN$/);
    expect(failure(wrap('If (VaarrA Ge 1; EndIf;')).message).toMatch(/expected RPAREN$/);
  });

  it('reports a missing closing bracket in an expression', () => {
    expect(failure(wrap('Output (1 + 2;')).message).toMatch(/expected RPAREN$/);
  });
});

describe('Var block errors', () => {
  it('needs a data type', () => {
    expect(failure('Program TestIk;\nVar;\nVaarrA 1;').message).toBe('Syntax error: 3 |p: 21: expected data type');
  });

  it('needs a variable name', () => {
    expect(failure('Program TestIk;\nVar;\nInteger 1;').message).toBe('Syntax error: 3 |p: 29: expected variable name');
  });

  it('refuses a second declaration, quoting the token after the name as the C++ does', () => {
    expect(failure('Program TestIk;\nVar;\nInteger VaarrA 1;\nInteger VaarrA 2;')).toMatchObject({
      message: 'Syntax error: 4 |p: 54: variable 2 is already declared',
      line: 4,
    });
  });

  it('needs an initial value', () => {
    expect(failure('Program TestIk;\nVar;\nInteger VaarrA;').message).toBe('Syntax error: 3: expected variable or number');
  });

  it('allows only a number or a name as the initial value', () => {
    expect(failure('Program TestIk;\nVar;\nInteger VaarrA 1 + 2;').message).toMatch(/expected SEMICOLON$/);
  });
});

describe('statement errors', () => {
  it('refuses an undeclared name', () => {
    expect(failure(wrap('Output Nobody;'))).toMatchObject({
      message: 'Semantic error 6: variable Nobody is not declared',
      line: 6,
    });
  });

  it('refuses an undeclared name in an initial value', () => {
    expect(failure('Program TestIk;\nVar;\nInteger VaarrA Nobody;').message).toBe(
      'Semantic error 3: variable Nobody is not declared',
    );
  });

  it('needs -> after a name', () => {
    expect(failure(wrap('VaarrA + 1;')).message).toBe('Syntax error 6: expected expression');
  });

  it('needs a statement', () => {
    expect(failure(wrap('Start;')).message).toBe('Syntax error: 6: expected variable or number');
  });

  it('reports a token no expression can start with', () => {
    expect(failure(wrap('Output ;')).message).toBe('Syntax error at 6: unexpected token ;');
  });

  it('refuses a stray closing comment mark', () => {
    expect(failure(wrap('*/')).message).toBe('Syntax error: 6: expected variable or number');
  });

  it('refuses Else straight after If, because an If body needs a statement first', () => {
    expect(failure(wrap('If (1 == 1); Else; EndIf;')).message).toBe('Syntax error: 6: expected variable or number');
  });

  it('refuses a second Else', () => {
    expect(failure(wrap('If (1 == 1); Output 1; Else; Output 2; Else; EndIf;')).message).toBe(
      'Syntax error: 6: expected variable or number',
    );
  });

  it('reports a For with no Downto, on the For line', () => {
    expect(failure('Program TestIk;\nVar;\nInteger VaarrA 1;\nStart;\nFor VaarrA;\nOutput 1;\n')).toMatchObject({
      message: 'Syntax error undefined cycle',
      line: 5,
    });
  });

  it('reports an If with no EndIf, on the If line', () => {
    expect(failure('Program TestIk;\nVar;\nStart;\nIf (1 == 1);\nOutput 1;\n')).toMatchObject({
      message: 'Syntax error undefined if',
      line: 4,
    });
  });
});

describe('generator errors', () => {
  it.each(['VaarrA', '5', 'VaarrA && VaarrB', '!!VaarrA', '(VaarrA == 1) || VaarrB'])(
    'refuses a bare value in If (%s)',
    (condition) => {
      expect(failure(wrap(`If (${condition}); EndIf;`))).toMatchObject({ message: 'Unknown node type', line: 6 });
    },
  );

  it('raises it in a nested block, and after the parser has passed the whole file', () => {
    expect(failure(wrap('For VaarrA; If (VaarrA); EndIf; Downto 1;')).message).toBe('Unknown node type');
    expect(failure(wrap('If (VaarrA); EndIf;\nOutput Nobody;')).message).toMatch(/^Semantic error/);
  });

  it('raises it before an assembly error earlier in the file', () => {
    expect(failure(wrap('Input 5;\nIf (VaarrA); EndIf;')).message).toBe('Unknown node type');
    expect(failure(wrap('For 5; If (VaarrA); EndIf; Downto 1;')).message).toBe('Unknown node type');
  });
});

// The C++ accepts all of these and writes File.asm. `ml` then fails on it.
describe('programs ml would refuse', () => {
  it.each([
    ['Output VaarrA Ge 1;', 'Assembly error 6: Ge only works in an If condition'],
    ['VaarrB -> VaarrA == 1;', 'Assembly error 6: == only works in an If condition'],
    ['Output VaarrA && VaarrB;', 'Assembly error 6: && only works in an If condition'],
    ['Output 1 + (VaarrA Le 2);', 'Assembly error 6: Le only works in an If condition'],
    ['If (VaarrA Ge VaarrB + 1); EndIf;', 'Assembly error 6: Ge only works in an If condition'],
    ['If (VaarrA == 1 && VaarrB == 2); EndIf;', 'Assembly error 6: == only works in an If condition'],
    ['5 -> VaarrA;', 'Assembly error 6: cannot assign to a number'],
    ['Input 5;', 'Assembly error 6: Input needs a variable'],
    ['Input VaarrA + 1;', 'Assembly error 6: Input needs a variable'],
    ['Input -VaarrA;', 'Assembly error 6: Input needs a variable'],
    ['For 5; Downto 1;', 'Assembly error 6: For needs a variable'],
    ['Output 99999999999;', 'Assembly error 6: number 99999999999 does not fit in 32 bits'],
    ['For VaarrA; Downto -4294967296;', 'Assembly error 6: number -4294967296 does not fit in 32 bits'],
  ])('%s', (main, message) => {
    expect(failure(wrap(main))).toMatchObject({ message, line: 6 });
  });

  it('checks the Var block too', () => {
    expect(failure('Program TestIk;\nVar;\nInteger VaarrA 99999999999;\nStart;\nFinish;').message).toBe(
      'Assembly error 3: number 99999999999 does not fit in 32 bits',
    );
  });

  it('assembles dead code too, so an error there still counts', () => {
    const condition = '(VaarrA Le 0) || (VaarrB Le 0) || (VaarrA == 99999999999)';
    expect(failure(wrap(`If (${condition}); EndIf;`)).message).toMatch(/does not fit in 32 bits$/);
  });

  it('accepts the unsigned range and wraps it, as dd and push do', () => {
    expect(run('Output 4294967295;').output).toEqual(['-1']);
    expect(run('Output 2147483648;').output).toEqual(['-2147483648']);
  });
});

describe('run-time stops', () => {
  it('stops on Div by zero, keeping earlier output', () => {
    expect(run('Output 1;\nOutput 1 Div VaarrB;\nOutput 2;')).toEqual({
      output: ['1'],
      end: { kind: 'fault', message: 'Runtime error 7: integer divide by zero', line: 7 },
    });
  });

  it('stops on Mod by zero', () => {
    expect(run('Output 1 Mod 0;').end).toMatchObject({ message: 'Runtime error 6: integer divide by zero' });
  });

  it('stops where idiv overflows', () => {
    expect(run('Output -2147483648 Div -1;').end).toMatchObject({
      message: 'Runtime error 6: integer overflow in Div',
    });
    expect(run('Output -2147483648 Mod -1;').end).toMatchObject({
      message: 'Runtime error 6: integer overflow in Mod',
    });
  });

  it('reports the real line after a multi-line comment', () => {
    const result = compile('Program TestIk;\nVar;\nStart;\n/* a\nb\nc */\nOutput 1 Div 0;\nFinish;');
    if (!result.ok) throw new Error(result.message);
    expect(runProgram(result.js, [], () => {})).toMatchObject({ line: 7 });
  });

  it('stops when a value would be stack garbage', () => {
    expect(run('Output -VaarrA;').end).toMatchObject({ kind: 'fault', line: 6 });
    expect(run('VaarrB -> !!VaarrA;').end).toMatchObject({ kind: 'fault', line: 6 });
    expect(run('Output 1 + -VaarrA;').end).toMatchObject({ kind: 'fault', line: 6 });
    expect(run('If (-VaarrA Ge 1); EndIf;').end).toMatchObject({ kind: 'fault', line: 6 });
  });

  it('only stops if the program gets there', () => {
    expect(run('If (0 == 1); Output -VaarrA; EndIf;\nOutput 1;')).toEqual({ output: ['1'], end: { kind: 'done' } });
  });

  it('stops when Input runs out', () => {
    expect(run('Input VaarrA;\nOutput VaarrA;\nInput VaarrB;\nOutput 2;', ['7'])).toEqual({
      output: ['7'],
      end: { kind: 'fault', message: 'Input on line 8 is waiting for a number. Add one to the input box.', line: 8 },
    });
  });

  it('caps output', () => {
    const lines: string[] = [];
    const main = 'For VaarrA; Output 123456789; VaarrA -> VaarrA + 1; Downto 0;';
    const result = compile(wrap(main));
    if (!result.ok) throw new Error(result.message);
    expect(runProgram(result.js, [], (text) => lines.push(text))).toEqual({ kind: 'limit' });
    expect(lines.join('').length).toBeLessThanOrEqual(OUTPUT_LIMIT);
  });

  it('turns any other failure into a plain message', () => {
    expect(runProgram('this is not javascript', [], () => {})).toEqual({
      kind: 'fault',
      message: 'The program could not run.',
      line: 0,
    });
  });
});

describe('line numbers', () => {
  it('keeps the original count in the message and the real line beside it', () => {
    const source = '/* a\nb\nc */\nProgram TestIk;\nVar;\nInteger 1;';
    expect(failure(source)).toMatchObject({
      message: 'Syntax error: 4 |p: 41: expected variable name',
      line: 6,
      countedLine: 4,
    });
  });

  it('leaves countedLine out of messages that quote no line', () => {
    expect(failure('Program TestIk; Var; Start;').countedLine).toBeUndefined();
  });

  it('survives very deep nesting with a plain message', () => {
    const terms = '1 + '.repeat(200_000);
    expect(failure(wrap(`Output ${terms}1;`)).message).toBe('Program is nested too deeply');
  });
});
