import test from 'node:test';
import assert from 'node:assert/strict';
import { FP_CHAINS, FP_RATES, OPS_PER_ITER, RING_NODES, buildCpuKernelWasmBytes, buildSimdKernelWasmBytes, createKernelHost } from '../src/cpu_kernels.js';
import { near } from './helpers.mjs';

const load = async (bytes) => (await WebAssembly.instantiate(bytes)).instance.exports;
const fpReference = (iters, seed, round = (v) => v) => {
  const rates = FP_RATES.map(round);
  const x = rates.map((_, i) => round(round(0.21 + i * 0.07) + round(round(seed) * round(0.001))));
  for (let n = 0; n < iters; n++) for (let i = 0; i < x.length; i++) x[i] = round(round(rates[i] * x[i]) * round(1 - x[i]));
  return x;
};

test('integer kernel matches a BigInt reference', async () => {
  const wasm = await load(buildCpuKernelWasmBytes());
  const M = (1n << 64n) - 1n;
  const rotl = (v, n) => ((v << n) | (v >> (64n - n))) & M;
  const [K1, K2, K3] = [0x9e3779b97f4a7c15n, 0xbf58476d1ce4e5b9n, 0x94d049bb133111ebn];
  for (const [iters, seed] of [[1, 7], [1000, 123456], [777, 4000000000]]) {
    let a = BigInt(seed >>> 0) ^ K1;
    let b = (a * K2 + 0x13379b53n) & M;
    let c = b ^ K3;
    let d = (a + c) & M;
    for (let i = 0; i < iters; i++) {
      a = rotl((a + K1) & M, 17n) ^ b; b = (b * K2 + a) & M;
      c = rotl((c + K3) & M, 64n - 23n) ^ d; d = (d * K1 + c) & M;
      a = ((a ^ (c >> 29n)) * K3) & M; c = ((c + b) & M) ^ rotl(d, 13n);
      b ^= a >> 31n; d = (d + (c ^ K2)) & M;
      a = ((a + d) & M) ^ rotl(b, 9n); b = (b + c) & M;
    }
    assert.equal(wasm.int_alu(iters, seed | 0), Number(BigInt.asIntN(32, a ^ b ^ c ^ d)));
  }
});

test('FP64 kernel matches plain JavaScript exactly', async () => {
  const wasm = await load(buildCpuKernelWasmBytes());
  for (const [iters, seed] of [[0, 1], [1, 0.5], [5000, 3.25]]) {
    assert.equal(wasm.fp64_fpu(iters, seed), fpReference(iters, seed).reduce((s, v) => s + v, 0));
  }
});

test('FP kernel never settles, so every operation stays real work', () => {
  const a = fpReference(200000, 1);
  const b = fpReference(200001, 1);
  a.forEach((v, i) => {
    assert.ok(v > 0 && v < 1, `chain ${i} left (0,1): ${v}`);
    assert.notEqual(v, b[i]);
  });
});

test('claimed FLOPs per iteration equal the arithmetic in the loop', () => {
  assert.equal(OPS_PER_ITER.fp, FP_CHAINS * 3);
  assert.equal(OPS_PER_ITER.simd, FP_CHAINS * 3 * 4);
});

test('SIMD kernel matches a single-precision reference on all four lanes', async () => {
  const wasm = await load(buildSimdKernelWasmBytes());
  const f = Math.fround;
  const view = new DataView(new ArrayBuffer(4));
  const bits = (v) => (view.setFloat32(0, v), view.getInt32(0));
  for (const [iters, seed] of [[1, 0.5], [3000, 2.5]]) {
    let expected = 0;
    for (let lane = 0; lane < 4; lane++) {
      const rates = FP_RATES.map(f);
      const x = rates.map((_, i) => f(f(f(0.21 + i * 0.07) + f(lane * 0.013)) + f(f(seed) * f(0.001))));
      for (let n = 0; n < iters; n++) for (let i = 0; i < x.length; i++) x[i] = f(f(rates[i] * x[i]) * f(1 - x[i]));
      for (const v of x) expected ^= bits(v);
    }
    assert.equal(wasm.fp32_simd(iters, seed), expected);
  }
});

test('pointer ring visits every node once before repeating', async () => {
  const host = createKernelHost();
  await host.init(buildCpuKernelWasmBytes(), buildSimdKernelWasmBytes(), 3);
  const i32 = new Int32Array(host.memory());
  const seen = new Uint8Array(RING_NODES);
  let ptr = 0;
  for (let i = 0; i < RING_NODES; i++) { seen[ptr / 64]++; ptr = i32[ptr >> 2]; }
  assert.equal(ptr, 0);
  assert.ok(seen.every((v) => v === 1));
});

test('a batch reports op counts, absolute times and an untimed warm lap', async () => {
  const host = createKernelHost();
  const info = await host.init(buildCpuKernelWasmBytes(), buildSimdKernelWasmBytes(), 0);
  assert.equal(info.usedWasm, true);
  assert.equal(info.usedSimd, true);
  const b = host.runBatch(12345, 1);
  assert.ok(Math.abs(b.endMs - (performance.timeOrigin + performance.now())) < 50);
  const timed = b.intMs + b.fpMs + b.simdMs + b.chaseMs;
  assert.ok(b.endMs - b.startMs > timed, 'warm lap counts as busy time but not as chase time');
  assert.ok(b.intOps > 0 && b.fpOps > 0 && b.simdOps > 0 && b.chaseHops >= RING_NODES * 2);
});

test('without WebAssembly the JavaScript kernels take over, same FP result', async () => {
  const host = createKernelHost();
  const info = await host.init(new Uint8Array([1, 2, 3]), new Uint8Array([1]), 0);
  assert.equal(info.usedWasm, false);
  assert.equal(info.usedSimd, false);
  assert.equal(host.kernels().fp64_fpu(500, 2), fpReference(500, 2).reduce((s, v) => s + v, 0));
  const b = host.runBatch(1, 0.1);
  assert.equal(b.simdOps, 0);
  assert.ok(b.chaseHops > 0);
});

test('a clock with 1 ms steps times the pointer walk as well as an exact one', async () => {
  const exactNow = performance.now.bind(performance);
  const reads = [];
  performance.now = () => {
    reads.push(exactNow());
    return Math.floor(reads.at(-1));
  };
  try {
    const host = createKernelHost();
    const { clockTickMs } = await host.init(buildCpuKernelWasmBytes(), buildSimdKernelWasmBytes(), 0);
    assert.equal(clockTickMs, 1);
    let coarseMs = 0;
    let exactMs = 0;
    for (let i = 0; i < 40; i++) {
      const b = host.runBatch(i + 1, 0.02, 10);
      if (i < 10) continue;
      coarseMs += b.chaseMs;
      exactMs += reads.at(-1) - reads.at(-2);
    }
    assert.ok(exactMs / 30 > 4 && exactMs / 30 < 25, `each walk took ${exactMs / 30} ms`);
    assert.ok(near(coarseMs / exactMs, 1, 0.05), `${coarseMs} ms against ${exactMs} ms`);
  } finally {
    delete performance.now;
  }
});
