"""Build the upstream KataGo analysis and GTP front ends for browser workers.

Writes one loader and two modules under public/native: katago.wasm, whose
arithmetic matches the desktop SSE2 build, and katago-relaxed.wasm, the same
program with fused multiply-adds for browsers that have relaxed SIMD.
"""
import os
import re
import shutil
import subprocess
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

REVISION = "0dc9b4d84cb0f48deac406c6cd97acc532fb0185"
root = Path(__file__).resolve().parent.parent
cache = root / '.external' / 'native'
out = root / 'public' / 'native'
cache.mkdir(parents=True, exist_ok=True)
out.mkdir(parents=True, exist_ok=True)
checkout = Path(os.environ.get('KATAGO_SRC', cache / 'KataGo')).resolve()
if not checkout.exists():
    subprocess.run(['git', 'init', str(checkout)], check=True)
    subprocess.run(['git', 'fetch', '--depth=1', 'https://github.com/lightvector/KataGo.git', REVISION], cwd=checkout, check=True)
    subprocess.run(['git', 'checkout', '--detach', 'FETCH_HEAD'], cwd=checkout, check=True)
if (subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=checkout, text=True).strip() != REVISION
        or subprocess.call(['git', 'diff', '--quiet', 'HEAD', '--', 'cpp'], cwd=checkout)):
    raise SystemExit('Expected a clean KataGo cpp tree at ' + REVISION)
cpp = checkout / 'cpp'
eigen = Path(os.environ.get('EIGEN_INCLUDE', '/usr/include/eigen3'))
if not (eigen / 'Eigen/Dense').is_file():
    raise SystemExit('Set EIGEN_INCLUDE to an Eigen 3.4.0 include directory')
os.environ.setdefault('SOURCE_DATE_EPOCH', '1700000000')
# Clang targeting WASM reports an old GNU compatibility version. Disable
# Eigen 3.4.0's inline x86 assembly workaround and use its SIMD intrinsics.
patched = cache / 'eigen'
if patched.exists():
    shutil.rmtree(patched)
shutil.copytree(eigen, patched)
packet = patched / 'Eigen/src/Core/arch/SSE/PacketMath.h'
packet.write_text(packet.read_text().replace('#if EIGEN_COMP_GNUC && EIGEN_COMP_GNUC < 63',
                                                 '#if !defined(__EMSCRIPTEN__) && EIGEN_COMP_GNUC && EIGEN_COMP_GNUC < 63'))
# With relaxed SIMD a multiply-add is one instruction on every CPU with FMA.
# Eigen only looks for the x86 intrinsic, so name the WASM one.
guard = '#ifdef EIGEN_VECTORIZE_FMA\ntemplate<> EIGEN_STRONG_INLINE Packet4f pmadd('
text = packet.read_text()
if text.count(guard) != 1:
    raise SystemExit('Unexpected Eigen SSE packet implementation')
packet.write_text(text.replace(guard, """#ifdef __wasm_relaxed_simd__
#include <wasm_simd128.h>
template<> EIGEN_STRONG_INLINE Packet4f pmadd(const Packet4f& a, const Packet4f& b, const Packet4f& c) {
  return (Packet4f)wasm_f32x4_relaxed_madd((v128_t)a,(v128_t)b,(v128_t)c);
}
#endif
""" + guard))
eigen = patched
flags = ['-O3', '-pthread', '-msimd128', '-msse2', '-fwasm-exceptions', '--use-port=zlib', '-std=c++17',
         '-DNDEBUG', '-DUSE_EIGEN_BACKEND', '-DNO_LIBZIP', '-D__unix=1', '-I'+str(cpp), '-I'+str(cpp/'external'),
         '-isystem', str(eigen), '-isystem', str(cpp/'external/tclap-1.2.5/include'),
         '-isystem', str(cpp/'external/filesystem-1.5.8/include')]
# Eigen includes the unused MMX header alongside SSE2. Emscripten implements SSE2 only.
(cache / 'mmintrin.h').write_text('#pragma once\n')
# Keep the two front ends and their dependency closure. Other subcommands pull
# in training, tuning, test fixtures and filesystem-oriented offline tools.
parts = {
 'tests': 'testcommon',
 'command': 'analysis gtp commandline',
 'neuralnet': 'eigenbackend nninputs sgfmetadata modelversion nneval desc debugprint',
 'program': 'setup playutils playsettings play gtpconfig',
 'game': 'board boardhistory graphhash rules',
 'core': 'global base64 bsearch commandloop config_parser datetime elo fancymath fileutils hash logger mainargs makedir md5 multithread parallel rand rand_helpers sha2 test threadsafecounter threadsafequeue timer',
 'dataio': 'sgf loadmodel homedata files',
 'search': 'timecontrols searchparams mutexpool search searchnode searchresults searchhelpers searchexplorehelpers searchmirror searchmultithreadhelpers searchnnhelpers searchtimehelpers searchupdatehelpers asyncbot distributiontable localpattern searchnodetable subtreevaluebiastable evalcache patternbonustable analysisdata reportedsearchvalues',
}
sources = [cpp / directory / (name+'.cpp') for directory, names in parts.items() for name in names.split()]
# The desktop GCC build evaluates the two sides of the seed concatenation
# right-to-left. Clang evaluates them left-to-right. Keep the same random
# stream for deterministic tests, including human-policy exploration. Work
# from a private copy so the upstream checkout stays unmodified.
analysis = cpp / 'command/analysis.cpp'
original = 'string searchRandSeed = Global::uint64ToHexString(seedRand.nextUInt64()) + Global::uint64ToHexString(seedRand.nextUInt64());'
ordered = ('string suffix = Global::uint64ToHexString(seedRand.nextUInt64()); '
           'string searchRandSeed = Global::uint64ToHexString(seedRand.nextUInt64()) + suffix;')
assert analysis.read_text().count(original) == 1
(cache / 'analysis.cpp').write_text(analysis.read_text().replace(original, ordered))
sources[sources.index(analysis)] = cache / 'analysis.cpp'
# Tune the matrix kernel, about 75% of a search, for WebAssembly. Upstream
# picks its row count from the register count, which Eigen derives from the
# pointer size: wasm32 looks like 32-bit x86 and got 2 rows at a time. Five rows
# fit the 16 registers a browser's x86 code has, and split the 25 Winograd
# tiles of a 19x19 board evenly. The unrolled loop reads at constant offsets,
# which V8 folds into the load. Every output still sums the same products in
# the same order, so results do not change by a bit.
kernels = (cpp / 'neuralnet/eigenkernels.h').read_text()
kernels, rows = re.subn(r'static constexpr int GEMM_MR =\n.*?;', 'static constexpr int GEMM_MR = 5;', kernels, flags=re.S)
loop = """  for(int k = 0; k < kc; k++) {
    const Packet w0 = ploadu<Packet>(panel);
    const Packet w1 = ploadu<Packet>(panel+PACKET_SIZE);
    EIGENKERNELS_FOR_EACH_ROW(EIGENKERNELS_STEP)
    Eigen::internal::prefetch(prefetch);
    prefetch += prefetchStep;
    panel += GEMM_NR;
  }
"""
if rows != 1 or kernels.count(loop) != 1 or kernels.count('pset1<Packet>(in##i[k])') != 1:
    raise SystemExit('Unexpected KataGo matrix kernel')
kernels = kernels.replace('pset1<Packet>(in##i[k])', 'pset1<Packet>(in##i[u])').replace(loop, """#define EIGENKERNELS_ADVANCE(i) if constexpr(MR > i) in##i += advance;
#define EIGENKERNELS_COLUMN(column) { \\
    constexpr int u = column; \\
    const Packet w0 = ploadu<Packet>(panel+u*GEMM_NR); \\
    const Packet w1 = ploadu<Packet>(panel+u*GEMM_NR+PACKET_SIZE); \\
    EIGENKERNELS_FOR_EACH_ROW(EIGENKERNELS_STEP) \\
  }
  // WebAssembly has no prefetch.
  (void)prefetch; (void)prefetchStep;
  int k = kc;
  for(; k >= 4; k -= 4) {
    constexpr int advance = 4;
    EIGENKERNELS_COLUMN(0) EIGENKERNELS_COLUMN(1) EIGENKERNELS_COLUMN(2) EIGENKERNELS_COLUMN(3)
    EIGENKERNELS_FOR_EACH_ROW(EIGENKERNELS_ADVANCE)
    panel += advance*GEMM_NR;
  }
  for(; k > 0; k--) {
    constexpr int advance = 1;
    EIGENKERNELS_COLUMN(0)
    EIGENKERNELS_FOR_EACH_ROW(EIGENKERNELS_ADVANCE)
    panel += advance*GEMM_NR;
  }
#undef EIGENKERNELS_ADVANCE
#undef EIGENKERNELS_COLUMN
""")
backend = cpp / 'neuralnet/eigenbackend.cpp'
original = '#include "../neuralnet/eigenkernels.h"'
if backend.read_text().count(original) != 1:
    raise SystemExit('Unexpected KataGo Eigen backend')
(cache / 'eigenkernels.h').write_text(kernels)
(cache / 'eigenbackend.cpp').write_text(backend.read_text().replace(original, '#include "eigenkernels.h"'))
sources[sources.index(backend)] = cache / 'eigenbackend.cpp'
version = (cpp / 'main.cpp').read_text()
version = version[version.index('string Version::getKataGoVersion()'):]
(cache / 'version.inc').write_text('#define GIT_REVISION "' + REVISION + '"\n' + version)
sources.append(root / 'native/entry.cpp')

relaxed = ['-mrelaxed-simd']

def compile_one(src, extra=(), suffix=''):
    obj = cache / (src.stem+suffix+'.o')
    print(obj.name, flush=True)
    # The private copies include their neighbors in the upstream tree.
    includes = ['-I'+str(cpp / 'command')] if src.parent == cache else []
    subprocess.run(['em++', *flags, *extra, '-I'+str(cache), *includes, '-c', str(src), '-o', str(obj)], check=True)
    return str(obj)

with ThreadPoolExecutor(max_workers=int(os.environ.get('JOBS', '4'))) as pool:
    # Only network inference differs between the two modules.
    fused = pool.submit(compile_one, cache / 'eigenbackend.cpp', relaxed, '-relaxed')
    objects = list(pool.map(compile_one, sources))
    fused = fused.result()
# Emscripten 4.0.21 releases the sync context's mutex before signaling.
# A caller that has not yet entered pthread_cond_wait can observe DONE and
# destroy its stack context before that signal. Keep both notifications
# inside the lock. Link the private object before the system archive.
emroot = Path(shutil.which('emcc')).resolve().parent
if not (emroot / 'emscripten-version.txt').read_text().strip().strip('"').startswith('4.0.21'):
    raise SystemExit('Use Emscripten 4.0.21 for this runtime patch')
pthreads = emroot / 'system/lib/pthread'
proxy = (pthreads / 'proxying.c').read_text()
release = '    pthread_mutex_unlock(&ctx->sync.mutex);'
signal = '    pthread_cond_signal(&ctx->sync.cond);'
if proxy.count(release+'\n'+signal) != 2:
    raise SystemExit('Unexpected Emscripten proxy context implementation')
(cache / 'proxying.c').write_text(proxy.replace(release+'\n'+signal, signal+'\n'+release))
system_includes = ['libc/musl/src/internal','libc/musl/src/include','libc/musl/include','libc','pthread']
subprocess.run(['emcc', '-pthread', '-O3', '-DNDEBUG', '-std=c99', '-D_XOPEN_SOURCE=700',
                *['-I'+str(emroot/'system/lib'/inc) for inc in system_includes], '-c',
                str(cache/'proxying.c'), '-o', str(cache/'proxying.o')], check=True)
objects.append(str(cache/'proxying.o'))

def link(objects, loader, extra=()):
    subprocess.run(['em++', *flags, *extra, *objects, '-o', str(loader),
                    '-sMODULARIZE', '-sEXPORT_ES6', '-sENVIRONMENT=worker,node', '-sPROXY_TO_PTHREAD',
                    '-sSTACK_SIZE=4194304', '-sDEFAULT_PTHREAD_STACK_SIZE=4194304',
                    '-sINITIAL_MEMORY=100663296', '-sALLOW_MEMORY_GROWTH', '-sMAXIMUM_MEMORY=2147483648',
                    '-sEXPORTED_RUNTIME_METHODS=FS,ccall', '-sEXIT_RUNTIME', '-sFORCE_FILESYSTEM'], check=True)

link(objects, out / 'katago.mjs')
# The app picks a module by overriding locateFile, so one loader must fit both.
variant = cache / 'relaxed' / 'katago.mjs'
variant.parent.mkdir(exist_ok=True)
plain = str(cache / 'eigenbackend.o')
link([fused if o == plain else o for o in objects], variant, relaxed)
if variant.read_bytes() != (out / 'katago.mjs').read_bytes():
    raise SystemExit('The two modules need different loaders')
shutil.copyfile(variant.with_suffix('.wasm'), out / 'katago-relaxed.wasm')
for asset in ['katago.mjs', 'katago.wasm', 'katago-relaxed.wasm']:
    (out / asset).chmod(0o644)
