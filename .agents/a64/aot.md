# Ahead-of-time translation (plan, 2026-12-04)

Why: app launches are bound by the interpreter, not by compiled code. A
headless Chromium start (VeilOS image, Node VM, 1 CPU) takes 20-22 s; the
main thread spends 49% in kw_run, 9% in its helpers (decode, validate,
translate, generic) and 15% in compiled code. Lowering the compile threshold
does not help: a region module costs about 1 ms in V8 (lazy compilation, so an
async WebAssembly.compile still pays at the first call), and lukewarm code
never repays it (threshold 8192: 28 s per start, 16 s of it compiling).

## Measurements

- Launch profile (`--profile`, one Chromium start, 2.66 G user instructions):
  50% of instructions in 39 code pages, 80% in 1.1 MiB, 90% in 2.6 MiB, 99% in
  13 MiB, 18 MiB touched. The dynamic linker is 9.6% (58 processes).
- `kwemu-a64-aotscan` (src/a64/aotscan.zig): share of instructions the JIT
  translates inline: 7-Zip 99.8%, fish 99.5%, libc 99.6%, ld.so 99.5%,
  Chromium 95.4% (the rest: AdvSIMD arithmetic and moves, called through the
  interpreter). Static blocks are 3.5-4.7 instructions, so the unit of
  translation is the function, not the block.
- Chromium's .text is 237 MiB (62 M instructions) and its .eh_frame covers
  about 2%. At today's ~39 wasm bytes per guest instruction the whole binary
  would be ~2.4 GB of wasm: packs must be profile-guided, and function entries
  come from BL targets (plus FDEs where present), not from unwind tables.
- ASLR off in VeilOS (rootfs/etc/sysctl.d/90-veil-aslr.conf) makes pcs the
  same in every process and launch, which a cache keyed by pc needs.

## Steps

1. Position-independent region modules: no block-table positions or tenured
   op numbers in the code (member checks against the exec-TLB generation and
   the block's pc instead), so one module serves every process and launch.
2. A module cache keyed by (pc range, hash of the raw words): kept across
   processes, then across sessions (served packs compiled with
   compileStreaming, which the browser caches as compiled code).
3. Leaner output per guest instruction (registers in locals across a whole
   function, flag liveness, direct calls), measured as wasm bytes and Liftoff
   time per instruction.
4. Pack builder: profile a launch, take the pages up to ~95% of instructions,
   translate their functions offline, ship them with the image.

Go/no-go after step 2: repeat launches of Chromium and fish must get faster
than the first by the share of time the interpreter had.

## Progress

- Step 1 done (uncommitted): members are checked by pc and Block.hash (64-bit
  hash of the raw words, a64/tier.zig rawHash) in either way of their block
  set; the way found is kept in a local (l_way). 7-Zip harness 580 -> 564 MIPS.
- Step 2 started: modules freed by a re-decode or a tenured-ring drop stay
  installed (State.kept); State.ix maps a member pc to (entry, member,
  generation), and a block decoded with the same pc and words is adopted
  into that module at decode (`adopt`) instead of counting to the threshold.
- Stats run (default threshold, boot + 3 Chromium starts): only 1435 compiles
  and 1.4 s compiling in all; 58% of instructions compiled, 12.9 M decodes,
  158 nursery resets. At the default threshold the interpreter's share, not
  module churn, is the cost.
- Bug found and fixed: chainOut read State.size as u16 after size became u32
  (growth limit wrong, chaining lost on v2: the chaining unit test failed).
- Go/no-go after step 2: NO-GO for compiling more at runtime. Chromium x3,
  node pinned to 2 cores (N4000-like): baseline 25.3/23.3/23.6 s; steps 1-2
  at the default threshold 25.6/23.4/22.9 s; threshold 8192 (+8192 slots,
  1M ring) 49.1/45.7/47.5 s. V8 tiers our modules up with TurboFan on worker
  threads (47% of all host CPU in a 16-core profile), which on 2 cores takes
  the guest's CPU. Only offline packs compiled with compileStreaming (browser
  code cache across sessions) can avoid paying compile cost at launch.
- Profile of kw_run at 85% compiled: ~21% of it is cache misses on the 8 MiB
  block table (pc compare of way 0, then way 1 on another line), 6% op fetch,
  5% the State.ix lookup at decode (now behind a 64 KiB bitmap, ix_any).
- npool 8192 breaks the wasm64+jit unit tests (out-of-bounds trap in the
  branch tests); not investigated, sizes are back to 1024 / 512K ring.

- Steps 1-2 reverted after the NO-GO (Block.hash, l_way, State.kept/ix/adopt
  and the page generations are gone; the engine is the pre-step-1 one). Kept:
  the chainOut size fix, dtlb_bits 14, the fill list, a power-of-two assert
  on ten_default (1536K made Chromium abort), KW_CPU_SIZE 48 MiB, and
  KWEMU_JIT_THRESHOLD in kernel/build.sh. Full `zig build test`: 1020 ok,
  0 FAIL; the JIT-chaining unit run passed 10 of 10 after one failure in the
  tier fuzz that did not come back. aotscan (src/a64/aotscan.zig) stays as
  the tool that measured what an ahead-of-time translator would see.
