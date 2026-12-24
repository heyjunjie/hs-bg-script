'use strict';

const { once } = require('node:events');
const { planRecruit } = require('./offline-recruit.cjs');

const maxInput = 256 * 1024;
const maxOutput = 16 * 1024;
const failure = (id, error) => ({ id, ok: false, error });

function handle(line) {
  let request;
  try {
    request = JSON.parse(line);
  } catch {
    return failure(null, 'invalid-json');
  }
  const { id, method, snapshot } = request ?? {};
  if (!Number.isSafeInteger(id) && !(typeof id === 'string' && id.length <= 128))
    return failure(null, 'invalid-id');
  if (method === 'ping')
    return { id, ok: true, result: { ok: true, engineVersion: 'public-recruit', workers: 1 } };
  if (method === 'shutdown') return { id, ok: true, result: { ok: true }, stop: true };
  if (method !== 'plan_recruit') return failure(id, 'unknown-method');
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return failure(id, 'invalid-snapshot');
  try {
    // 服务端只在宿主明确提供的选项范围内给出第一步。
    const result = planRecruit({ ...snapshot, actions: snapshot.actions ?? [] });
    return { id, ok: true, result };
  } catch {
    return failure(id, 'invalid-snapshot');
  }
}

async function serve() {
  const buffer = Buffer.allocUnsafe(maxInput);
  let size = 0;
  async function flush() {
    const reply = size > maxInput ? failure(null, 'input-too-large') : handle(buffer.toString('utf8', 0, size));
    size = 0;
    const { stop, ...response } = reply;
    let output = JSON.stringify(response);
    if (Buffer.byteLength(output) > maxOutput) output = JSON.stringify(failure(reply.id, 'output-too-large'));
    if (!process.stdout.write(output + '\n')) await once(process.stdout, 'drain');
    return stop;
  }
  // 在组装整行前限制内存。超长行丢弃至下一换行符，后续请求仍可处理。
  for await (const chunk of process.stdin) {
    let start = 0;
    while (start < chunk.length) {
      const lf = chunk.indexOf(10, start);
      const end = lf === -1 ? chunk.length : lf;
      if (size + end - start <= maxInput) chunk.copy(buffer, size, start, end);
      size = Math.min(maxInput + 1, size + end - start);
      if (lf === -1) break;
      if (size && await flush()) return;
      start = lf + 1;
    }
  }
  if (size) await flush();
}

process.stdout.on('error', () => process.exit(1));
serve().catch(() => { process.exitCode = 1; });
