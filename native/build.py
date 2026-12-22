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

def private_copy(source, *edits):
    """Build an edited copy of an upstream file, leaving the checkout unmodified."""
    text = source.read_text()
    for old, new, count in edits:
        if text.count(old) != count:
            raise SystemExit('Unexpected contents of ' + source.name)
        text = text.replace(old, new)
    (cache / source.name).write_text(text)
    sources[sources.index(source)] = cache / source.name

# The desktop GCC build evaluates the two sides of the seed concatenation
# right-to-left. Clang evaluates them left-to-right. Keep the same random
# stream for deterministic tests, including human-policy exploration.
private_copy(cpp / 'command/analysis.cpp', (
    'string searchRandSeed = Global::uint64ToHexString(seedRand.nextUInt64()) + Global::uint64ToHexString(seedRand.nextUInt64());',
    'string suffix = Global::uint64ToHexString(seedRand.nextUInt64()); '
    'string searchRandSeed = Global::uint64ToHexString(seedRand.nextUInt64()) + suffix;', 1))
# Let the page stop a search in progress: katago_stop in entry.cpp.
private_copy(cpp / 'search/search.cpp', (
    'if(shouldStop || shouldStopNow.load(std::memory_order_relaxed)) {',
    'if(shouldStop || shouldStopNow.load(std::memory_order_relaxed) || browserStopped.load(std::memory_order_relaxed)) {', 1), (
    'void Search::runWholeSearch(Player movePla) {',
    'extern std::atomic<bool> browserStopped;\nvoid Search::runWholeSearch(Player movePla) {', 1))
# Loading a network hashed the whole file, a fifth of the time it took, to tell
# apart networks that share an evaluator. An evaluator here only ever has one.
private_copy(cpp / 'neuralnet/desc.cpp', (
    'FileUtils::loadFileIntoString(fileName,expectedSha256,uncompressed,&sha256Buf);',
    'FileUtils::loadFileIntoString(fileName,expectedSha256,uncompressed,expectedSha256 == "" ? NULL : &sha256Buf);', 2),
    # The backend frees the weights this counted.
    ('  return (int64_t)weights.size();\n}\n\nvoid ConvLayerDesc::scaleOutputChannels',
     '  return (int64_t)convYSize * convXSize * inChannels * outChannels;\n}\n\nvoid ConvLayerDesc::scaleOutputChannels', 1))
# A stream reads a file 4 KB at a time, and each read is a call to the worker
# that owns the virtual filesystem: 25,000 of them for the Strong network, the
# largest part of loading it. Ask for the whole file.
private_copy(cpp / 'core/fileutils.cpp', ("""  in.read(&str[0], fileSize);
  in.close();
""", """  in.close();
  const int fd = ::open(filename.c_str(), O_RDONLY);
  for(size_t pos = 0; pos < str.size();) {
    const ssize_t count = fd < 0 ? -1 : ::read(fd, &str[pos], str.size() - pos);
    if(count <= 0)
      throw IOError("Could not read " + filename);
    pos += (size_t)count;
  }
  ::close(fd);
""", 1))
# The app never sets the numbered families of options this tries 100,000 names of.
private_copy(cpp / 'program/setup.cpp', ('for(int j = 1; j<100000; j++) {', 'for(int j = 1; j<=1; j++) {', 1))
# Each thread evaluated an empty board and threw it away before the engine would
# answer. That is for GPU libraries; this backend has nothing to warm up.
private_copy(cpp / 'neuralnet/nneval.cpp', (
    'if(gpuHandle == NULL || debugSkipNeuralNet || loadedModel == NULL)\n    return;\n\n  // The backend reports',
    'if(true)\n    return;\n\n  // The backend reports', 1))
# A startup table of 700,000 weighted sums. Each was one chain of dependent
# additions. Four at a time wait on each other a quarter as long, and add the
# same numbers in the same order.
private_copy(cpp / 'neuralnet/nninputs.cpp', ("""  for(int meanIdx = 0; meanIdx < svTableMeanLen; meanIdx++) {
    int meanSteps = (meanIdx - svTableMeanRadius) * stepsPerUnit - stepsPerUnit/2;
    for(int stdevIdx = 0; stdevIdx < svTableStdevLen; stdevIdx++) {
      double wSum = 0.0;
      double wsvSum = 0.0;
      for(int i = minStdevSteps; i <= maxStdevSteps; i++) {
        int xSteps = meanSteps + stdevIdx * i;
        double w = normalPDF[i-minStdevSteps];
        assert(xSteps >= minSVSteps && xSteps <= maxSVSteps);
        double sv = svPrecomp[xSteps-minSVSteps];
        wSum += w;
        wsvSum += w*sv;
      }
      expectedSVTable[meanIdx*svTableStdevLen + stdevIdx] = wsvSum / wSum;
    }
  }
""", """  double wSum = 0.0;
  for(int i = minStdevSteps; i <= maxStdevSteps; i++)
    wSum += normalPDF[i-minStdevSteps];
  for(int group = 0; group < svTableMeanLen; group += 4) {
    // The last group overlaps the one before it.
    const int meanIdx = std::min(group, svTableMeanLen - 4);
    const double* sv = svPrecomp - minSVSteps + (meanIdx - svTableMeanRadius) * stepsPerUnit - stepsPerUnit/2;
    for(int stdevIdx = 0; stdevIdx < svTableStdevLen; stdevIdx++) {
      double sum0 = 0.0, sum1 = 0.0, sum2 = 0.0, sum3 = 0.0;
      for(int i = minStdevSteps; i <= maxStdevSteps; i++) {
        const double w = normalPDF[i-minStdevSteps];
        const double* at = sv + stdevIdx * i;
        sum0 += w*at[0];
        sum1 += w*at[stepsPerUnit];
        sum2 += w*at[2*stepsPerUnit];
        sum3 += w*at[3*stepsPerUnit];
      }
      double* row = expectedSVTable + meanIdx*svTableStdevLen + stdevIdx;
      row[0] = sum0 / wSum;
      row[svTableStdevLen] = sum1 / wSum;
      row[2*svTableStdevLen] = sum2 / wSum;
      row[3*svTableStdevLen] = sum3 / wSum;
    }
  }
""", 1))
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
(cache / 'eigenkernels.h').write_text(kernels)
# Preparing a network's 3x3 and 5x5 convolutions wrote every weight to 36
# places a large power of two apart, which evict each other from the cache, and
# then copied them all into the order the kernel reads. Transform a kernel
# panel's eight channels together, collect a few input channels of them, and
# write those where they belong. The arithmetic is upstream's.
private_copy(
    cpp / 'neuralnet/eigenbackend.cpp',
    ('#include "../neuralnet/eigenkernels.h"', '#include "eigenkernels.h"', 1),
    ("""      vector<float> transWeights(inTileXYSize * inChannels * outChannels);
""", "", 1),
    ("""      for(int oc = 0; oc < outChannels; oc++) {
        for(int ic = 0; ic < inChannels; ic++) {
          float tmp[maxTileYSize][maxTileXSize];
          for(int subY = 0; subY < convYSize; subY++) {
            for(int subX = 0; subX < convXSize; subX++) {
              if(oc < outChannels && ic < inChannels)
                tmp[subY][subX] = desc.weights[((oc * inChannels + ic) * convYSize + subY) * convXSize + subX];
              else
                tmp[subY][subX] = 0.0f;
            }
          }
""", """      static constexpr int NR = EigenKernels::GEMM_NR;
      static constexpr int STAGED = 16;
      const size_t packedSize = EigenKernels::gemmPackedSize(inChannels,outChannels);
      for(int subTileIdx = 0; subTileIdx < inTileXYSize; subTileIdx++)
        winogradKernels.push_back(EigenKernels::AlignedBuffer(packedSize));
      const int blockSize = EigenKernels::gemmBlockSize(inChannels);
      size_t packedPos = 0;
      for(int icBlock = 0; icBlock < inChannels; icBlock += blockSize) {
      const int icBlockEnd = std::min(icBlock + blockSize, inChannels);
      for(int ocStart = 0; ocStart < outChannels; ocStart += NR) {
      for(int icStart = icBlock; icStart < icBlockEnd; icStart += STAGED) {
        const int numStaged = std::min(STAGED, icBlockEnd - icStart);
        float staged[maxTileYSize * maxTileXSize][STAGED * NR];
        for(int s = 0; s < numStaged; s++) {
          const int ic = icStart + s;
          float tmp[maxTileYSize][maxTileXSize][NR];
          for(int r = 0; r < NR; r++) {
            const int oc = ocStart + r;
            for(int subY = 0; subY < convYSize; subY++) {
              for(int subX = 0; subX < convXSize; subX++)
                tmp[subY][subX][r] = oc < outChannels ? desc.weights[((oc * inChannels + ic) * convYSize + subY) * convXSize + subX] : 0.0f;
            }
          }
#define EACH_CHANNEL for(int r = 0; r < NR; r++)
""", 1),
    *[(f"            for(int subY = 0; subY < convYSize; subY++)\n              transform{n}x{n}_6(tmp[subY][0], tmp[subY][1], tmp[subY][2], tmp[subY][3], tmp[subY][4], tmp[subY][5]);\n",
       f"            for(int subY = 0; subY < convYSize; subY++)\n              EACH_CHANNEL transform{n}x{n}_6(tmp[subY][0][r], tmp[subY][1][r], tmp[subY][2][r], tmp[subY][3][r], tmp[subY][4][r], tmp[subY][5][r]);\n", 1) for n in (3, 5)],
    *[(f"              transform{n}x{n}_6(tmp[0][subX], tmp[1][subX], tmp[2][subX], tmp[3][subX], tmp[4][subX], tmp[5][subX]);\n",
       f"              EACH_CHANNEL transform{n}x{n}_6(tmp[0][subX][r], tmp[1][subX][r], tmp[2][subX][r], tmp[3][subX][r], tmp[4][subX][r], tmp[5][subX][r]);\n", 1) for n in (3, 5)],
    ("""          for(int subY = 0; subY < inTileYSize; subY++) {
            for(int subX = 0; subX < inTileXSize; subX++) {
              transWeights[((subY*inTileXSize + subX)*inChannels + ic)*outChannels + oc] = tmp[subY][subX];
            }
          }
        }
      }

      const size_t packedSize = EigenKernels::gemmPackedSize(inChannels,outChannels);
      winogradKernel = EigenKernels::AlignedBuffer(packedSize * inTileXYSize);
      for(int subTileIdx = 0; subTileIdx < inTileXYSize; subTileIdx++) {
        const float* subTileWeights = transWeights.data() + (size_t)subTileIdx * inChannels * outChannels;
        EigenKernels::gemmPack(
          inChannels, outChannels, winogradKernel.data() + subTileIdx * packedSize,
          [&](int ic, int oc) { return subTileWeights[(size_t)ic * outChannels + oc]; }
        );
      }
""", """#undef EACH_CHANNEL
          for(int subY = 0; subY < inTileYSize; subY++) {
            for(int subX = 0; subX < inTileXSize; subX++)
              std::memcpy(staged[subY*inTileXSize + subX] + s*NR, tmp[subY][subX], NR * sizeof(float));
          }
        }
        for(int subTileIdx = 0; subTileIdx < inTileXYSize; subTileIdx++)
          std::memcpy(winogradKernels[subTileIdx].data() + packedPos, staged[subTileIdx], numStaged * NR * sizeof(float));
        packedPos += (size_t)numStaged * NR;
      }
      }
      }
""", 1),
    # Offer each batch to the page's GPU first (gpu.cpp). The network above stays
    # loaded: it answers when the GPU cannot, and checks the GPU's answers.
    ('#include "../neuralnet/nninterface.h"', '#include "../neuralnet/nninterface.h"\n#include "gpu.h"', 1),
    ("""  (void)cfg;
  return NeuralNet::BatchPolicy::CpuLocal;""", """  (void)cfg;
  // Large batches are what a GPU is for, so then take the size from the config.
  return BrowserGpu::enabled() ? NeuralNet::BatchPolicy::Dynamic : NeuralNet::BatchPolicy::CpuLocal;""", 1),
    ("""  CONSTTENSORMAP4 input(inputBuffers->spatialInput.data(), numSpatialFeatures, nnXLen, nnYLen, batchSize);
  CONSTTENSORMAP2 inputGlobal(inputBuffers->globalInput.data(), numGlobalFeatures, batchSize);
  CONSTTENSORMAP2 inputMeta(inputBuffers->metaInput.data(), numMetaFeatures, batchSize);
""", """  const auto evaluateHere = [&](int firstRow, int rows) {
  CONSTTENSORMAP4 input(inputBuffers->spatialInput.data() + firstRow * inputBuffers->singleInputElts, numSpatialFeatures, nnXLen, nnYLen, rows);
  CONSTTENSORMAP2 inputGlobal(inputBuffers->globalInput.data() + firstRow * inputBuffers->singleInputGlobalElts, numGlobalFeatures, rows);
  CONSTTENSORMAP2 inputMeta(inputBuffers->metaInput.data() + firstRow * inputBuffers->singleInputMetaElts, numMetaFeatures, rows);
""", 1),
    *[(f"buffers.NAME.dimension({last}), batchSize)", f"buffers.NAME.dimension({last}), rows)", 1) for last in (2, 1, 0)],
    ("""    maskSum.data(),
    convWorkspace.data()
  );

  assert(inputBuffers->singlePolicyPassResultElts""", """    maskSum.data(),
    convWorkspace.data()
  );
  };

  const BrowserGpu::Batch gpuBatch{
    batchSize, nnXLen, nnYLen, numSpatialFeatures, numPolicyChannels, computeHandle->model->numScoreValueChannels,
    inputBuffers->spatialInput.data(), inputBuffers->globalInput.data(),
    numMetaFeatures > 0 ? inputBuffers->metaInput.data() : NULL
  };
  BrowserGpu::Outputs onGpu;
  bool useGpu = BrowserGpu::evaluate(gpuBatch, onGpu);
  if(useGpu) {
    const int rows = BrowserGpu::rowsToCheck(gpuBatch);
    if(rows > 0) {
      evaluateHere(batchSize - rows, rows);
      useGpu = BrowserGpu::agrees(gpuBatch, onGpu, rows, buffers.policy.data(), buffers.policyPass.data(),
                                  buffers.value.data(), buffers.scoreValue.data(), buffers.ownership.data());
    }
  }
  if(!useGpu) evaluateHere(0, batchSize);

  assert(inputBuffers->singlePolicyPassResultElts""", 1),
    *[(f"  float* {name}Data = {name}.data();", f"  float* {name}Data = useGpu ? onGpu.{field}.data() : buffers.{name}.data();", 1)
      for name, field in (('policyPass', 'pass'), ('policy', 'policy'), ('value', 'value'), ('scoreValue', 'score'), ('ownership', 'ownership'))],
    # Memory is what a phone runs out of, and the weights were held twice: these,
    # and the file's, kept in case another thread had to prepare them. Threads
    # share one prepared network, so let each layer's go once it is packed. They
    # leave gaps smaller than a packed layer, so give each of its 36 parts a
    # buffer of its own, which fits.
    ("  EigenKernels::AlignedBuffer winogradKernel;", "  vector<EigenKernels::AlignedBuffer> winogradKernels;", 1),
    ("        winogradKernel.data() + subTileIdx * packedSize,\n        transformedOutput",
     "        winogradKernels[subTileIdx].data(),\n        transformedOutput", 1),
    ("""    const size_t packedSize = EigenKernels::gemmPackedSize(inChannels,outChannels);
    for(int subTileIdx = 0""", """    for(int subTileIdx = 0""", 1),
    ("""    //Currently eigen impl doesn't support dilated convs
""", """    testAssert(desc.weights.size() == (size_t)convYSize * convXSize * inChannels * outChannels);
    //Currently eigen impl doesn't support dilated convs
""", 1),
    ("""      imagePatchKernel = kernel.shuffle(dimensionPermutatation).reshape(newShape);
    }
""", """      imagePatchKernel = kernel.shuffle(dimensionPermutatation).reshape(newShape);
    }
    const_cast<ConvLayerDesc&>(desc).releaseWeights();
""", 1))
version = (cpp / 'main.cpp').read_text()
version = version[version.index('string Version::getKataGoVersion()'):]
(cache / 'version.inc').write_text('#define GIT_REVISION "' + REVISION + '"\n' + version)
sources += [root / 'native/entry.cpp', root / 'native/gpu.cpp']

relaxed = ['-mrelaxed-simd']

def compile_one(src, extra=(), suffix=''):
    obj = cache / (src.stem+suffix+'.o')
    print(obj.name, flush=True)
    # The private copies include their neighbors in the upstream tree.
    includes = ['-I'+str(cpp / 'command')] if src.parent == cache else []
    subprocess.run(['em++', *flags, *extra, '-I'+str(cache), '-I'+str(root / 'native'), *includes, '-c', str(src), '-o', str(obj)], check=True)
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
                    '-sEXPORTED_RUNTIME_METHODS=FS,ccall,wasmMemory', '-sEXIT_RUNTIME', '-sFORCE_FILESYSTEM'], check=True)

link(objects, out / 'katago.mjs')
# The app picks a module by overriding locateFile, so one loader must fit both.
variant = cache / 'relaxed' / 'katago.mjs'
variant.parent.mkdir(exist_ok=True)
plain = str(cache / 'eigenbackend.o')
link([fused if o == plain else o for o in objects], variant, relaxed)
if variant.read_bytes() != (out / 'katago.mjs').read_bytes():
    raise SystemExit('The two modules need different loaders')
shutil.copyfile(variant.with_suffix('.wasm'), out / 'katago-relaxed.wasm')
# Threads wake each other with Atomics.waitAsync where a browser has it. In
# WebKit a wake-up can go missing, and one start in three hung for good. Use the
# loader's other way, which is to post a message.
loader = (out / 'katago.mjs').read_text()
if loader.count('waitAsyncPolyfilled=!Atomics.waitAsync||') != 1:
    raise SystemExit('Unexpected contents of katago.mjs')
(out / 'katago.mjs').write_text(loader.replace('waitAsyncPolyfilled=!Atomics.waitAsync||', 'waitAsyncPolyfilled=true||'))
for asset in ['katago.mjs', 'katago.wasm', 'katago-relaxed.wasm']:
    (out / asset).chmod(0o644)
