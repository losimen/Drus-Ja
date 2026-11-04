import { describe, expect, it } from 'vitest';
import { compile, generate } from './codegen';
import { tokenize } from './lexer';
import { parse } from './parser';
import { atoi, runProgram } from './runtime';

function js(source: string): string {
  const result = compile(source);
  if (!result.ok) throw new Error(result.message);
  return result.js;
}

function run(source: string, input: string[] = []): string[] {
  let text = '';
  const end = runProgram(js(source), input, (chunk) => (text += chunk));
  if (end.kind !== 'done') throw new Error(JSON.stringify(end));
  return text.trimEnd().split('\n').filter(Boolean);
}

const vars = `Integer Aaaaaa 1;
Integer Bbbbbb 2;
Integer Cccccc 3;`;

const wrap = (main: string) => `Program TestIk;\nVar;\n${vars}\nStart;\n${main}\nFinish;\n`;

/** Runs `If (condition)` and says which branch was taken. */
function taken(condition: string, values: [number, number, number] = [1, 2, 3]): 'if' | 'else' {
  const program = `Program TestIk;
Var;
Integer Aaaaaa ${values[0]};
Integer Bbbbbb ${values[1]};
Integer Cccccc ${values[2]};
Start;
If (${condition}); Output 1; Else; Output 0; EndIf;
Finish;`;
  return run(program)[0] === '1' ? 'if' : 'else';
}

const T = '(1 == 1)';
const F = '(1 == 2)';

describe('generated code', () => {
  it('matches a hand-written translation of the README sample', () => {
    const source = 'Program TestIk;\nVar;\n   Integer VaarrA 1;\nStart;\n    Output VaarrA;\nFinish;\n';
    expect(js(source)).toBe('// Program TestIk\nlet v_VaarrA = 1;\nout(v_VaarrA);\n');
  });

  it('matches a hand-written translation of a loop and a branch', () => {
    const source = wrap('For Aaaaaa;\nIf (Aaaaaa Ge Bbbbbb);\nOutput Aaaaaa;\nElse;\nOutput 0;\nEndIf;\nDownto 1;');
    expect(js(source)).toBe(
      `// Program TestIk
let v_Aaaaaa = 1;
let v_Bbbbbb = 2;
let v_Cccccc = 3;
for (; v_Aaaaaa >= 1; v_Aaaaaa = v_Aaaaaa - 1 | 0) {
  if (v_Aaaaaa > v_Bbbbbb) {
    out(v_Aaaaaa);
  } else {
    out(0);
  }
}
`,
    );
  });

  it('writes && and || chains as plain tests', () => {
    expect(js(wrap('If ((Aaaaaa == 1) && (Bbbbbb == 2)); EndIf;'))).toContain('if (v_Aaaaaa === 1 && v_Bbbbbb === 2) {');
    expect(js(wrap('If ((Aaaaaa == 1) || (Bbbbbb == 2)); EndIf;'))).toContain('if (v_Aaaaaa === 1 || v_Bbbbbb === 2) {');
  });

  it('falls back to labelled jumps for a mix that does not reduce to a test', () => {
    const code = js(wrap('If ((Aaaaaa == 1) && (Bbbbbb == 2) || (Cccccc == 3)); Output 1; EndIf;'));
    expect(code).toContain('else_1: {');
    expect(code).toContain('body_1: {');
    expect(code).toContain('break if_1;');
  });

  it('never emits comments from the source', () => {
    expect(js(`/* alert(1) */\n${wrap('/* fetch("x") */\nOutput 1;')}`)).not.toMatch(/alert|fetch/);
  });
});

describe('sandbox', () => {
  it.each(['return', 'delete', 'typeof', 'import', 'export', 'switch', 'static', 'public'])(
    'keeps the JS keyword %s harmless as a name',
    (name) => {
      const program = `Program TestIk;\nVar;\nInteger ${name} 7;\nStart;\nOutput ${name};\nFinish;`;
      expect(run(program)).toEqual(['7']);
      expect(js(program)).toContain(`v_${name}`);
    },
  );

  it.each(['window', 'global', 'parent', 'Object', 'String', 'Number', 'Symbol', 'origin'])(
    'cannot reach the global %s',
    (name) => {
      const code = js(`Program TestIk;\nVar;\nInteger ${name} 7;\nStart;\n${name} -> 8;\nOutput ${name};\nFinish;`);
      expect(code.replaceAll(`v_${name}`, '')).not.toContain(name);
    },
  );

  it('uses only prefixed names, helpers and JS it wrote itself', () => {
    const code = js(wrap('Input Aaaaaa;\nOutput Aaaaaa Mul 2 Div 3 Mod 4;\nIf (Aaaaaa Ge 1); Output -Bbbbbb; EndIf;'));
    const words = new Set(code.replace(/\/\/.*$/gm, '').match(/[A-Za-z_][A-Za-z_0-9]*/g));
    for (const word of words) {
      expect(word).toMatch(/^(v_[A-Za-z]{6}|let|for|if|else|break|out|read|div|mod|stale|Math|imul)$/);
    }
  });

  it('re-prints numbers instead of copying them', () => {
    expect(js(wrap('Output 007;'))).toContain('out(7);');
  });

  it('refuses a name that did not come from the lexer', () => {
    const tokens = tokenize('Program TestIk; Var; Integer VaarrA 1; Start; Finish;');
    const name = tokens.findIndex((token) => token.value === 'VaarrA');
    tokens[name].value = 'x=fetch("//evil")';
    expect(() => generate(parse(tokens))).toThrow('unsafe identifier');
  });
});

describe('arithmetic', () => {
  it('computes the basics', () => {
    expect(run(wrap('Output 2 + 3;\nOutput 2 - 3;\nOutput 2 Mul 3;\nOutput 7 Div 2;\nOutput 7 Mod 2;'))).toEqual([
      '5',
      '-1',
      '6',
      '3',
      '1',
    ]);
  });

  it('truncates Div toward zero, like idiv', () => {
    expect(run(wrap('Output -7 Div 2;\nOutput 7 Div -2;'))).toEqual(['-3', '-3']);
  });

  it('gives Mod the sign of the dividend, like idiv', () => {
    expect(run(wrap('Output -7 Mod 2;\nOutput 7 Mod -2;\nOutput -6 Mod 3;'))).toEqual(['-1', '1', '0']);
  });

  it('wraps at 32 bits', () => {
    expect(run(wrap('Output 2147483647 + 1;'))).toEqual(['-2147483648']);
    expect(run(wrap('Output -2147483648 - 1;'))).toEqual(['2147483647']);
    expect(run(wrap('Output 65536 Mul 65536;'))).toEqual(['0']);
    expect(run(wrap('Output 2147483647 Mul 2147483647;'))).toEqual(['1']);
  });

  it('prints leading zeros away', () => {
    expect(run(wrap('Output 0010;'))).toEqual(['10']);
  });
});

describe('variables', () => {
  it('copies the value when one name initialises another', () => {
    const program = 'Program TestIk;\nVar;\nInteger Aaaaaa 5;\nInteger Bbbbbb Aaaaaa;\nStart;\nOutput Bbbbbb;\nFinish;';
    expect(run(program)).toEqual(['5']);
  });

  it('starts a self-initialised name at zero', () => {
    const program = 'Program TestIk;\nVar;\nInteger Aaaaaa Aaaaaa;\nStart;\nOutput Aaaaaa;\nFinish;';
    expect(run(program)).toEqual(['0']);
  });
});

describe('Input', () => {
  it('reads one line per statement', () => {
    expect(run(wrap('Input Aaaaaa;\nInput Bbbbbb;\nOutput Aaaaaa + Bbbbbb;'), ['40', '2'])).toEqual(['42']);
  });

  it('allows brackets around the name', () => {
    expect(run(wrap('Input (Aaaaaa);\nOutput Aaaaaa;'), ['9'])).toEqual(['9']);
  });

  it('reads like atoi', () => {
    expect(atoi('42')).toBe(42);
    expect(atoi('  -7')).toBe(-7);
    expect(atoi('+7')).toBe(7);
    expect(atoi('12abc')).toBe(12);
    expect(atoi('abc')).toBe(0);
    expect(atoi('')).toBe(0);
    expect(atoi('1 2')).toBe(1);
    expect(atoi('99999999999')).toBe(2147483647);
    expect(atoi('-99999999999')).toBe(-2147483648);
  });
});

describe('For', () => {
  it('runs down to the limit, inclusive', () => {
    const program = 'Program TestIk;\nVar;\nInteger Aaaaaa 3;\nStart;\nFor Aaaaaa;\nOutput Aaaaaa;\nDownto 1;\nFinish;';
    expect(run(program)).toEqual(['3', '2', '1']);
  });

  it('does not run if the variable already starts below the limit', () => {
    expect(run(wrap('For Aaaaaa;\nOutput 9;\nDownto 2;'))).toEqual([]);
  });

  it('leaves the variable one below the limit', () => {
    const program = 'Program TestIk;\nVar;\nInteger Aaaaaa 3;\nStart;\nFor Aaaaaa;\nDownto 1;\nOutput Aaaaaa;\nFinish;';
    expect(run(program)).toEqual(['0']);
  });

  it('rereads the variable and the limit on every pass', () => {
    const program = `Program TestIk;
Var;
Integer Aaaaaa 9;
Integer Bbbbbb 1;
Start;
For Aaaaaa;
    Output Aaaaaa;
    Bbbbbb -> Bbbbbb + 3;
Downto Bbbbbb;
Finish;`;
    expect(run(program)).toEqual(['9', '8', '7']);
  });

  it('lets the body change the counter', () => {
    const program = 'Program TestIk;\nVar;\nInteger Aaaaaa 9;\nStart;\nFor Aaaaaa;\nOutput Aaaaaa;\nAaaaaa -> Aaaaaa - 3;\nDownto 1;\nFinish;';
    expect(run(program)).toEqual(['9', '5', '1']);
  });
});

describe('conditions', () => {
  it('compares with == and !=', () => {
    expect(taken('Aaaaaa == 1')).toBe('if');
    expect(taken('Aaaaaa == 2')).toBe('else');
    expect(taken('Aaaaaa != 2')).toBe('if');
    expect(taken('Aaaaaa != 1')).toBe('else');
  });

  it('makes Ge and Le strict on their own', () => {
    expect(taken('2 Ge 1')).toBe('if');
    expect(taken('1 Ge 1')).toBe('else');
    expect(taken('1 Le 2')).toBe('if');
    expect(taken('1 Le 1')).toBe('else');
  });

  it('makes Ge and Le strict under &&', () => {
    expect(taken('(1 Ge 1) && (1 == 1)')).toBe('else');
    expect(taken('(1 Le 1) && (1 == 1)')).toBe('else');
  });

  it('makes Ge and Le inclusive under ||', () => {
    expect(taken('(1 Ge 1) || (1 == 2)')).toBe('if');
    expect(taken('(1 Le 1) || (1 == 2)')).toBe('if');
  });

  it('computes arithmetic on both sides of a comparison', () => {
    expect(taken('Aaaaaa + Bbbbbb == Cccccc')).toBe('if');
    expect(taken('Aaaaaa Mul 2 == Bbbbbb')).toBe('if');
  });

  it('compares as signed 32-bit values', () => {
    expect(taken('-1 Le 1')).toBe('if');
    expect(taken('2147483647 + 1 Le 0')).toBe('if');
  });

  it('flips a comparison with !!', () => {
    expect(taken('!!(1 == 1)')).toBe('else');
    expect(taken('!!(1 != 1)')).toBe('if');
  });

  it('leaves the equal case out of a negated Ge or Le', () => {
    expect(taken('!!(1 Ge 1)')).toBe('else');
    expect(taken('!!(1 Le 1)')).toBe('else');
    expect(taken('!!(1 Ge 2)')).toBe('if');
    expect(taken('!!(2 Le 1)')).toBe('if');
  });

  it('includes the equal case in a negated Ge or Le under ||', () => {
    expect(taken('(!!(1 Ge 1)) || (1 == 2)')).toBe('if');
    expect(taken('(!!(1 Le 1)) || (1 == 2)')).toBe('if');
  });

  it('runs && as expected for two tests', () => {
    expect(taken(`${T} && ${T}`)).toBe('if');
    expect(taken(`${T} && ${F}`)).toBe('else');
    expect(taken(`${F} && ${T}`)).toBe('else');
  });

  it('runs || as expected for two tests', () => {
    expect(taken(`${F} || ${T}`)).toBe('if');
    expect(taken(`${T} || ${F}`)).toBe('if');
    expect(taken(`${F} || ${F}`)).toBe('else');
  });

  it('never reaches the third test of a || chain', () => {
    expect(taken(`${F} || ${F} || ${T}`)).toBe('else');
  });

  it('does not evaluate that third test at all', () => {
    expect(taken(`${F} || ${F} || (1 Div 0 == 1)`)).toBe('else');
  });

  it('turns (a && b) || c into a && b && c', () => {
    expect(taken(`(${T} && ${T}) || ${F}`)).toBe('else');
    expect(taken(`(${T} && ${T}) || ${T}`)).toBe('if');
  });

  it('drops c from (a || b) && c', () => {
    expect(taken(`(${T} || ${F}) && ${F}`)).toBe('if');
  });

  it('keeps a && (b || c) correct', () => {
    expect(taken(`${T} && (${F} || ${T})`)).toBe('if');
    expect(taken(`${F} && (${T} || ${T})`)).toBe('else');
  });

  it('makes a || (b && c) go to else unless a holds', () => {
    expect(taken(`${F} || (${T} && ${T})`)).toBe('else');
    expect(taken(`${T} || (${T} && ${T})`)).toBe('if');
  });

  it('flips the tests under !! but leaves && and || unswapped', () => {
    expect(taken(`!!(${T} && ${F})`)).toBe('else');
    expect(taken(`!!(${F} && ${F})`)).toBe('if');
    expect(taken(`!!(${T} || ${F})`)).toBe('if');
    expect(taken(`!!(${T} || ${T})`)).toBe('else');
  });

  it('cancels a double !!', () => {
    expect(taken(`!!(!!${T})`)).toBe('if');
  });

  it('always takes the body for an arithmetic condition', () => {
    expect(taken('Aaaaaa + 1')).toBe('if');
    expect(taken('Aaaaaa - 1')).toBe('if');
    expect(taken('0 Mul 5')).toBe('if');
  });

  it('still computes that arithmetic, so it can stop the program', () => {
    expect(() => taken('1 Div 0')).toThrow('integer divide by zero');
  });

  it('always takes the body for a unary minus', () => {
    expect(taken('-Aaaaaa')).toBe('if');
    expect(taken(`!!(-Aaaaaa)`)).toBe('if');
  });
});

describe('the sample programs in the repo', () => {
  it('linear.k09', () => {
    const source = `/* Linear algorithm */

Program Pfirst;
Var;
   Integer VaarrA 4;
   Integer VaarrB 2;

   Integer VaarrX 0;
   Integer VaarrY 0;
Start;
    Input VaarrA;
    Input VaarrB;

    Output VaarrA;
    Output VaarrB;

    Output VaarrA + VaarrB;
    Output VaarrA - VaarrB;
    Output VaarrA Mul VaarrB;
    Output VaarrA Div VaarrB;
    Output VaarrA Mod VaarrB;

    VaarrX -> (VaarrA - VaarrB) Mul 10 + (VaarrA + VaarrB) Div 10;
    VaarrY -> VaarrX + VaarrX Mod 10;

    Output VaarrX;
    Output VaarrY;
Finish;
`;
    expect(run(source, ['17', '5'])).toEqual(['17', '5', '22', '12', '85', '3', '2', '122', '124']);
  });

  it('loop.k09', () => {
    const source = `/* Loop */

Program Pthird;
Var;
    Integer VaarrA 3;
    Integer VaarrB 11;
    Integer ConstB 0;
    Integer VaarrX 0;

Start;
    Input VaarrA;
    Input VaarrB;

    ConstB -> VaarrB;

    For VaarrB;
        Output VaarrB Mul VaarrB;
    Downto VaarrA;

    For VaarrA;
        VaarrB -> ConstB;
        For VaarrB;
            VaarrX -> VaarrX + 1;
        Downto 1;
    Downto 1;

    Output VaarrX;

Finish;
`;
    expect(run(source, ['3', '5'])).toEqual(['25', '16', '9', '15']);
  });
});
