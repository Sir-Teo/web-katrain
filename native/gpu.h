// Lets the page's GPU evaluate KataGo's network batches (gpu.cpp).
#pragma once
#include <vector>

namespace BrowserGpu {

// One batch, laid out as the Eigen backend lays it out: channels vary fastest,
// then x, then y, then the position. Symmetries are already applied to the
// inputs and are undone on the outputs by the caller.
struct Batch {
  int rows;
  int xLen;
  int yLen;
  int spatialChannels;
  int policyChannels;
  int scoreChannels;
  const float* spatial;
  const float* global;
  const float* meta; // NULL unless the network takes SGF metadata
};

struct Outputs {
  std::vector<float> policy;
  std::vector<float> pass;
  std::vector<float> value;
  std::vector<float> score;
  std::vector<float> ownership;
};

void enable();
bool enabled();

// Whether the GPU evaluated the batch. When false, evaluate it here.
bool evaluate(const Batch& batch, Outputs& out);

// The first batches of each size are compared with this program's own
// evaluation of their last rows. A GPU driver can compile a shader wrong
// without an error, and which shaders run depends on the batch size.
int rowsToCheck(const Batch& batch);

// Compares the last `rows` rows. False turns the GPU off for good.
bool agrees(const Batch& batch, const Outputs& gpu, int rows, const float* policy, const float* pass,
            const float* value, const float* score, const float* ownership);

}
