// Port of LexicalAnalyzer.cpp and TokenTypeList.cpp from github.com/losimen/Drus-Ja.
// The token table order is significant and copied as is: the first regex that
// matches wins, and none of them has a word boundary.

export type TokenType =
  | 'PROGRAM'
  | 'VARBLOCK'
  | 'START'
  | 'FINISH'
  | 'INPUT'
  | 'OUTPUT'
  | 'DATATYPE'
  | 'GREATER'
  | 'LESS'
  | 'MULTIPLY'
  | 'DIVIDE'
  | 'MOD'
  | 'STARTCYCLE'
  | 'ENDCYCLE'
  | 'STARTIF'
  | 'STARTELSE'
  | 'ENDIF'
  | 'VARIABLE'
  | 'NUMBER'
  | 'ASSIGMENT' // Spelled this way in TokenType.h.
  | 'SEMICOLON'
  | 'PLUS'
  | 'MINUS'
  | 'LPAREN'
  | 'RPAREN'
  | 'EQUAL'
  | 'NOTEQUAL'
  | 'AND'
  | 'OR'
  | 'NOT'
  | 'StartComment'
  | 'EndComment'
  | 'NEWLINE'
  | 'SPACE'
  | 'EOF'; // Not in the original. See `Parser.current`.

export interface Token {
  type: TokenType;
  value: string;
  /** The line counter the C++ keeps. It drifts around comments, and error text quotes it. */
  line: number;
  /** The real line in the editor. */
  srcLine: number;
  /** Offset into the source, printed as `|p:` in some errors. */
  pos: number;
}

/** A compile error in the language's own words. */
export class DrusError extends Error {
  constructor(
    message: string,
    /** The real line, for marking the editor. */
    readonly line: number,
    /** The number quoted in `message`, when there is one and it comes from the C++ counter. */
    readonly countedLine?: number,
  ) {
    super(message);
  }
}

// Same regexes as the C++, ECMAScript and icase. `y` replaces the leading ^ the
// C++ prepends, and it also replaces the second ^ inside VARIABLE and NUMBER.
const TOKEN_TABLE: [TokenType, RegExp][] = [
  ['PROGRAM', /Program/iy],
  ['VARBLOCK', /Var/iy],
  ['START', /Start/iy],
  ['FINISH', /Finish/iy],
  ['INPUT', /Input/iy],
  ['OUTPUT', /Output/iy],
  ['DATATYPE', /Integer/iy],
  ['GREATER', /Ge/iy],
  ['LESS', /Le/iy],
  ['MULTIPLY', /Mul/iy],
  ['DIVIDE', /Div/iy],
  ['MOD', /Mod/iy],
  ['STARTCYCLE', /For/iy],
  ['ENDCYCLE', /DownTo/iy],
  ['STARTIF', /If/iy],
  ['STARTELSE', /Else/iy],
  ['ENDIF', /EndIf/iy],
  ['VARIABLE', /(?=[A-Z])([a-z]|[A-Z]){6}/iy],
  ['NUMBER', /-?[0-9]\d*/iy],
  ['ASSIGMENT', /->/iy],
  ['SEMICOLON', /;/iy],
  ['PLUS', /\+/iy],
  ['MINUS', /-/iy],
  ['LPAREN', /\(/iy],
  ['RPAREN', /\)/iy],
  ['EQUAL', /==/iy],
  ['NOTEQUAL', /!=/iy],
  ['AND', /&&/iy],
  ['OR', /\|\|/iy],
  ['NOT', /!!/iy],
  ['StartComment', /\/\*/iy],
  ['EndComment', /\*\//iy],
  ['NEWLINE', /\r/iy],
  ['SPACE', / /iy],
];

export function tokenize(source: string): Token[] {
  // Windows text mode reads CRLF as LF. analyze() then turns every LF into CR.
  const code = source.replace(/\r\n/g, '\n').replace(/\n/g, '\r');
  const tokens: Token[] = [];

  let pos = 0;
  let line = 1;
  let isComment = false;

  let srcLine = 1;
  let counted = 0;
  const realLine = (at: number) => {
    for (; counted < at; counted++) if (code[counted] === '\r') srcLine++;
    return srcLine;
  };

  while (pos < code.length) {
    if (isComment) {
      // The C++ stops this scan at '\n', but no '\n' is left by now, so it runs
      // to the closing */ or to the end of the file, which it accepts silently.
      const end = code.indexOf('*/', pos);
      if (end < 0) break;
      isComment = false;
      // One line counted per comment, however many it spans, and the character
      // after */ is skipped unread. Both come from the same two lines of C++.
      line++;
      pos = end + 3;
      continue;
    }

    let type: TokenType | null = null;
    let length = 0;
    for (const [candidate, regex] of TOKEN_TABLE) {
      regex.lastIndex = pos;
      const found = regex.exec(code);
      if (found) {
        type = candidate;
        length = found[0].length;
        break;
      }
    }

    if (type === null) {
      const bad = String.fromCodePoint(code.codePointAt(pos)!);
      throw new DrusError(`Undefined token ${bad} at ${line} line`, realLine(pos), line);
    }

    const start = pos;
    pos += length;

    if (type === 'NEWLINE') line++;
    else if (type === 'StartComment') isComment = true;
    else if (type !== 'SPACE') {
      tokens.push({ type, value: code.slice(start, pos), line, srcLine: realLine(start), pos: start });
    }
  }

  return tokens;
}
