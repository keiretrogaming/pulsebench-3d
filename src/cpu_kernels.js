/**
 * CPU kernels as hand-assembled WebAssembly, plus the host that runs them. Assembling the bytes here keeps the app a
 * single file and gives every device the same instructions.
 */

/**
 * Independent logistic-map chains from different starting points. The rate is chaotic, so values never settle and never
 * go denormal. One shared rate keeps the whole loop in registers.
 */
const FP_RATE = 3.97;
export const FP_CHAINS = 8;
export const FP_RATES = new Array(FP_CHAINS).fill(FP_RATE);
export const RING_NODES = 65536;
const RING_STRIDE = 64;

/** Arithmetic operations inside one loop iteration, counted from the kernels below. */
export const OPS_PER_ITER = { int: 24, fp: FP_CHAINS * 3, simd: FP_CHAINS * 3 * 4 };

const fpStart = (chain) => 0.21 + chain * 0.07;
const LANE_STEP = 0.013;
const SEED_STEP = 0.001;

const I32 = 0x7f;
const I64 = 0x7e;
const F32 = 0x7d;
const F64 = 0x7c;
const V128 = 0x7b;

const u32 = (v) => {
  const out = [];
  let n = v >>> 0;
  do {
    let b = n & 0x7f;
    n >>>= 7;
    if (n !== 0) b |= 0x80;
    out.push(b);
  } while (n !== 0);
  return out;
};

const s64 = (big) => {
  const out = [];
  let n = BigInt.asIntN(64, big);
  let more = true;
  while (more) {
    let b = Number(n & 0x7fn);
    n >>= 7n;
    if ((n === 0n && (b & 0x40) === 0) || (n === -1n && (b & 0x40) !== 0)) {
      more = false;
    } else {
      b |= 0x80;
    }
    out.push(b);
  }
  return out;
};

const f64 = (value) => [...new Uint8Array(new Float64Array([value]).buffer)];
const f32 = (...values) => [...new Uint8Array(new Float32Array(values).buffer)];
const str = (s) => [...u32(s.length), ...[...s].map((ch) => ch.charCodeAt(0))];
const vec = (items) => [...u32(items.length), ...items.flat()];
const section = (id, payload) => [id, ...u32(payload.length), ...payload];
const funcType = (params, results) => [0x60, ...vec(params.map((t) => [t])), ...vec(results.map((t) => [t]))];
const codeEntry = (body) => [...u32(body.length), ...body];
const wasmModule = (...sections) => new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, ...sections.flat()]);

/** `for (i = 0; i < param0; i++) body`, with i in the given local. */
const countedLoop = (counter, body) => [
  0x41, 0, 0x21, counter,
  0x02, 0x40,
  0x03, 0x40,
  0x20, counter, 0x20, 0, 0x4e, 0x0d, 1,
  ...body,
  0x20, counter, 0x41, 1, 0x6a, 0x21, counter,
  0x0c, 0,
  0x0b,
  0x0b,
];

// Locals of both FP kernels. 0 and 1 are the parameters. The rate and 1.0 come from mutable globals, because engines
// rebuild plain constants on every loop pass and that would cost more time than the math being measured.
const RATE = 2;
const ONE = 3;
const chains = FP_RATES.map((_, i) => ({ start: fpStart(i), local: 4 + i }));
const COUNTER = 4 + FP_CHAINS;
const loadGlobals = [0x23, 0, 0x21, RATE, 0x23, 1, 0x21, ONE];

/** x = (rate * x) * (1 - x) for every chain */
const chainSteps = (mul, sub) =>
  chains.flatMap(({ local }) => [0x20, RATE, 0x20, local, ...mul, 0x20, ONE, 0x20, local, ...sub, ...mul, 0x21, local]);

export function buildCpuKernelWasmBytes() {
  const K1 = 0x9e3779b97f4a7c15n;
  const K2 = 0xbf58476d1ce4e5b9n;
  const K3 = 0x94d049bb133111ebn;

  const fn0Body = [
    ...vec([
      [...u32(4), I64],
      [...u32(1), I32],
    ]),
    0x20, 1, 0xad, 0x42, ...s64(K1), 0x85, 0x21, 2,
    0x20, 2, 0x42, ...s64(K2), 0x7e, 0x42, ...s64(0x13379b53n), 0x7c, 0x21, 3,
    0x20, 3, 0x42, ...s64(K3), 0x85, 0x21, 4,
    0x20, 2, 0x20, 4, 0x7c, 0x21, 5,

    0x41, 0, 0x21, 6,
    0x02, 0x40,
    0x03, 0x40,
    0x20, 6, 0x20, 0, 0x4e, 0x0d, 1,

    0x20, 2, 0x42, ...s64(K1), 0x7c, 0x42, ...s64(17n), 0x89, 0x20, 3, 0x85, 0x21, 2,
    0x20, 3, 0x42, ...s64(K2), 0x7e, 0x20, 2, 0x7c, 0x21, 3,

    0x20, 4, 0x42, ...s64(K3), 0x7c, 0x42, ...s64(23n), 0x8a, 0x20, 5, 0x85, 0x21, 4,
    0x20, 5, 0x42, ...s64(K1), 0x7e, 0x20, 4, 0x7c, 0x21, 5,

    0x20, 2, 0x20, 4, 0x42, ...s64(29n), 0x88, 0x85, 0x42, ...s64(K3), 0x7e, 0x21, 2,
    0x20, 4, 0x20, 3, 0x7c, 0x20, 5, 0x42, ...s64(13n), 0x89, 0x85, 0x21, 4,
    0x20, 3, 0x20, 2, 0x42, ...s64(31n), 0x88, 0x85, 0x21, 3,
    0x20, 5, 0x20, 4, 0x42, ...s64(K2), 0x85, 0x7c, 0x21, 5,
    0x20, 2, 0x20, 5, 0x7c, 0x20, 3, 0x42, ...s64(9n), 0x89, 0x85, 0x21, 2,
    0x20, 3, 0x20, 4, 0x7c, 0x21, 3,

    0x20, 6, 0x41, 1, 0x6a, 0x21, 6,
    0x0c, 0,
    0x0b,
    0x0b,

    0x20, 2, 0x20, 3, 0x85, 0x20, 4, 0x85, 0x20, 5, 0x85, 0xa7,
    0x0b,
  ];

  const fn1Body = [
    ...vec([[...u32(FP_CHAINS + 2), F64], [...u32(1), I32]]),
    ...loadGlobals,
    ...chains.flatMap(({ start, local }) => [0x44, ...f64(start), 0x20, 1, 0x44, ...f64(SEED_STEP), 0xa2, 0xa0, 0x21, local]),
    ...countedLoop(COUNTER, chainSteps([0xa2], [0xa1])),
    ...chains.flatMap(({ local }, i) => [0x20, local, ...(i > 0 ? [0xa0] : [])]),
    0x0b,
  ];

  const fn2Body = [
    ...vec([[...u32(4), I32]]),
    0x41, 0, 0x21, 2,
    0x41, 0, 0x21, 3,

    0x02, 0x40,
    0x03, 0x40,
    0x20, 2, 0x20, 0, 0x4e, 0x0d, 1,

    0x20, 1, 0x28, 2, ...u32(4), 0x21, 4,
    0x20, 1, 0x28, 2, ...u32(8), 0x21, 5,
    0x20, 3,
    0x20, 5, 0x20, 4, 0x6b,
    0x20, 1, 0x28, 2, ...u32(12),
    0x73, 0x6a, 0x21, 3,

    0x20, 1, 0x28, 2, ...u32(0), 0x21, 1,

    0x20, 2, 0x41, 1, 0x6a, 0x21, 2,
    0x0c, 0,
    0x0b,
    0x0b,

    0x20, 3, 0x20, 1, 0x73,
    0x0b,
  ];

  return wasmModule(
    section(1, vec([funcType([I32, I32], [I32]), funcType([I32, F64], [F64])])),
    section(3, vec([[0], [1], [0]])),
    section(5, vec([[0x00, ...u32(128)]])), // 8 MB per thread
    section(6, vec([FP_RATE, 1].map((value) => [F64, 0x01, 0x44, ...f64(value), 0x0b]))),
    section(
      7,
      vec([
        [...str('mem'), 0x02, 0x00],
        [...str('int_alu'), 0x00, 0x00],
        [...str('fp64_fpu'), 0x00, 0x01],
        [...str('bvh_cache'), 0x00, 0x02],
      ])
    ),
    section(10, vec([codeEntry(fn0Body), codeEntry(fn1Body), codeEntry(fn2Body)]))
  );
}

/** The FP kernel again on 128-bit vectors. Kept in its own module so a browser without SIMD still runs the others. */
export function buildSimdKernelWasmBytes() {
  const simd = (op) => [0xfd, ...u32(op)];
  const v128Const = (...lanes) => [...simd(0x0c), ...f32(...lanes)];
  const splat = (value) => v128Const(value, value, value, value);
  const ADD = simd(0xe4);
  const SUB = simd(0xe5);
  const MUL = simd(0xe6);
  const XOR = simd(0x51);
  const lane = (n) => [...simd(0x1b), n];
  const startLanes = (start) => [0, 1, 2, 3].map((n) => Math.fround(Math.fround(start) + Math.fround(n * LANE_STEP)));
  const bits = RATE;

  const body = [
    ...vec([[...u32(FP_CHAINS + 2), V128], [...u32(1), I32]]),
    ...loadGlobals,
    ...chains.flatMap(({ start, local }) => [
      ...v128Const(...startLanes(start)), 0x20, 1, 0x43, ...f32(SEED_STEP), 0x94, ...simd(0x13), ...ADD, 0x21, local,
    ]),
    ...countedLoop(COUNTER, chainSteps(MUL, SUB)),
    ...chains.flatMap(({ local }, i) => [0x20, local, ...(i > 0 ? XOR : [])]), 0x21, bits,
    ...[0, 1, 2, 3].flatMap((n) => [0x20, bits, ...lane(n), ...(n > 0 ? [0x73] : [])]),
    0x0b,
  ];
  return wasmModule(
    section(1, vec([funcType([I32, F32], [I32])])),
    section(3, vec([[0]])),
    section(6, vec([FP_RATE, 1].map((value) => [V128, 0x01, ...splat(value), 0x0b]))),
    section(7, vec([[...str('fp32_simd'), 0x00, 0x00]])),
    section(10, vec([codeEntry(body)]))
  );
}

export const KERNEL_CONFIG = {
  rate: FP_RATE,
  starts: FP_RATES.map((_, i) => fpStart(i)),
  seedStep: SEED_STEP,
  ops: OPS_PER_ITER,
  ringNodes: RING_NODES,
  ringStride: RING_STRIDE,
};

/**
 * Runs the kernels in a worker or on the main thread. Workers receive this function as source text, so it may only
 * use its own argument and browser globals.
 */
export function createKernelHost(config = KERNEL_CONFIG) {
  let kernels = null;
  let simd = null;
  let chaseLaps = 2;
  let recentLaps = 0;
  let recentMs = 0;

  /** Smallest step of this browser's clock. Privacy settings round it to anything from 0.005 to 100 ms. */
  function measureClockTick() {
    const steps = [];
    const start = performance.now();
    let last = start;
    while (steps.length < 9 && last - start < 300) {
      const now = performance.now();
      if (now > last) steps.push(now - last);
      last = now;
    }
    return steps.sort((a, b) => a - b)[steps.length >> 1];
  }

  /** Sizes the next pointer walk from earlier ones, never from the clock while it runs, because that would bias it. */
  function planChaseLaps(laps, ms, targetMs) {
    recentLaps = recentLaps * 0.7 + laps;
    recentMs = recentMs * 0.7 + ms;
    const wanted = recentMs > 0 ? (targetMs * recentLaps) / recentMs : laps * 2;
    return Math.max(1, Math.min(200, Math.round(wanted)));
  }

  const absoluteNow = () => performance.timeOrigin + performance.now();

  // Sattolo's shuffle gives one cycle through all 4 MB, in an order the prefetcher cannot follow.
  function fillRing(buffer, threadId) {
    const { ringNodes, ringStride } = config;
    const i32 = new Int32Array(buffer);
    const order = Uint32Array.from({ length: ringNodes }, (_, i) => i);
    let s = (0x9e3779b9 ^ ((threadId + 1) * 0x85ebca6b)) >>> 0;
    for (let i = ringNodes - 1; i > 0; i--) {
      s ^= s << 13; s >>>= 0;
      s ^= s >>> 17; s >>>= 0;
      s ^= s << 5; s >>>= 0;
      const j = s % i;
      const tmp = order[i];
      order[i] = order[j];
      order[j] = tmp;
    }
    for (let i = 0; i < ringNodes; i++) {
      const cur = order[i];
      const base = (cur * ringStride) >> 2;
      i32[base] = order[(i + 1) % ringNodes] * ringStride;
      i32[base + 1] = (cur * 17) & 1023;
      i32[base + 2] = ((cur * 17) & 1023) + 64 + (cur & 31);
      i32[base + 3] = (cur & 15) + 1;
    }
  }

  /** Same algorithms in plain JavaScript, for pages where WebAssembly is blocked. Integer math is 32-bit here. */
  function createJsKernels() {
    const buffer = new ArrayBuffer(8 * 1024 * 1024);
    const i32 = new Int32Array(buffer);
    return {
      mem: { buffer },
      int_alu(iters, seed) {
        let a = (seed ^ 0x9e3779b9) | 0;
        let b = (Math.imul(a, 0x85ebca6b) + 0x13379b53) | 0;
        let c = (b ^ 0xc2b2ae35) | 0;
        let d = (a + c) | 0;
        for (let i = 0; i < iters; i++) {
          const t1 = (a + 0x9e3779b9) | 0;
          a = (((t1 << 13) | (t1 >>> 19)) ^ b) | 0;
          b = (Math.imul(b, 0x85ebca6b) + a) | 0;
          const t2 = (c + 0xc2b2ae35) | 0;
          c = (((t2 >>> 11) | (t2 << 21)) ^ d) | 0;
          d = (Math.imul(d, 0x9e3779b9) + c) | 0;
          a = Math.imul(a ^ (c >>> 15), 0xc2b2ae35) | 0;
          c = ((c + b) ^ ((d << 7) | (d >>> 25))) | 0;
          b = (b ^ (a >>> 16)) | 0;
          d = (d + (c ^ 0x85ebca6b)) | 0;
          a = ((a + d) ^ ((b << 9) | (b >>> 23))) | 0;
          b = (b + c) | 0;
        }
        return (a ^ b ^ c ^ d) | 0;
      },
      fp64_fpu(iters, seed) {
        const { rate } = config;
        let [x0, x1, x2, x3, x4, x5, x6, x7] = config.starts.map((start) => start + seed * config.seedStep);
        for (let i = 0; i < iters; i++) {
          x0 = rate * x0 * (1 - x0);
          x1 = rate * x1 * (1 - x1);
          x2 = rate * x2 * (1 - x2);
          x3 = rate * x3 * (1 - x3);
          x4 = rate * x4 * (1 - x4);
          x5 = rate * x5 * (1 - x5);
          x6 = rate * x6 * (1 - x6);
          x7 = rate * x7 * (1 - x7);
        }
        return x0 + x1 + x2 + x3 + x4 + x5 + x6 + x7;
      },
      bvh_cache(steps, ptrBytes) {
        let idx = ptrBytes >> 2;
        let acc = 0;
        for (let i = 0; i < steps; i++) {
          const boxMin = i32[idx + 1];
          const boxMax = i32[idx + 2];
          acc = (acc + ((boxMax - boxMin) ^ i32[idx + 3])) | 0;
          idx = i32[idx] >> 2;
        }
        return (acc ^ (idx << 2)) | 0;
      },
    };
  }

  return {
    async init(wasmBytes, simdBytes, threadId) {
      let usedWasm = true;
      try {
        kernels = (await WebAssembly.instantiate(wasmBytes)).instance.exports;
      } catch {
        usedWasm = false;
        kernels = createJsKernels();
      }
      try {
        simd = usedWasm ? (await WebAssembly.instantiate(simdBytes)).instance.exports : null;
      } catch {
        simd = null;
      }
      fillRing(kernels.mem.buffer, threadId);
      return { usedWasm, usedSimd: Boolean(simd), clockTickMs: measureClockTick() };
    },
    memory: () => kernels.mem.buffer,
    kernels: () => kernels,
    /** One round of every kernel. `chaseTargetMs` of 0 runs a single lap, for warming up. */
    runBatch(seed, scale, chaseTargetMs = 10) {
      const intIters = Math.round(5e6 * scale);
      const fpIters = Math.round(11e6 * scale);
      const simdIters = simd ? fpIters : 0;
      const laps = chaseTargetMs > 0 ? chaseLaps : 1;
      const chaseHops = config.ringNodes * laps;

      const startMs = absoluteNow();
      let checksum = kernels.int_alu(intIters, seed | 0);
      const intEnd = absoluteNow();
      checksum ^= kernels.fp64_fpu(fpIters, (seed % 1000) / 7) * 1e6;
      const fpEnd = absoluteNow();
      if (simd) checksum ^= simd.fp32_simd(simdIters, (seed % 1000) / 7);
      const simdEnd = absoluteNow();
      // One untimed lap brings the ring back into cache, so the timed laps measure steady latency.
      checksum ^= kernels.bvh_cache(config.ringNodes, 0);
      const warmEnd = absoluteNow();
      checksum ^= kernels.bvh_cache(chaseHops, 0);
      const endMs = absoluteNow();
      if (chaseTargetMs > 0) chaseLaps = planChaseLaps(laps, endMs - warmEnd, chaseTargetMs);

      return {
        startMs,
        endMs,
        intMs: intEnd - startMs,
        fpMs: fpEnd - intEnd,
        simdMs: simdEnd - fpEnd,
        chaseMs: endMs - warmEnd,
        intOps: intIters * config.ops.int,
        fpOps: fpIters * config.ops.fp,
        simdOps: simdIters * config.ops.simd,
        chaseHops,
        checksum,
      };
    },
  };
}
