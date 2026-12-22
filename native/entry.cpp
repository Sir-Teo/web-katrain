// The browser owns stdin. Run KataGo's normal CLI on a pthread, leaving the
// module's worker event loop free to deliver new queries during a search.
#include <atomic>
#include <condition_variable>
#include <deque>
#include <iostream>
#include <mutex>
#include <sstream>
#include <streambuf>
#include <string>
#include <vector>
#include <emscripten/emscripten.h>
#include "main.h"
#include "gpu.h"
using namespace std;
#include "version.inc"

// Every search checks this beside its own stop flag (see build.py).
std::atomic<bool> browserStopped(false);

namespace {
class BrowserInput final : public streambuf {
  mutex lock;
  condition_variable ready;
  deque<string> pending;
  string active;
  bool finished = false;
 public:
  void push(const char* line) {
    {
      lock_guard<mutex> guard(lock);
      if (line == nullptr) finished = true;
      else pending.emplace_back(string(line) + "\n");
    }
    ready.notify_one();
  }
  void stop() {
    {
      lock_guard<mutex> guard(lock);
      finished = true;
      pending.clear();
    }
    ready.notify_one();
  }
 protected:
  int_type underflow() override {
    unique_lock<mutex> guard(lock);
    ready.wait(guard, [this] { return finished || !pending.empty(); });
    if (pending.empty()) return traits_type::eof();
    active = std::move(pending.front());
    pending.pop_front();
    setg(active.data(),active.data(),active.data()+active.size());
    return traits_type::to_int_type(*gptr());
  }
};
BrowserInput input;
}

extern "C" EMSCRIPTEN_KEEPALIVE void katago_input(const char* line) {
  input.push(line);
}

// The end of input lets KataGo finish what it was asked. This does not: GTP
// chooses a move on the thread that reads its input, and would not hear.
extern "C" EMSCRIPTEN_KEEPALIVE void katago_stop() {
  browserStopped.store(true);
  input.stop();
}

int main(int argc, char** argv) {
  if (argc < 2) return 1;
  vector<string> args(argv+1,argv+argc);
  // Not one of KataGo's options: the page has a GPU worker ready (gpu.cpp).
  if(args.back() == "-browser-gpu") {
    args.pop_back();
    BrowserGpu::enable();
  }
  auto* original = cin.rdbuf(&input);
  int status = 1;
  try {
    if(args.front() == "analysis") status = MainCmds::analysis(args);
    else if(args.front() == "gtp") status = MainCmds::gtp(args);
  }
  catch(const exception& e) { cerr << "KataGo: " << e.what() << endl; }
  catch(...) { cerr << "KataGo failed to start" << endl; }
  cin.rdbuf(original);
  return status;
}
