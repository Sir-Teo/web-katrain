// The search runs here and its network can run on the page's GPU, which only
// JavaScript reaches. A network thread writes a request into this module's
// shared memory, has the module's worker pass its address to the GPU worker
// (src/engine/katago/gpuBridgeWorker.ts), and sleeps until that worker has
// written the answer back and woken it. No call into JavaScript is waited for,
// so this needs neither Asyncify nor JavaScript Promise Integration.
#include "gpu.h"

#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstdint>
#include <iostream>
#include <emscripten/em_js.h>
#include <emscripten/proxying.h>
#include <emscripten/threading.h>

using namespace std;

namespace {
// The GPU worker takes a pending request before it reads anything but the
// state, and then always finishes it, within its own shorter time limit.
enum State : int32_t { PENDING = 0, TAKEN = 1, DONE = 2, FAILED = 3, ABANDONED = 4 };

// Read by gpuBridge.ts as 32-bit words, in this order.
struct Request {
  atomic<int32_t> state;
  int32_t rows, xLen, yLen, spatialChannels, policyChannels, scoreChannels;
  const float *spatial, *global, *meta;
  float *policy, *pass, *value, *score, *ownership;
};
static_assert(sizeof(Request) == 15 * 4, "gpuBridge.ts reads 15 words");

// Longer than any batch takes. A GPU worker that is this late has died.
constexpr double GIVE_UP_MS = 30000;
constexpr int CHECKED_ROWS = 2;

atomic<bool> active(false);
// The batch sizes whose answers have been checked, a bit each, for networks
// without and with SGF metadata.
atomic<uint32_t> checkedSizes[2];

void disable(const string& reason) {
  if(active.exchange(false))
    cerr << "BrowserGpu off: " << reason << endl;
}

int sizeClass(int rows) {
  int bit = 0;
  while((1 << bit) < rows) bit++;
  return bit;
}

double largestSoftmaxDifference(const vector<float>& a, const vector<float>& b) {
  const auto softmax = [](vector<double> x) {
    const double top = *max_element(x.begin(), x.end());
    double sum = 0;
    for(double& v : x) sum += v = exp(v - top);
    for(double& v : x) v /= sum;
    return x;
  };
  const vector<double> p = softmax({a.begin(), a.end()}), q = softmax({b.begin(), b.end()});
  double worst = 0;
  for(size_t i = 0; i < p.size(); i++) {
    const double d = fabs(p[i] - q[i]);
    if(!(d <= worst)) worst = d; // also keeps a NaN
  }
  return worst;
}
}

EM_JS(void, katago_gpu_request, (void* request), { Module["gpuRequest"](request >>> 0); });

void BrowserGpu::enable() { active.store(true); }
bool BrowserGpu::enabled() { return active.load(memory_order_relaxed); }

bool BrowserGpu::evaluate(const Batch& batch, Outputs& out) {
  if(!enabled()) return false;
  const size_t area = (size_t)batch.xLen * batch.yLen;
  // The GPU's network has no notion of points off the board (channel 0), which
  // a board smaller than the engine was started for has.
  for(size_t i = 0; i < batch.rows * area; i++)
    if(batch.spatial[i * batch.spatialChannels] != 1.0f) return false;

  out.policy.resize(batch.rows * area * batch.policyChannels);
  out.pass.resize((size_t)batch.rows * batch.policyChannels);
  out.value.resize((size_t)batch.rows * 3);
  out.score.resize((size_t)batch.rows * batch.scoreChannels);
  out.ownership.resize(batch.rows * area);

  Request* request = new Request{
    {PENDING}, batch.rows, batch.xLen, batch.yLen, batch.spatialChannels, batch.policyChannels, batch.scoreChannels,
    batch.spatial, batch.global, batch.meta,
    out.policy.data(), out.pass.data(), out.value.data(), out.score.data(), out.ownership.data()
  };
  if(!emscripten_proxy_async(emscripten_proxy_get_system_queue(), emscripten_main_runtime_thread_id(),
                             katago_gpu_request, request)) {
    delete request;
    disable("could not reach the module's worker");
    return false;
  }
  const double giveUpAt = emscripten_get_now() + GIVE_UP_MS;
  for(;;) {
    int32_t state = request->state.load();
    if(state == DONE || state == FAILED) {
      delete request;
      if(state == FAILED) disable("the GPU could not evaluate a batch");
      return state == DONE;
    }
    if(emscripten_get_now() > giveUpAt) {
      // The worker may yet read the state, so this one request is never freed.
      if(request->state.compare_exchange_strong(state, ABANDONED)) {
        disable("no answer from the GPU");
        return false;
      }
      continue;
    }
    emscripten_futex_wait(&request->state, state, 1000);
  }
}

int BrowserGpu::rowsToCheck(const Batch& batch) {
  const uint32_t bit = 1u << sizeClass(batch.rows);
  if(checkedSizes[batch.meta != NULL].load(memory_order_relaxed) & bit) return 0;
  return min(batch.rows, CHECKED_ROWS);
}

bool BrowserGpu::agrees(const Batch& batch, const Outputs& gpu, int rows, const float* policy, const float* pass,
                        const float* value, const float* score, const float* ownership) {
  // The bands of backendSelfCheck.ts: right answers differ by about 1e-5 and
  // a wrong shader's by tenths.
  const int area = batch.xLen * batch.yLen, channels = batch.policyChannels;
  double worstPolicy = 0, worstValue = 0, worstScore = 0, worstOwnership = 0;
  const auto keep = [](double& worst, double d) { if(!(d <= worst)) worst = d; };
  for(int row = 0; row < rows; row++) {
    const int on = batch.rows - rows + row;
    vector<float> a(area + 1), b(area + 1);
    for(int c = 0; c < channels; c++) {
      for(int i = 0; i < area; i++) {
        a[i] = gpu.policy[((size_t)on * area + i) * channels + c];
        b[i] = policy[((size_t)row * area + i) * channels + c];
      }
      a[area] = gpu.pass[on * channels + c];
      b[area] = pass[row * channels + c];
      // The later channels are the opponent's reply, which the search ignores.
      if(c < 2) keep(worstPolicy, largestSoftmaxDifference(a, b));
    }
    keep(worstValue, largestSoftmaxDifference({&gpu.value[on * 3], &gpu.value[on * 3] + 3}, {value + row * 3, value + row * 3 + 3}));
    for(int i = 0; i < batch.scoreChannels; i++) {
      const double want = score[row * batch.scoreChannels + i];
      keep(worstScore, fabs(gpu.score[on * batch.scoreChannels + i] - want) / (1 + fabs(want)));
    }
    for(int i = 0; i < area; i++)
      keep(worstOwnership, fabs(tanh(gpu.ownership[(size_t)on * area + i]) - tanh(ownership[(size_t)row * area + i])));
  }
  if(worstPolicy <= 0.01 && worstValue <= 0.01 && worstScore <= 0.02 && worstOwnership <= 0.05) {
    checkedSizes[batch.meta != NULL].fetch_or(1u << sizeClass(batch.rows));
    cerr << "BrowserGpu checked " << batch.rows << ": policy " << worstPolicy << " value " << worstValue
         << " score " << worstScore << " ownership " << worstOwnership << endl;
    return true;
  }
  disable("its answers differ from this program's at batch " + to_string(batch.rows) + ": policy " + to_string(worstPolicy)
          + ", value " + to_string(worstValue) + ", score " + to_string(worstScore) + ", ownership " + to_string(worstOwnership));
  return false;
}
