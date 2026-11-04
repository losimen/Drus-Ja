import { describe, expect, it } from 'vitest';
import { DrusError, tokenize } from './lexer';

const types = (source: string) => tokenize(source).map((token) => token.type);
const values = (source: string) => tokenize(source).map((token) => token.value);

describe('tokens', () => {
  it('reads the README sample', () => {
    expect(types('Program TestIk;\nVar;\n   Integer VaarrA 1;\nStart;\n    Output VaarrA;\nFinish;\n')).toEqual([
      'PROGRAM',
      'VARIABLE',
      'SEMICOLON',
      'VARBLOCK',
      'SEMICOLON',
      'DATATYPE',
      'VARIABLE',
      'NUMBER',
      'SEMICOLON',
      'START',
      'SEMICOLON',
      'OUTPUT',
      'VARIABLE',
      'SEMICOLON',
      'FINISH',
      'SEMICOLON',
    ]);
  });

  it('knows every keyword and operator', () => {
    expect(types('Ge Le Mul Div Mod For DownTo If Else EndIf -> + - ( ) == != && || !! */')).toEqual([
      'GREATER',
      'LESS',
      'MULTIPLY',
      'DIVIDE',
      'MOD',
      'STARTCYCLE',
      'ENDCYCLE',
      'STARTIF',
      'STARTELSE',
      'ENDIF',
      'ASSIGMENT',
      'PLUS',
      'MINUS',
      'LPAREN',
      'RPAREN',
      'EQUAL',
      'NOTEQUAL',
      'AND',
      'OR',
      'NOT',
      'EndComment',
    ]);
  });

  it('ignores keyword case but keeps it in the value', () => {
    expect(types('pRoGrAm OUTPUT downto eNdIf')).toEqual(['PROGRAM', 'OUTPUT', 'ENDCYCLE', 'ENDIF']);
    expect(values('OUTPUT')).toEqual(['OUTPUT']);
  });

  it('records the line, the real line and the offset', () => {
    expect(tokenize('Start;\n  Finish').at(-1)).toEqual({
      type: 'FINISH',
      value: 'Finish',
      line: 2,
      srcLine: 2,
      pos: 9,
    });
  });

  it('reads CRLF as one line break, as Windows text mode does', () => {
    const last = tokenize('Start;\r\n  Finish').at(-1)!;
    expect([last.line, last.pos]).toEqual([2, 9]);
  });
});

describe('names', () => {
  it('takes exactly six letters of either case', () => {
    expect(tokenize('abcdef')[0]).toMatchObject({ type: 'VARIABLE', value: 'abcdef' });
    expect(tokenize('ABCDEF')[0]).toMatchObject({ type: 'VARIABLE', value: 'ABCDEF' });
  });

  it('rejects fewer than six letters', () => {
    expect(() => tokenize('Abcde;')).toThrow('Undefined token A at 1 line');
  });

  it('rejects a digit inside a name', () => {
    expect(() => tokenize('Abcde1')).toThrow('Undefined token A at 1 line');
  });

  it('cuts a longer word at six letters and carries on', () => {
    expect(values('AbcdefAbcdef')).toEqual(['Abcdef', 'Abcdef']);
    expect(() => tokenize('Abcdefg')).toThrow('Undefined token g at 1 line');
  });

  it('lets a keyword take the front of a word, with no word boundary', () => {
    expect(types('OutputVaarrA')).toEqual(['OUTPUT', 'VARIABLE']);
    expect(types('LeAbcdef')).toEqual(['LESS', 'VARIABLE']);
  });

  it('treats Variab, Getter, Letter and Modify as keyword plus leftovers', () => {
    expect(() => tokenize('Variab')).toThrow('Undefined token i at 1 line');
    expect(() => tokenize('Getter')).toThrow('Undefined token t at 1 line');
    expect(() => tokenize('Letter')).toThrow('Undefined token t at 1 line');
    expect(() => tokenize('Modify')).toThrow('Undefined token y at 1 line');
  });
});

describe('numbers', () => {
  it('keeps a leading minus inside the number', () => {
    expect(tokenize('-12')[0]).toMatchObject({ type: 'NUMBER', value: '-12' });
  });

  it('reads 5-3 as two numbers', () => {
    expect(types('5-3')).toEqual(['NUMBER', 'NUMBER']);
    expect(values('5-3')).toEqual(['5', '-3']);
  });

  it('reads 5 - 3 as a subtraction', () => {
    expect(types('5 - 3')).toEqual(['NUMBER', 'MINUS', 'NUMBER']);
  });

  it('prefers -> to a minus', () => {
    expect(types('VaarrA->-5')).toEqual(['VARIABLE', 'ASSIGMENT', 'NUMBER']);
  });
});

describe('characters outside the language', () => {
  it.each(['*', '/', '=', '!', '<', '>', '%', '&', '|', '_', '"', '.', ',', 'я'])('refuses %s', (char) => {
    expect(() => tokenize(char)).toThrow(`Undefined token ${char} at 1 line`);
  });

  it('refuses a tab, because only space and newline are skipped', () => {
    expect(() => tokenize('\tStart;')).toThrow('Undefined token \t at 1 line');
  });

  it('checks the whole file before any parsing', () => {
    expect(() => tokenize('Finish; ?')).toThrow('Undefined token ?');
  });

  it('gives the error a real line', () => {
    try {
      tokenize('Start;\nFinish;\n?');
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(DrusError);
      expect(error).toMatchObject({ line: 3, countedLine: 3 });
    }
  });
});

describe('comments', () => {
  it('skips a comment', () => {
    expect(types('/* Hello? */\nStart')).toEqual(['START']);
  });

  it('skips the character straight after the closing mark', () => {
    expect(types('/* a */ Start')).toEqual(['START']);
    expect(types('/* a */XStart')).toEqual(['START']);
    expect(() => tokenize('/* a */Start')).toThrow('Undefined token t at');
  });

  it('counts a one-line comment followed by a newline correctly', () => {
    expect(tokenize('/* a */\nStart')[0]).toMatchObject({ line: 2, srcLine: 2 });
  });

  it('counts a multi-line comment as one line, so the original line number falls behind', () => {
    expect(tokenize('/* a\nb\nc */\nStart')[0]).toMatchObject({ line: 2, srcLine: 4 });
  });

  it('counts a line too many when a space follows the comment', () => {
    expect(tokenize('/* a */ \nStart')[0]).toMatchObject({ line: 3, srcLine: 2 });
  });

  it('runs to the end of the file when it is never closed', () => {
    expect(types('Start; /* Finish;')).toEqual(['START', 'SEMICOLON']);
  });

  it('does not nest', () => {
    expect(types('/* /* */\nStart')).toEqual(['START']);
  });

  it('keeps a closing mark outside a comment as a token', () => {
    expect(types('*/')).toEqual(['EndComment']);
  });

  it('can close at the very end of the file', () => {
    expect(types('Start /* a */')).toEqual(['START']);
  });
});
