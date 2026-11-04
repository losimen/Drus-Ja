// Port of SyntaxAnalyzer.cpp and SemanticAnalyzer.cpp. Error text is the original's.

import { DrusError, type Token, type TokenType } from './lexer';

export interface NumberNode {
  kind: 'number';
  token: Token;
}
export interface VariableNode {
  kind: 'variable';
  token: Token;
}
export interface BinNode {
  kind: 'bin';
  op: Token;
  left: Expr;
  right: Expr;
}
export interface UnaryNode {
  kind: 'unary';
  op: Token;
  operand: Expr;
}
export type Expr = NumberNode | VariableNode | BinNode | UnaryNode;

export interface ProgramNameNode {
  kind: 'programName';
  token: Token;
}
export interface InitNode {
  kind: 'init';
  token: Token;
  value: NumberNode | VariableNode;
}
export interface ForNode {
  kind: 'for';
  token: Token;
  start: NumberNode | VariableNode;
  end: NumberNode | VariableNode;
  body: Node[];
}
export interface IfNode {
  kind: 'if';
  token: Token;
  condition: Expr;
  ifBody: Node[];
  elseBody: Node[];
}
export type Node = ProgramNameNode | InitNode | ForNode | IfNode | BinNode | UnaryNode;

class Parser {
  private pos = 0;
  private isVar = false;
  private isStart = false;
  private isFinish = false;
  private readonly declared = new Set<string>();

  constructor(private readonly tokens: Token[]) {}

  /**
   * tokens[pos]. The C++ reads past the end of the vector here, which is undefined
   * behaviour, so at the end of the file this returns the last token's position.
   */
  private get current(): Token {
    const token = this.tokens[this.pos];
    if (token) return token;
    const last = this.tokens[this.tokens.length - 1];
    return { ...last, type: 'EOF', value: '' };
  }

  private match(...expected: TokenType[]): Token | null {
    const token = this.tokens[this.pos];
    if (token && expected.includes(token.type)) {
      this.pos++;
      return token;
    }
    return null;
  }

  private require(...expected: TokenType[]): Token {
    const token = this.match(...expected);
    if (token) return token;
    const { line, pos, srcLine } = this.current;
    throw new DrusError(`Syntax error ${line} |p: ${pos}: expected ${expected[0]}`, srcLine, line);
  }

  parseCode(): Node[] {
    const root: Node[] = [];

    if (this.tokens.length === 0) return root;

    if (this.tokens[0].type === 'PROGRAM') {
      this.pos++;
      const programName = this.require('VARIABLE');
      root.push({ kind: 'programName', token: programName });
      this.require('SEMICOLON');

      this.require('VARBLOCK');
      this.require('SEMICOLON');
      this.isVar = true;
    }

    while (this.pos < this.tokens.length && !this.isFinish) {
      let node: Node;

      if (this.isVar && !this.isStart && !this.isFinish) {
        if (this.match('START')) {
          this.require('SEMICOLON');
          this.isStart = true;
          continue;
        }

        node = this.parseVariableBlock();
        // `!!` closes a declaration as well as `;` does. It is in the C++ too.
        this.require('SEMICOLON', 'NOT');
      } else if (this.isVar && this.isStart && !this.isFinish) {
        if (this.match('FINISH')) {
          this.require('SEMICOLON');
          this.isFinish = true;
          continue;
        }

        node = this.parseMainBlock();
        this.require('SEMICOLON');
      } else {
        throw new DrusError('Syntax error: invalid program structure', this.tokens[0].srcLine);
      }

      root.push(node);
    }

    // Tokens after `Finish;` are ignored: the loop above just stops.
    if (this.isFinish) return root;
    throw new DrusError('Syntax error: expected finish', this.current.srcLine);
  }

  private parseMainBlock(): Node {
    const io = this.match('INPUT', 'OUTPUT');
    if (io) return { kind: 'unary', op: io, operand: this.parseExpression() };

    const stCycle = this.match('STARTCYCLE');
    if (stCycle) {
      const start = this.parseVariableOrNumber();
      this.require('SEMICOLON');

      const body: Node[] = [];
      while (this.current.type !== 'ENDCYCLE') {
        // The C++ tests pos > size here, one too late to fire before its
        // out-of-bounds read. >= gives the error it was written to give.
        if (this.pos >= this.tokens.length) {
          throw new DrusError('Syntax error undefined cycle', stCycle.srcLine);
        }
        const node = this.parseMainBlock();
        this.require('SEMICOLON');
        body.push(node);
      }

      this.match('ENDCYCLE');
      return { kind: 'for', token: stCycle, start, end: this.parseVariableOrNumber(), body };
    }

    const stIf = this.match('STARTIF');
    if (stIf) {
      let isElse = false;
      const ifBody: Node[] = [];
      const elseBody: Node[] = [];

      this.require('LPAREN');
      const condition = this.parseExpression();
      this.require('RPAREN');
      this.require('SEMICOLON');

      while (this.current.type !== 'ENDIF') {
        if (this.pos >= this.tokens.length) {
          throw new DrusError('Syntax error undefined if', stIf.srcLine);
        }

        const node = this.parseMainBlock();
        this.require('SEMICOLON');

        if (isElse) {
          elseBody.push(node);
        } else {
          ifBody.push(node);

          // Only looked for after a statement, so an empty if-body cannot have an Else.
          if (this.current.type === 'STARTELSE') {
            isElse = true;
            this.pos++;
            this.require('SEMICOLON');
          }
        }
      }

      this.match('ENDIF');
      return { kind: 'if', token: stIf, condition, ifBody, elseBody };
    }

    const variable = this.parseVariableOrNumber();
    const assign = this.match('ASSIGMENT');
    if (assign) {
      return { kind: 'bin', op: assign, left: variable, right: this.parseExpression() };
    }

    const { line, srcLine } = this.current;
    throw new DrusError(`Syntax error ${line}: expected expression`, srcLine, line);
  }

  private parseVariableOrNumber(): NumberNode | VariableNode {
    const number = this.match('NUMBER');
    if (number) return { kind: 'number', token: number };

    const variable = this.match('VARIABLE');
    if (variable) {
      if (this.declared.has(variable.value)) return { kind: 'variable', token: variable };
      const { line, srcLine, value } = variable;
      throw new DrusError(`Semantic error ${line}: variable ${value} is not declared`, srcLine, line);
    }

    const { line, srcLine } = this.current;
    throw new DrusError(`Syntax error: ${line}: expected variable or number`, srcLine, line);
  }

  private parseVariableBlock(): InitNode {
    if (!this.match('DATATYPE')) {
      const { line, pos, srcLine } = this.current;
      throw new DrusError(`Syntax error: ${line} |p: ${pos}: expected data type`, srcLine, line);
    }

    const variable = this.match('VARIABLE');
    if (!variable) {
      const { line, pos, srcLine } = this.current;
      throw new DrusError(`Syntax error: ${line} |p: ${pos}: expected variable name`, srcLine, line);
    }

    if (this.declared.has(variable.value)) {
      // The C++ has already moved on, so this quotes the token after the name.
      const { line, pos, value } = this.current;
      throw new DrusError(
        `Syntax error: ${line} |p: ${pos}: variable ${value} is already declared`,
        variable.srcLine,
        line,
      );
    }

    // Added before the initial value is read, so a name may initialise itself.
    this.declared.add(variable.value);
    return { kind: 'init', token: variable, value: this.parseVariableOrNumber() };
  }

  private parseExpression(): Expr {
    return this.parseAdditive();
  }

  // Comparison and logic operators sit at the same level as + and -.
  private parseAdditive(): Expr {
    let result = this.parseMultiplicative();

    for (;;) {
      const op = this.match('PLUS', 'MINUS', 'EQUAL', 'NOTEQUAL', 'AND', 'OR', 'GREATER', 'LESS');
      if (!op) return result;
      result = { kind: 'bin', op, left: result, right: this.parseMultiplicative() };
    }
  }

  private parseMultiplicative(): Expr {
    let result = this.parseUnary();

    for (;;) {
      const op = this.match('MULTIPLY', 'DIVIDE', 'MOD');
      if (!op) return result;
      result = { kind: 'bin', op, left: result, right: this.parseUnary() };
    }
  }

  private parseUnary(): Expr {
    const op = this.match('MINUS', 'NOT');
    if (op) return { kind: 'unary', op, operand: this.parsePrimary() };
    return this.parsePrimary();
  }

  private parsePrimary(): Expr {
    if (this.current.type === 'NUMBER' || this.current.type === 'VARIABLE') {
      return this.parseVariableOrNumber();
    }

    if (this.match('LPAREN')) {
      const expr = this.parseExpression();
      this.require('RPAREN');
      return expr;
    }

    const { line, srcLine, value } = this.current;
    throw new DrusError(`Syntax error at ${line}: unexpected token ${value}`, srcLine, line);
  }
}

export function parse(tokens: Token[]): Node[] {
  return new Parser(tokens).parseCode();
}
