export interface Example {
  title: string;
  source: string;
  /** One number per line for the input box. */
  input: string;
}

export const examples: Example[] = [
  {
    title: 'README sample',
    input: '',
    source: `Program TestIk;
Var;
   Integer VaarrA 1;
Start;
    Output VaarrA;
Finish;
`,
  },
  {
    title: 'Conditions, from the repo',
    input: '7\n3\n9',
    source: `/* Conditions */

Program Psecnd;
Var;
    Integer VaarrA 10;
    Integer VaarrB 5;
    Integer VaarrC 3;

Start;
    Input VaarrA;
    Input VaarrB;
    Input VaarrC;

    If (VaarrA Ge VaarrB);
        If (VaarrA Ge VaarrC);
            Output VaarrA;
        Else;
            Output VaarrC;
        EndIf;
    Else;
        If (VaarrB Ge VaarrC);
            Output VaarrB;
        Else;
            Output VaarrC;
        EndIf;
    EndIf;

    If ( (VaarrA == VaarrB) && (VaarrA == VaarrC) && (VaarrB == VaarrC) );
        Output 1;
    Else;
        Output 0;
    EndIf;

    If ( (VaarrA Le 0) || (VaarrB Le 0) || (VaarrC Le 0) );
        Output -1;
    Else;
        Output 0;
    EndIf;

    If ( !!(VaarrA Ge (VaarrB + VaarrC) ) );
        Output 10;
    Else;
        Output 0;
    EndIf;

Finish;
`,
  },
  {
    title: 'Fibonacci, past 32 bits',
    input: '',
    source: `/* Term 47 no longer fits in an Integer */

Program Fibona;
Var;
    Integer Before 0;
    Integer Latest 1;
    Integer Holder 0;
    Integer Rounds 48;
Start;
    For Rounds;
        Output Latest;

        Holder -> Latest;
        Latest -> Latest + Before;
        Before -> Holder;
    Downto 1;
Finish;
`,
  },
  {
    title: 'Collatz',
    input: '27',
    source: `/* Steps down to 1, then the highest point */

Program Collat;
Var;
    Integer Number 0;
    Integer Stride 0;
    Integer Summit 0;
Start;
    Input Number;
    Summit -> Number;

    /* For is the only loop. Adding 1 cancels
       its decrement, so this runs like a while */
    For Number;
        If (Number Mod 2 == 0);
            Number -> Number Div 2;
        Else;
            Number -> Number Mul 3 + 1;
        EndIf;

        If (Number Ge Summit);
            Summit -> Number;
        EndIf;

        Stride -> Stride + 1;
        Number -> Number + 1;
    Downto 2;

    Output Stride;
    Output Summit;
Finish;
`,
  },
  {
    title: 'Number pyramid',
    input: '',
    source: `/* 1, 11, 111 and so on, each one squared */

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
`,
  },
];
