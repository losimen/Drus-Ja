// Runs generated code away from the page. main.ts terminates this worker at the time limit.

import { runProgram, type WorkerReply, type WorkerRequest } from './runtime';

const FLUSH_CHARS = 2048;
const FLUSH_MS = 40;

const reply = (message: WorkerReply) => postMessage(message);

self.onmessage = ({ data }: MessageEvent<WorkerRequest>) => {
  let pending = '';
  let flushedAt = performance.now();

  const flush = () => {
    if (pending) reply({ kind: 'output', text: pending });
    pending = '';
    flushedAt = performance.now();
  };

  // Flushing as it goes means a program stopped at the time limit still shows its output.
  const end = runProgram(data.js, data.input, (text) => {
    pending += text;
    if (pending.length >= FLUSH_CHARS || performance.now() - flushedAt >= FLUSH_MS) flush();
  });

  flush();
  reply({ kind: 'end', end });
};
