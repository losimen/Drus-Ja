import { describe, expect, it } from 'vitest';
import { tokenize } from './lexer';
import { parse, type Expr, type Node } from './parser';

const wrap = (main: string) => `Program TestIk;\nVar;\nInteger VaarrA 1;\nInteger VaarrB 2;\nStart;\n${main}\nFinish;\n`;

const parseMain = (main: string): Node[] => parse(tokenize(wrap(main))).slice(3);

/** Shows an expression's shape, with its implicit brackets written out. */
function shape(node: Expr): string {
  if (node.kind === 'number' || node.kind === 'variable') return node.token.value;
  if (node.kind === 'unary') return `${node.op.value}${shape(node.operand)}`;
  return `(${shape(node.left)} ${node.op.value} ${shape(node.right)})`;
}

function outputShape(expression: string): string {
  const [node] = parseMain(`Output ${expression};`);
  if (node.kind !== 'unary') throw new Error('Expected Output');
  return shape(node.operand);
}

describe('program structure', () => {
  it('parses nothing into nothing', () => {
    expect(parse([])).toEqual([]);
    expect(parse(tokenize('   \n/* only a comment */\n'))).toEqual([]);
  });

  it('puts the program name first, then the declarations', () => {
    const root = parse(tokenize(wrap('')));
    expect(root.map((node) => node.kind)).toEqual(['programName', 'init', 'init']);
  });

  it('does not treat the program name as a variable', () => {
    expect(() => parse(tokenize('Program TestIk;\nVar;\nStart;\nOutput TestIk;\nFinish;'))).toThrow(
      'Semantic error 4: variable TestIk is not declared',
    );
  });

  it('allows a variable with the same name as the program', () => {
    expect(parse(tokenize('Program TestIk;\nVar;\nInteger TestIk 1;\nStart;\nFinish;'))).toHaveLength(2);
  });

  it('allows empty Var and main blocks', () => {
    expect(parse(tokenize('Program TestIk; Var; Start; Finish;'))).toHaveLength(1);
  });

  it('ignores everything after Finish;', () => {
    expect(parse(tokenize('Program TestIk; Var; Start; Finish; Output Output ( 5 ;'))).toHaveLength(1);
  });

  it('accepts !! in place of ; after a declaration', () => {
    const root = parse(tokenize('Program TestIk; Var; Integer VaarrA 1!! Start; Finish;'));
    expect(root.map((node) => node.kind)).toEqual(['programName', 'init']);
  });

  it('allows a declaration to use an earlier name or itself', () => {
    const root = parse(tokenize('Program TestIk; Var; Integer VaarrA VaarrA; Integer VaarrB VaarrA; Start; Finish;'));
    expect(root[2]).toMatchObject({ kind: 'init', value: { kind: 'variable' } });
  });

  it('treats names as case sensitive, even though keywords are not', () => {
    expect(() => parse(tokenize('Program TestIk; Var; Integer VaarrA 1; Start; Output vaarra; Finish;'))).toThrow(
      'variable vaarra is not declared',
    );
  });
});

describe('expressions', () => {
  it('binds Mul, Div and Mod tighter than + and -', () => {
    expect(outputShape('1 + 2 Mul 3')).toBe('(1 + (2 Mul 3))');
    expect(outputShape('8 Div 2 Mod 3')).toBe('((8 Div 2) Mod 3)');
  });

  it('is left associative', () => {
    expect(outputShape('9 - 2 - 3')).toBe('((9 - 2) - 3)');
  });

  it('gives comparisons and logic the same level as + and -', () => {
    expect(outputShape('VaarrA == 1 && VaarrB == 2')).toBe('(((VaarrA == 1) && VaarrB) == 2)');
    expect(outputShape('VaarrA Ge VaarrB + 1')).toBe('((VaarrA Ge VaarrB) + 1)');
    expect(outputShape('VaarrA || VaarrB && 1')).toBe('((VaarrA || VaarrB) && 1)');
  });

  it('honours brackets', () => {
    expect(outputShape('(1 + 2) Mul 3')).toBe('((1 + 2) Mul 3)');
  });

  it('reads - and !! as unary on a name or a bracket', () => {
    expect(outputShape('-VaarrA')).toBe('-VaarrA');
    expect(outputShape('!!(VaarrA Ge 1)')).toBe('!!(VaarrA Ge 1)');
    expect(outputShape('2 Mul -VaarrA')).toBe('(2 Mul -VaarrA)');
  });

  it('reads -5 as a number, not a unary', () => {
    expect(outputShape('-5')).toBe('-5');
    expect(outputShape('VaarrA - -5')).toBe('(VaarrA - -5)');
  });

  it('allows only one unary in a row', () => {
    expect(() => outputShape('- -VaarrA')).toThrow('Syntax error at 6: unexpected token -');
    expect(() => outputShape('!! !!VaarrA')).toThrow('Syntax error at 6: unexpected token !!');
  });
});

describe('statements', () => {
  it('parses an assignment, even to a number', () => {
    expect(parseMain('VaarrA -> 5;')[0]).toMatchObject({ kind: 'bin', op: { type: 'ASSIGMENT' } });
    expect(parseMain('5 -> VaarrA;')[0]).toMatchObject({ kind: 'bin', left: { kind: 'number' } });
  });

  it('parses Input with any expression, and Output', () => {
    expect(parseMain('Input VaarrA;')[0]).toMatchObject({ kind: 'unary', op: { type: 'INPUT' } });
    expect(parseMain('Input VaarrA + 1;')[0]).toMatchObject({ operand: { kind: 'bin' } });
    expect(parseMain('Output 1;')[0]).toMatchObject({ kind: 'unary', op: { type: 'OUTPUT' } });
  });

  it('parses For with names or numbers at both ends', () => {
    const [node] = parseMain('For VaarrA; Output 1; Output 2; Downto VaarrB;');
    expect(node).toMatchObject({ kind: 'for', start: { kind: 'variable' }, end: { kind: 'variable' } });
    expect(node.kind === 'for' && node.body).toHaveLength(2);
    expect(parseMain('For 5; Downto 1;')[0]).toMatchObject({ start: { kind: 'number' } });
  });

  it('allows an empty For body', () => {
    expect(parseMain('For VaarrA; Downto 1;')[0]).toMatchObject({ body: [] });
  });

  it('parses If with and without Else', () => {
    const [withElse] = parseMain('If (VaarrA Ge 1); Output 1; Else; Output 2; Output 3; EndIf;');
    expect(withElse.kind === 'if' && withElse.ifBody).toHaveLength(1);
    expect(withElse.kind === 'if' && withElse.elseBody).toHaveLength(2);
    expect(parseMain('If (VaarrA Ge 1); Output 1; EndIf;')[0]).toMatchObject({ elseBody: [] });
  });

  it('allows an empty If with no Else, and an empty Else', () => {
    expect(parseMain('If (VaarrA Ge 1); EndIf;')[0]).toMatchObject({ ifBody: [], elseBody: [] });
    expect(parseMain('If (VaarrA Ge 1); Output 1; Else; EndIf;')[0]).toMatchObject({ elseBody: [] });
  });

  it('nests', () => {
    const [node] = parseMain('If (1 == 1); For VaarrA; If (2 == 2); Output 1; EndIf; Downto 1; EndIf;');
    expect(node.kind === 'if' && node.ifBody[0].kind).toBe('for');
  });

  it('keeps the condition to the brackets after If', () => {
    expect(() => parseMain('If (VaarrA) + 1; EndIf;')).toThrow('expected SEMICOLON');
  });
});
