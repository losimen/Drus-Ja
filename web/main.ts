import '@fontsource/gloock/400.css';
import '@fontsource/newsreader/400.css';
import '@fontsource/newsreader/400-italic.css';
import './styles.css';

import { compile } from './codegen';
import { examples } from './examples';
import { OUTPUT_LIMIT, TIME_LIMIT_MS, type RunEnd, type WorkerReply, type WorkerRequest } from './runtime';

const element = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const shape = <T extends SVGElement>(id: string) => document.getElementById(id) as unknown as T;

const picks = element('examples');
const pickLine = element('pick-line');
const about = element('about');
const aboutName = element('about-name');
const aboutNote = element('about-note');
const runButton = element<HTMLButtonElement>('run');
const runAgain = element<HTMLButtonElement>('run-again');
const revealButton = element<HTMLButtonElement>('reveal');
const code = element<HTMLTextAreaElement>('code');
const numbers = element('numbers');
const mark = element('mark');
const scroller = element('scroller');
const ink = element('ink');
const caret = element('caret');
const ruler = element('ruler');
const result = element('result');
const readout = element('readout');
const output = element('output');
const statusLine = element('status');
const inputBlock = element('input-block');
const inputBox = element<HTMLTextAreaElement>('input');
const generated = element('generated');
const generatedCode = element('js');
const generatedBlock = element('js-block');
const noGenerated = element('no-js');
const desk = element('desk');
const tail = element('tail');
const intro = element('intro');
const rig = element('rig');
const beam = element('beam');
const glow = element('glow');
const tag = element('tag');
const tagCord = element('tag-cord');
const fuse = element('fuse');
const wireInk = shape<SVGPathElement>('wire-ink');
const wireWhite = shape<SVGPathElement>('wire-white');
const bulb = shape<SVGCircleElement>('bulb');
const ember = shape<SVGCircleElement>('ember');
const rim = shape<SVGPathElement>('rim');
const moth = shape<SVGSVGElement>('moth');
const mothWings = shape<SVGGElement>('moth-wings');

const TAB = '    ';
const narrow = matchMedia('(max-width: 900px)');
const calm = matchMedia('(prefers-reduced-motion: reduce)');

/* The syntax ink */

// Same order as TOKEN_TABLE in lexer.ts, and like it, no word boundaries. So Letter
// paints as the operator Le followed by a mistake, which is what the lexer sees.
const WORD = /Program|Var|Start|Finish|Input|Output|Integer|Ge|Le|Mul|Div|Mod|For|DownTo|If|Else|EndIf/iy;
const OPERATOR_WORDS = new Set(['ge', 'le', 'mul', 'div', 'mod']);
const SYNTAX: [RegExp, string][] = [
  [/[a-z]{6}/iy, ''],
  [/-?\d+/y, 't-n'],
  [/->|==|!=|&&|\|\||!!|\+|-/y, 't-o'],
  [/[;()]/y, 't-p'],
  [/[ \n\r]+/y, ''],
];

function spans(parts: [string, string][]) {
  const fragment = document.createDocumentFragment();
  for (const [text, kind] of parts) {
    if (!kind) {
      fragment.append(text);
      continue;
    }
    const piece = document.createElement('span');
    piece.className = kind;
    piece.textContent = text;
    fragment.append(piece);
  }
  return fragment;
}

function drusParts(source: string) {
  const parts: [string, string][] = [];
  let at = 0;

  while (at < source.length) {
    if (source.startsWith('/*', at)) {
      const close = source.indexOf('*/', at + 2);
      // The lexer swallows the character after */, so the comment's colour does too.
      const end = close < 0 ? source.length : close + 3;
      parts.push([source.slice(at, end), 't-c']);
      at = end;
      continue;
    }

    WORD.lastIndex = at;
    const word = WORD.exec(source);
    if (word) {
      parts.push([word[0], OPERATOR_WORDS.has(word[0].toLowerCase()) ? 't-o' : 't-k']);
      at += word[0].length;
      continue;
    }

    let found = false;
    for (const [pattern, kind] of SYNTAX) {
      pattern.lastIndex = at;
      const match = pattern.exec(source);
      if (match) {
        parts.push([match[0], kind]);
        at += match[0].length;
        found = true;
        break;
      }
    }

    if (!found) parts.push([source[at++], 't-x']);
  }

  return parts;
}

function jsParts(source: string) {
  const parts: [string, string][] = [];
  const pattern = /(\/\/.*)|\b(let|for|if|else|break)\b|(-?\b\d+\b)|([;(){}])/g;
  let at = 0;

  for (const match of source.matchAll(pattern)) {
    parts.push([source.slice(at, match.index), '']);
    const kind = match[1] ? 't-c' : match[2] ? 't-k' : match[3] ? 't-n' : 't-p';
    parts.push([match[0], kind]);
    at = match.index + match[0].length;
  }

  parts.push([source.slice(at), '']);
  return parts;
}

/* The editor */

const measure = document.createElement('canvas').getContext('2d')!;
const lettersOnly = /^[a-z]$/i;
const KEYWORDS = WORD.source.toLowerCase().split('|');
const OPENS_BLOCK = /^\s*(Var|Start|Else|If\b.*|For\b.*);\s*$/i;

let lineCount = 0;
let currentLine = 0;
let markedLine: number | null = null;
let padTop = 0;
let padLeft = 0;
let rowHeight = 0;
let restTimer = 0;
let wholeTimer = 0;

function measureEditor() {
  const style = getComputedStyle(code);
  padTop = parseFloat(style.paddingTop);
  padLeft = parseFloat(style.paddingLeft);
  rowHeight = parseFloat(style.lineHeight);
  measure.font = `${style.fontSize} ${style.fontFamily}`;
}

const textWidth = (text: string) => measure.measureText(text.replaceAll('\t', TAB)).width;

function drawNumbers() {
  const count = code.value.split('\n').length;
  if (count === lineCount) return;
  lineCount = count;
  currentLine = 0;
  numbers.replaceChildren(
    ...Array.from({ length: count }, (_, index) => {
      const number = document.createElement('span');
      number.textContent = String(index + 1);
      return number;
    }),
  );
}

function followScroll() {
  numbers.style.transform = `translateY(${-code.scrollTop}px)`;
  scroller.style.transform = `translate(${-code.scrollLeft}px, ${-code.scrollTop}px)`;
  if (markedLine !== null) mark.style.transform = `translateY(${lineTop(markedLine) - code.scrollTop}px)`;
}

function lineTop(line: number) {
  return padTop + (line - 1) * rowHeight;
}

function markLine(line: number | null) {
  if (markedLine !== null) numbers.children[markedLine - 1]?.classList.remove('hit');
  markedLine = line;
  mark.hidden = line === null;
  if (line === null) return;

  numbers.children[line - 1]?.classList.add('hit');
  const top = lineTop(line);
  const room = code.clientHeight;
  if (top < code.scrollTop || top > code.scrollTop + room - 48) code.scrollTop = Math.max(0, top - room / 2);
  followScroll();
}

function setCurrentLine(line: number) {
  if (line === currentLine) return;
  numbers.children[currentLine - 1]?.classList.remove('now');
  numbers.children[line - 1]?.classList.add('now');
  currentLine = line;
}

function placeCaret() {
  const before = code.value.slice(0, code.selectionStart);
  const lineStart = before.lastIndexOf('\n') + 1;
  const line = before.split('\n').length;
  const focused = document.activeElement === code;

  setCurrentLine(focused ? line : 0);

  caret.style.transform = `translate(${padLeft + textWidth(before.slice(lineStart))}px, ${lineTop(line)}px)`;
  caret.classList.toggle('shown', focused && code.selectionStart === code.selectionEnd);
  caret.classList.remove('resting');
  clearTimeout(restTimer);
  restTimer = window.setTimeout(() => caret.classList.add('resting'), 700);
}

/** The word the caret has just finished typing, when it could only be a name. */
function nameAtCaret() {
  const at = code.selectionStart;
  if (at !== code.selectionEnd || lettersOnly.test(code.value[at] ?? '')) return null;

  let from = at;
  while (from > 0 && lettersOnly.test(code.value[from - 1])) from--;

  const word = code.value.slice(from, at).toLowerCase();
  if (!word) return null;
  if (KEYWORDS.some((keyword) => keyword.startsWith(word) || word.startsWith(keyword))) return null;
  if (code.value.lastIndexOf('/*', at) > code.value.lastIndexOf('*/', at)) return null;

  return { from, length: word.length };
}

function placeRuler() {
  clearTimeout(wholeTimer);
  const name = nameAtCaret();
  ruler.classList.toggle('shown', name !== null);
  ruler.classList.toggle('whole', name !== null && name.length >= 6);
  if (!name) return;

  const before = code.value.slice(0, name.from);
  const lineStart = before.lastIndexOf('\n') + 1;
  const line = before.split('\n').length;

  ruler.style.width = `${textWidth('000000')}px`;
  ruler.style.transform = `translate(${padLeft + textWidth(before.slice(lineStart))}px, ${
    lineTop(line) + rowHeight - 4
  }px)`;
  [...ruler.children].forEach((tick, index) => tick.classList.toggle('on', index < name.length));

  if (name.length >= 6) wholeTimer = window.setTimeout(() => ruler.classList.remove('shown'), 800);
}

function insert(text: string) {
  // execCommand keeps the browser's undo history. setRangeText is the fallback.
  if (document.execCommand('insertText', false, text)) return;
  code.setRangeText(text, code.selectionStart, code.selectionEnd, 'end');
  codeChanged();
}

function newLine() {
  const before = code.value.slice(0, code.selectionStart);
  const line = before.slice(before.lastIndexOf('\n') + 1);
  const indent = /^ */.exec(line)![0];
  insert(`\n${indent}${OPENS_BLOCK.test(line) ? TAB : ''}`);
}

function paintCode() {
  ink.replaceChildren(spans(drusParts(code.value)));
}

function codeChanged() {
  drawNumbers();
  paintCode();
  markLine(null);
  drawGenerated();
  inputBlock.hidden = !/input/i.test(code.value);
  followScroll();
  placeCaret();
  dimIfStale();
}

/* The status line */

function showStatus(...parts: (string | Node)[]) {
  statusLine.classList.remove('waiting');
  statusLine.replaceChildren(...parts);
}

function fault(message: string, line: number, countedLine?: number) {
  const where = document.createElement('span');
  where.className = 'where';
  where.textContent = `Line ${line}`;

  const parts: (string | Node)[] = [];
  if (line > 0) parts.push(where);
  // A pasted tab would otherwise show up as a blank gap in the message.
  parts.push(message.replaceAll('\t', 'tab'));

  if (countedLine !== undefined && countedLine !== line) {
    const note = document.createElement('em');
    note.textContent = `${countedLine} is the original's line count, which comments throw off.`;
    parts.push(note);
  }

  showStatus(...parts);
  markLine(line > 0 ? line : null);
}

/* Running */

let active: { worker: Worker; timer: number; started: number } | null = null;
let haveRun = false;

function stopWorker() {
  if (!active) return;
  clearTimeout(active.timer);
  active.worker.terminate();
  active = null;
  burnFuse(false);
}

function burnFuse(burning: boolean) {
  fuse.style.transition = 'none';
  fuse.style.opacity = '0';
  fuse.style.transform = 'scaleX(1)';
  if (!burning || calm.matches) return;

  void fuse.offsetWidth;
  fuse.style.transition = `transform ${TIME_LIMIT_MS}ms linear, opacity 0.4s ease 0.45s`;
  fuse.style.opacity = '1';
  fuse.style.transform = 'scaleX(0)';
}

function conclude(end: RunEnd | 'timeout') {
  output.setAttribute('aria-busy', 'false');

  if (end === 'timeout') {
    showStatus('After 2 seconds: stopped, program ran too long.');
    setLamp(0);
  } else if (end.kind === 'limit') {
    showStatus(`Stopped at ${OUTPUT_LIMIT.toLocaleString('en')} characters of output.`);
  } else if (end.kind === 'fault') {
    fault(end.message, end.line);
    setLamp(seen ? 0.42 : 0);
  } else if (seen) {
    showStatus();
  } else {
    showStatus('The program printed nothing.');
    setLamp(0.42);
  }

  checkLength();
  nudge(0.012, 0.1);
}

function finish(end: RunEnd | 'timeout') {
  stopWorker();
  showStatus();
  afterQueue = () => conclude(end);
  if (gateOpen && revealTimer === 0) nextReveal();
}

function fitInputBox() {
  inputBox.rows = Math.min(4, inputBox.value.split('\n').length);
}

function inputLines(): string[] {
  const text = inputBox.value.replace(/\n+$/, '');
  return text ? text.split('\n') : [];
}

function run() {
  stopWorker();
  cancelReveal();
  haveRun = true;
  markLine(null);
  drawGenerated();
  showStatus();
  tug();

  const compiled = compile(code.value);
  if (!compiled.ok) {
    sputter();
    afterQueue = () => fault(compiled.message, compiled.line, compiled.countedLine);
    openGate(calm.matches ? 0 : 520);
  } else {
    setLamp(1);
    output.setAttribute('aria-busy', 'true');
    statusLine.classList.add('waiting');
    statusLine.textContent = 'Running.';

    const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    const timer = window.setTimeout(() => finish('timeout'), TIME_LIMIT_MS);
    active = { worker, timer, started: performance.now() };
    burnFuse(true);

    worker.onmessage = ({ data }: MessageEvent<WorkerReply>) => {
      if (data.kind === 'end') finish(data.end);
      else addLines(data.text);
    };
    worker.onerror = () => finish({ kind: 'fault', message: 'The program could not run.', line: 0 });

    const request: WorkerRequest = { js: compiled.js, input: inputLines() };
    worker.postMessage(request);

    openGate(calm.matches ? 0 : 620);
  }

  if (narrow.matches) result.scrollIntoView({ block: 'nearest', behavior: calm.matches ? 'auto' : 'smooth' });
}

/* Numbers arrive one at a time, however fast the worker made them. */

const LINE_HEIGHT = 1.08;
const FIRST_GAP_MS = 400;
const LAST_GAP_MS = 50;

let queue: string[] = [];
let seen = 0;
let shown = 0;
let widest = 0;
let gateOpen = false;
let revealTimer = 0;
let gateTimer = 0;
let afterQueue: (() => void) | null = null;
let following = false;
let overflowing = false;

function clearOutput() {
  overflowing = false;
  output.replaceChildren();
  output.classList.remove('live', 'long', 'gone', 'stale');
  output.removeAttribute('tabindex');
  output.scrollTop = 0;
}

function cancelReveal() {
  clearTimeout(revealTimer);
  clearTimeout(gateTimer);
  revealTimer = 0;
  queue = [];
  seen = 0;
  shown = 0;
  widest = 0;
  gateOpen = false;
  afterQueue = null;
  following = false;

  if (calm.matches || !output.firstChild) clearOutput();
  else {
    output.classList.remove('stale');
    output.classList.add('gone');
  }
}

function openGate(wait: number) {
  gateTimer = window.setTimeout(() => {
    clearOutput();
    gateOpen = true;
    if (revealTimer === 0) nextReveal();
  }, wait);
}

function addLines(text: string) {
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();

  measure.save();
  measure.font = "100px 'Gloock'";
  for (const line of lines.slice(0, 400)) widest = Math.max(widest, measure.measureText(line).width);
  measure.restore();

  queue.push(...lines);
  seen += lines.length;
  if (gateOpen && revealTimer === 0) nextReveal();
}

/** The room the output may fill, not the room its lines take up now. */
function outputRoom() {
  if (narrow.matches) return 250;
  const box = readout.getBoundingClientRect();
  const taken = inputBlock.hidden ? 0 : inputBlock.offsetHeight + 16;
  return box.height - parseFloat(getComputedStyle(readout).paddingTop) - taken - 90;
}

function fitOutput() {
  if (!seen) return;
  const wide = output.clientWidth * 0.94;
  const size = Math.min(wide * 0.5, 180, (wide * 0.88) / (widest / 100), outputRoom() / (seen * LINE_HEIGHT));
  output.style.fontSize = `${Math.max(narrow.matches ? 24 : 30, size)}px`;
}

/** A list that scrolls fades out at the top, and takes keyboard focus. */
function checkLength() {
  // Not scrollHeight: a big Gloock numeral overflows its own line box by a few pixels.
  const first = output.firstElementChild as HTMLElement | null;
  const last = output.lastElementChild as HTMLElement | null;
  const height = first && last ? last.offsetTop + last.offsetHeight - first.offsetTop : 0;

  overflowing = height > output.clientHeight + 1;
  output.classList.toggle('long', overflowing);
  output.tabIndex = overflowing ? 0 : -1;
}

function nextReveal() {
  revealTimer = 0;

  if (queue.length === 0) {
    if (afterQueue) {
      const then = afterQueue;
      afterQueue = null;
      then();
    }
    return;
  }

  const instant = calm.matches || document.hidden;
  // A flood stops being a procession: past a screenful it arrives in handfuls.
  const handful = queue.length > 60 || shown > 120 ? 6 : 1;
  const take = instant ? queue.length : queue.length > 200 ? Math.ceil(queue.length / 6) : handful;
  const lines = queue.splice(0, take);

  fitOutput();

  const line = document.createElement('span');
  if (take === 1 && !instant) line.className = 'fresh';
  line.textContent = lines.join('\n');
  output.append(line);
  shown += take;

  // After the first number, so that number does not animate from the size before it.
  requestAnimationFrame(() => output.classList.add('live'));

  checkLength();
  if (instant) output.scrollTop = output.scrollHeight;
  else following = true;

  const gap = take > 1 ? 40 : Math.max(LAST_GAP_MS, FIRST_GAP_MS * 0.91 ** shown);
  revealTimer = window.setTimeout(nextReveal, instant ? 0 : gap);
}

function stopFollowing() {
  following = false;
}

/* The lamp */

const scene = {
  angle: 0,
  spin: 0,
  tagAngle: 0,
  tagSpin: 0,
  pull: 0,
  pullSpeed: 0,
  held: false,
  level: 0,
  goal: 0,
  warm: 0,
  sputterUntil: 0,
};

const TAG_LENGTH = 80;
const BULB_Y = 118;
const MOTH_MS = 11000;

let lastFrame = 0;
let frameId = 0;
let inView = true;
let nextGust = 0;
let nextMoth = 0;
let mothStart = 0;

function setLamp(level: number) {
  scene.goal = level;
  if (calm.matches) {
    scene.level = level;
    drawScene(0);
  }
  if (level > 0.9 && nextMoth === 0) nextMoth = performance.now() + 7000;
}

/** The filament tries, twice, and gives up. */
function sputter() {
  scene.goal = 0;
  scene.sputterUntil = performance.now() + 620;
  if (calm.matches) setLamp(0);
}

/** What is on the stage no longer belongs to what is in the editor. */
function dimIfStale() {
  const showing = seen > 0 || statusLine.textContent !== '';
  if (!showing || active || !gateOpen) return;
  output.classList.add('stale');
  if (scene.goal > 0.42) setLamp(0.42);
}

function nudge(spin: number, tagSpin: number) {
  scene.spin += spin;
  scene.tagSpin += tagSpin;
}

function tug() {
  scene.pullSpeed += 460;
  nudge(0.018, -0.17);
}

function step(dt: number, seconds: number) {
  // Two slow sines the lamp keeps chasing, so it never quite settles or repeats.
  const air = 0.0065 * Math.sin(seconds * 0.41) + 0.0045 * Math.sin(seconds * 0.67 + 1.3);
  const push = -1.15 * (scene.angle - air) - 0.34 * scene.spin;
  scene.spin += push * dt;
  scene.angle += scene.spin * dt;

  // The tag hangs off the lamp, so it feels every push a beat later.
  scene.tagSpin += (-5.2 * scene.tagAngle - 0.62 * scene.tagSpin - 2.4 * push) * dt;
  scene.tagAngle += scene.tagSpin * dt;

  if (!scene.held) {
    scene.pullSpeed += (-190 * scene.pull - 15 * scene.pullSpeed) * dt;
    scene.pull += scene.pullSpeed * dt;
  }
}

function lampGoal(now: number, seconds: number) {
  if (now < scene.sputterUntil) {
    const left = (scene.sputterUntil - now) / 620;
    return 0.46 * Math.abs(Math.sin(left * Math.PI * 2)) * left;
  }
  // Past the first half second the program is working the filament hard.
  if (active && now - active.started > 450) return 0.76 + 0.14 * Math.sin(seconds * 7) * Math.sin(seconds * 2.3);
  return Math.max(scene.goal, scene.warm);
}

function drawMoth(now: number) {
  if (mothStart === 0 && nextMoth !== 0 && now > nextMoth && scene.level > 0.8) mothStart = now;
  if (mothStart === 0) return;

  const age = (now - mothStart) / 1000;
  const whole = MOTH_MS / 1000;
  if (age > whole) {
    moth.style.opacity = '0';
    mothStart = 0;
    nextMoth = now + 22000 + Math.random() * 30000;
    return;
  }

  const smooth = (x: number) => {
    const t = Math.min(1, Math.max(0, x));
    return t * t * (3 - 2 * t);
  };
  const away = 1 - smooth(age / 2.8) + smooth((age - (whole - 2.8)) / 2.8);
  const turn = age * 1.5 + 0.8 * Math.sin(age * 0.7);
  const reach = 46 + 22 * Math.sin(age * 1.13);
  const x = Math.cos(turn) * reach * 1.5 + away * 420;
  const y = BULB_Y + 6 + Math.sin(turn) * reach * 0.62 + 7 * Math.sin(age * 4.1) - away * 150;

  // It only exists in the light, so when the lamp goes out it goes with it.
  moth.style.opacity = String(smooth((1 - away) * 10) * Math.min(1, scene.level * 1.5));
  moth.style.transform = `translate(${x}px, ${y}px) rotate(${Math.cos(turn) * 0.5}rad)`;
  mothWings.style.transform = `scaleX(${0.62 + 0.38 * Math.sin(age * 17)})`;
}

function drawScene(seconds: number) {
  const pull = Math.max(-6, scene.pull);
  const lit = scene.level * (1 + 0.025 * Math.sin(seconds * 0.9));
  const pilot = 0.72 + 0.28 * Math.sin(seconds * 1.15);

  rig.style.transform = `translate3d(0, ${pull * 0.14}px, 0) rotate(${scene.angle}rad)`;
  tag.style.transform = `rotate(${scene.tagAngle}rad)`;
  tagCord.style.transform = `scaleY(${(TAG_LENGTH + pull) / TAG_LENGTH})`;
  runButton.style.transform = `translate(-50%, ${pull}px)`;

  beam.style.opacity = lit.toFixed(3);
  glow.style.opacity = (lit + pilot * 0.09).toFixed(3);
  bulb.style.opacity = Math.min(1, scene.level * 1.3).toFixed(3);
  rim.style.opacity = lit.toFixed(3);
  ember.style.opacity = (pilot * (1 - scene.level)).toFixed(3);
}

function frame(now: number) {
  frameId = requestAnimationFrame(frame);

  const seconds = now / 1000;
  const elapsed = Math.min(0.05, (now - lastFrame) / 1000);
  lastFrame = now;

  for (let left = elapsed; left > 0; left -= 1 / 120) step(Math.min(left, 1 / 120), seconds);

  if (now > nextGust) {
    const side = Math.random() < 0.5 ? -1 : 1;
    nudge(side * 0.012, side * 0.14);
    // Until the first Run, the cord keeps asking.
    if (!haveRun) scene.pullSpeed += 130;
    nextGust = now + (haveRun ? 14000 : 6000) + Math.random() * 9000;
  }

  const goal = lampGoal(now, seconds);
  scene.level += (goal - scene.level) * (1 - Math.exp(-elapsed * (goal > scene.level ? 6 : 3.4)));

  if (following && overflowing) {
    const bottom = output.scrollHeight - output.clientHeight;
    const gap = bottom - output.scrollTop;
    if (gap > 0.5) output.scrollTop += gap * (1 - Math.exp(-elapsed * 7));
  }

  drawMoth(now);
  drawScene(seconds);
}

function wakeScene() {
  const awake = inView && !document.hidden && !calm.matches;
  if (awake && !frameId) {
    lastFrame = performance.now();
    frameId = requestAnimationFrame(frame);
  } else if (!awake && frameId) {
    cancelAnimationFrame(frameId);
    frameId = 0;
  }
}

function holdTag(start: PointerEvent) {
  if (calm.matches) return;

  runButton.setPointerCapture(start.pointerId);
  scene.held = true;
  scene.pullSpeed = 0;

  const move = (event: PointerEvent) => {
    scene.pull = Math.min(70, Math.max(0, (event.clientY - start.clientY) * 0.7));
  };
  const release = () => {
    scene.held = false;
    runButton.removeEventListener('pointermove', move);
    runButton.removeEventListener('pointerup', release);
    runButton.removeEventListener('pointercancel', release);
  };

  runButton.addEventListener('pointermove', move);
  runButton.addEventListener('pointerup', release);
  runButton.addEventListener('pointercancel', release);
}

// Reaching for the tag warms the filament a little. A mouse click leaves focus on the
// button, so focus only counts when it came from the keyboard.
const warmUp = () => {
  scene.warm = 0.12;
};
const coolDown = () => {
  scene.warm = 0;
};
const warmOnKeyboardFocus = () => {
  if (runButton.matches(':focus-visible')) warmUp();
};

/* The line from the name to the lamp */

function layWire() {
  if (narrow.matches) return;

  const box = desk.getBoundingClientRect();
  const stage = result.getBoundingClientRect();
  const end = tail.getBoundingClientRect();
  const pivotY = rig.offsetTop;

  const x0 = end.right - box.left - 1;
  const y0 = end.bottom - box.top - 2;
  const px = stage.left - box.left + stage.width / 2;
  const span = px - x0;

  // The slack may hang lower once it has passed the paragraph under the name.
  const words = intro.getBoundingClientRect();
  const clear = x0 + span * 0.2 > words.right - box.left;
  const sag = clear ? 26 : Math.min(26, words.top - end.bottom - 6);

  const path = [
    `M${x0} ${y0}`,
    `C${x0 + span * 0.14} ${y0 + 2} ${x0 + span * 0.2} ${y0 + sag * 1.3} ${x0 + span * 0.36} ${y0 + sag}`,
    `S${x0 + span * 0.62} ${y0 - 66} ${x0 + span * 0.76} ${pivotY - 36}`,
    `S${px} ${pivotY - 64} ${px} ${pivotY}`,
  ].join(' ');

  wireInk.setAttribute('d', path);
  wireWhite.setAttribute('d', path);
  wireWhite.setAttribute('transform', `translate(${box.left - stage.left} 0)`);
}

/* The JavaScript */

function drawGenerated() {
  if (generated.hidden) return;
  const compiled = compile(code.value);
  generatedBlock.hidden = !compiled.ok;
  noGenerated.hidden = compiled.ok;
  generatedCode.replaceChildren(compiled.ok ? spans(jsParts(compiled.js)) : '');
}

function reveal() {
  const open = generated.hidden;
  revealButton.setAttribute('aria-pressed', String(open));
  revealButton.textContent = open ? 'Hide the JavaScript' : 'See the JavaScript';

  if (open) {
    generated.hidden = false;
    drawGenerated();
    void generated.offsetHeight;
    generated.classList.add('open');
    if (narrow.matches) generated.scrollIntoView({ block: 'nearest' });
  } else {
    generated.classList.remove('open');
    window.setTimeout(() => {
      if (!generated.classList.contains('open')) generated.hidden = true;
    }, calm.matches ? 0 : 820);
  }
}

/* The shelf */

interface Shelved {
  title: string;
  note: string;
  glyph: string;
}

const SHELF: Shelved[] = [
  {
    title: 'Number pyramid',
    note: '1, 11, 111 and so on, each one squared.',
    glyph: 'M17 4 L30 30 H4 Z M12.5 13.5 H21.5 M8 22 H26',
  },
  {
    title: 'Fibonacci, past 32 bits',
    note: 'Term 47 no longer fits in an Integer, so watch the end.',
    glyph: 'M17 18 C17 15 21 15 21 18.5 C21 24 12 24 11 17 C10 8 26 6 29 17 C31 28 21 34 2 31',
  },
  {
    title: 'Collatz',
    note: 'From 27 it takes 111 steps down to 1, by way of 9232.',
    glyph: 'M2 28 L8 21 L12 26 L18 9 L21 16 L25 3 L32 32',
  },
  {
    title: 'Conditions, from the repo',
    note: 'Three numbers go in, four answers come out.',
    glyph: 'M2 17 H12 C19 17 17 6 25 6 H32 M12 17 C19 17 17 28 25 28 H32',
  },
  {
    title: 'README sample',
    note: 'Six lines to say 1.',
    glyph: 'M10 10 L19 3 V31 M10 31 H28',
  },
];

const FIRST_EXAMPLE = 'Number pyramid';

let chosen = 0;

const shelved = (title: string) => SHELF.find((item) => item.title === title);

function showAbout(index: number) {
  const { title } = examples[index];
  if (aboutName.textContent === title) return;
  aboutName.textContent = title;
  aboutNote.textContent = shelved(title)?.note ?? '';
  if (!calm.matches) about.animate({ opacity: [0, 1], translate: ['0 0.2rem', '0 0'] }, { duration: 520, easing: 'ease-out' });
}

function moveLine() {
  const pick = picks.querySelector<HTMLElement>('input:checked')?.parentElement;
  const glyph = pick?.querySelector('svg');
  if (!pick || !glyph) return;
  pickLine.style.width = `${glyph.getBoundingClientRect().width}px`;
  pickLine.style.transform = `translateX(${glyph.getBoundingClientRect().left - picks.getBoundingClientRect().left}px)`;
}

function drawGlyph(path: SVGPathElement | null | undefined) {
  if (!path || calm.matches) return;
  path.animate({ strokeDasharray: ['1', '1'], strokeDashoffset: [1, 0] }, { duration: 900, easing: 'cubic-bezier(0.5, 0, 0.2, 1)' });
}

function buildShelf() {
  const order = [...examples.keys()].sort((a, b) => {
    const place = (index: number) => {
      const found = SHELF.findIndex((item) => item.title === examples[index].title);
      return found < 0 ? SHELF.length : found;
    };
    return place(a) - place(b);
  });

  for (const index of order) {
    const { title } = examples[index];
    const label = document.createElement('label');
    label.className = 'pick';

    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'example';
    radio.value = String(index);
    radio.setAttribute('aria-label', title);

    const glyph = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    glyph.setAttribute('viewBox', '0 0 34 34');
    glyph.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', shelved(title)?.glyph ?? 'M6 17 H28');
    path.setAttribute('pathLength', '1');
    glyph.append(path);

    label.append(radio, glyph);
    picks.append(label);

    radio.addEventListener('change', () => {
      loadExample(index);
      drawGlyph(path);
    });
    // Picking the one already chosen brings its program back after edits.
    radio.addEventListener('click', () => {
      if (chosen !== index || code.value === examples[index].source) return;
      loadExample(index);
      drawGlyph(path);
    });
    label.addEventListener('pointerenter', (event) => {
      if (event.pointerType === 'mouse') showAbout(index);
    });
    label.addEventListener('pointerleave', () => showAbout(chosen));
  }
}

function loadExample(index: number) {
  const example = examples[index];
  chosen = index;
  stopWorker();
  cancelReveal();
  openGate(calm.matches ? 0 : 240);
  setLamp(0);
  output.setAttribute('aria-busy', 'false');

  code.value = example.source;
  inputBox.value = example.input;
  fitInputBox();
  code.scrollTop = 0;
  code.scrollLeft = 0;
  showStatus();
  codeChanged();

  showAbout(index);
  moveLine();

  if (!calm.matches) {
    ink.classList.remove('arrive');
    void ink.offsetWidth;
    ink.classList.add('arrive');
    nudge(0.008, 0.1);
  }
}

/* Wiring */

buildShelf();

const first = Math.max(0, examples.findIndex((example) => example.title === FIRST_EXAMPLE));
picks.querySelector<HTMLInputElement>(`input[value="${first}"]`)!.checked = true;

runButton.addEventListener('click', run);
runButton.addEventListener('pointerdown', holdTag);
runButton.addEventListener('pointerenter', warmUp);
runButton.addEventListener('pointerleave', coolDown);
runButton.addEventListener('focus', warmOnKeyboardFocus);
runButton.addEventListener('blur', coolDown);
runAgain.addEventListener('click', run);
revealButton.addEventListener('click', reveal);
inputBox.addEventListener('input', () => {
  fitInputBox();
  dimIfStale();
});

code.addEventListener('input', () => {
  codeChanged();
  placeRuler();
});
code.addEventListener('scroll', followScroll);
code.addEventListener('focus', placeCaret);
code.addEventListener('blur', () => {
  placeCaret();
  ruler.classList.remove('shown');
});

document.addEventListener('selectionchange', () => {
  if (document.activeElement === code) placeCaret();
});

code.addEventListener('keydown', (event) => {
  if (event.key === 'Tab' && !event.shiftKey) {
    event.preventDefault();
    insert(TAB);
  } else if (event.key === 'Escape') {
    // Tab is taken inside the editor, so this is the keyboard way out.
    code.blur();
  } else if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    newLine();
  }
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
    event.preventDefault();
    run();
  }
});

output.addEventListener('wheel', stopFollowing, { passive: true });
output.addEventListener('touchmove', stopFollowing, { passive: true });

wireWhite.addEventListener('animationend', () => nudge(0.03, 0.12));

function resized() {
  measureEditor();
  layWire();
  moveLine();
  placeCaret();
  followScroll();
  if (seen) fitOutput();
}

new ResizeObserver(resized).observe(document.documentElement);
new IntersectionObserver(([entry]) => {
  inView = entry.isIntersecting;
  wakeScene();
}).observe(result);

document.addEventListener('visibilitychange', wakeScene);
calm.addEventListener('change', wakeScene);
narrow.addEventListener('change', resized);

if (!calm.matches && matchMedia('(hover: hover) and (pointer: fine)').matches) {
  document.documentElement.classList.add('glide');
}

measureEditor();
loadExample(first);
nextGust = performance.now() + 4000;
drawScene(0);
wakeScene();

document.fonts.ready.then(resized);
