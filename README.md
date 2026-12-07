# Drus-Ja

A small programming language I wrote in C++ in 2022 and 2023. It compiles to MASM32 assembly on Windows. In 2026 I ported the compiler to TypeScript, so now it also compiles to JavaScript and runs in the browser.

**Live demo: https://losimen.com/drus-ja/**

<p align="center"><img src="docs/demo.gif" width="660" alt="Running the number pyramid example, then showing the JavaScript it compiles to"></p>

```
/* 1, 11, 111 and so on, each one squared */
Program Pyrami;
Var;
    Integer Allone 1;
    Integer Rounds 5;
Start;
    For Rounds;
        Output Allone Mul Allone;
        Allone -> Allone Mul 10 + 1;
    Downto 1;
Finish;
```

It only knows integers. It has `Input`, `Output`, assignment with `->`, arithmetic (`+ - Mul Div Mod`), `If … Else … EndIf` with `Ge` and `Le`, and `For … Downto` loops. Variable names are exactly six letters.

## Two compilers, one language

| | `src/` (2022–23) | `web/` (2026) |
|---|---|---|
| Language | C++ | TypeScript |
| Output | MASM32 assembly for Windows | JavaScript |
| Runs | as a Windows program | in the browser, in a Web Worker |

Both go through the same steps:

1. **Lexer** turns the text into tokens (`src/LexicalAnalyzer.cpp`, `web/lexer.ts`).
2. **Parser** builds a syntax tree (`src/SyntaxAnalyzer.cpp`, `web/parser.ts`).
3. **Code generator** walks the tree and writes the output (`src/CodeGenerator.cpp`, `web/codegen.ts`).

The web version runs the compiled code in a Web Worker with a 2-second time limit and an output cap, so an endless loop can't freeze the page. `web/masm-model.test.ts` emits the assembly the C++ generator would write, runs it on a small 32-bit register model, and compares the result with the JavaScript on random programs. The model is written from reading the C++; it has not been run against a real MASM32 binary.

## Run the web version

```sh
cd web
npm install
npm run dev     # http://localhost:5173
npm test        # 196 tests
```

## Build the original (Windows)

Needs CMake and [MASM32](https://www.masm32.com/).

```sh
cd src
cmake .
make
```

Run `Drus-Ja`, then type a file name without the `.k09` extension. More examples are in `example/`.
