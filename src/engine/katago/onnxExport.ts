import type { ActivationKind, ParsedBatchNorm, ParsedConv2d, ParsedMatBias, ParsedMatMul } from './binModelParser';
import type { ParsedKataGoModelV8 } from './modelV8';

/**
 * Writes a parsed KataGo network as an ONNX model, so ONNX Runtime can run the
 * network the app already parses, with no converter and no second download.
 *
 * The graph computes what KataGoModelV8Tf.forward computes, with the same
 * inputs and outputs in the same layouts: `spatial` [N, H, W, 22] and `global`
 * [N, 19] (plus `meta` [N, 192] for human SL nets) in; `policy` [N, H, W, P],
 * `policyPass` [N, P], `value` [N, 3], `scoreValue` [N, S] and `ownership`
 * [N, H, W, 1] out. Inside it is NCHW, the layout ONNX's Conv takes; the two
 * transposes at the ends are cheap next to the trunk.
 *
 * A batch norm that directly follows a convolution is folded into it (and
 * into the global-pooling bias that joins it, where there is one), as
 * KataGo's own backends do. Other batch norms become BatchNormalization with
 * zero mean and unit variance, one pass over the tensor instead of a Mul and
 * an Add.
 *
 * The protobuf is written by hand: ModelProto needs a dozen fields, and a
 * protobuf library would be the larger part of this file's weight.
 *
 * Only the residual trunks are exported (model versions 8 to 16, and 17 nets
 * without transformer blocks); a transformer block throws.
 */

export interface OnnxExportOptions {
  /** A fixed board size; omitted, height and width are symbolic and one model serves every size. */
  readonly boardSize?: number;
  /** A fixed batch size; omitted, the batch is symbolic. */
  readonly batchSize?: number;
  /**
   * How Mish is written. `exp` (the default) is x * n / (n + 2) with
   * n = e^x (e^x + 2): the same function in plain elementwise ops, which every
   * ONNX Runtime execution provider has (Kaya found Softplus falling back to
   * the CPU on WebGPU), and on WASM the b18 runs about 15% faster with it.
   * `softplus` is the textbook x * tanh(softplus(x)).
   */
  readonly mish?: 'softplus' | 'exp';
}

export const ONNX_OPSET = 17;
/** The IR version that goes with opset 17. */
const ONNX_IR_VERSION = 8;

/** Protobuf wire types. */
const WIRE_VARINT = 0;
const WIRE_LENGTH_DELIMITED = 2;
const WIRE_FIXED32 = 5;

/** TensorProto.DataType. */
const DATA_FLOAT = 1;
const DATA_INT64 = 7;

/** AttributeProto.AttributeType. */
const ATTR_FLOAT = 1;
const ATTR_INT = 2;
const ATTR_INTS = 7;

const utf8 = new TextEncoder();

/** A protobuf message under construction: a list of byte chunks, so large tensors are never copied until the end. */
class ProtoWriter {
  private readonly chunks: Uint8Array[] = [];
  private size = 0;

  get length(): number {
    return this.size;
  }

  private push(bytes: Uint8Array): void {
    this.chunks.push(bytes);
    this.size += bytes.length;
  }

  /** Integers up to 2^53; a negative one is an int64 in two's complement, ten bytes. */
  private varint(value: number): void {
    const bytes: number[] = [];
    if (value < 0) {
      let v = BigInt.asUintN(64, BigInt(value));
      while (v >= 0x80n) {
        bytes.push(Number(v & 0x7fn) | 0x80);
        v >>= 7n;
      }
      bytes.push(Number(v));
    } else {
      let v = value;
      while (v >= 0x80) {
        bytes.push((v % 0x80) | 0x80);
        v = Math.floor(v / 0x80);
      }
      bytes.push(v);
    }
    this.push(Uint8Array.from(bytes));
  }

  private tag(field: number, wire: number): void {
    this.varint((field << 3) | wire);
  }

  int(field: number, value: number): this {
    this.tag(field, WIRE_VARINT);
    this.varint(value);
    return this;
  }

  float(field: number, value: number): this {
    this.tag(field, WIRE_FIXED32);
    const bytes = new Uint8Array(4);
    new DataView(bytes.buffer).setFloat32(0, value, true);
    this.push(bytes);
    return this;
  }

  bytes(field: number, value: Uint8Array): this {
    this.tag(field, WIRE_LENGTH_DELIMITED);
    this.varint(value.length);
    this.push(value);
    return this;
  }

  string(field: number, value: string): this {
    return this.bytes(field, utf8.encode(value));
  }

  message(field: number, value: ProtoWriter): this {
    this.tag(field, WIRE_LENGTH_DELIMITED);
    this.varint(value.size);
    for (const chunk of value.chunks) this.push(chunk);
    return this;
  }

  finish(): Uint8Array {
    const out = new Uint8Array(this.size);
    let at = 0;
    for (const chunk of this.chunks) {
      out.set(chunk, at);
      at += chunk.length;
    }
    return out;
  }
}

type Attribute =
  | { readonly name: string; readonly int: number }
  | { readonly name: string; readonly ints: readonly number[] }
  | { readonly name: string; readonly float: number };

function attributeProto(attr: Attribute): ProtoWriter {
  const w = new ProtoWriter().string(1, attr.name);
  if ('int' in attr) return w.int(20, ATTR_INT).int(3, attr.int);
  if ('float' in attr) return w.int(20, ATTR_FLOAT).float(2, attr.float);
  w.int(20, ATTR_INTS);
  for (const v of attr.ints) w.int(8, v);
  return w;
}

type Dim = number | string;

function valueInfo(name: string, dims: readonly Dim[]): ProtoWriter {
  const shape = new ProtoWriter();
  for (const d of dims) shape.message(1, typeof d === 'number' ? new ProtoWriter().int(1, d) : new ProtoWriter().string(2, d));
  const tensorType = new ProtoWriter().int(1, DATA_FLOAT).message(2, shape);
  return new ProtoWriter().string(1, name).message(2, new ProtoWriter().message(1, tensorType));
}

const floatBytes = (a: Float32Array) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);

class GraphBuilder {
  readonly nodes: ProtoWriter[] = [];
  readonly initializers: ProtoWriter[] = [];
  private counter = 0;
  private readonly scalars = new Map<number, string>();

  fresh(prefix: string): string {
    return `${prefix}_${this.counter++}`;
  }

  private tensor(name: string, dims: readonly number[], type: number, raw: Uint8Array): string {
    const t = new ProtoWriter();
    for (const d of dims) t.int(1, d);
    t.int(2, type).string(8, name).bytes(9, raw);
    this.initializers.push(t);
    return name;
  }

  floats(prefix: string, data: Float32Array, dims: readonly number[]): string {
    return this.tensor(this.fresh(prefix), dims, DATA_FLOAT, floatBytes(data));
  }

  int64s(prefix: string, data: readonly number[], dims: readonly number[] = [data.length]): string {
    const values = BigInt64Array.from(data, (v) => BigInt(v));
    return this.tensor(this.fresh(prefix), dims, DATA_INT64, new Uint8Array(values.buffer));
  }

  /** A float scalar constant, shared by every use of the same value. */
  scalar(value: number): string {
    let name = this.scalars.get(value);
    if (!name) {
      name = this.floats('scalar', Float32Array.of(value), []);
      this.scalars.set(value, name);
    }
    return name;
  }

  node(op: string, inputs: readonly string[], attrs: readonly Attribute[] = [], output = this.fresh(op.toLowerCase())): string {
    const n = new ProtoWriter();
    for (const input of inputs) n.string(1, input);
    n.string(2, output).string(3, `${output}_node`).string(4, op);
    for (const attr of attrs) n.message(5, attributeProto(attr));
    this.nodes.push(n);
    return output;
  }
}

/** Per-output-channel scale and shift to fold into a convolution or matrix. */
type Fold = { readonly scale: Float32Array; readonly bias: Float32Array };

const foldOf = (bn: ParsedBatchNorm): Fold => ({ scale: bn.mergedScale, bias: bn.mergedBias });

/** [kY, kX, in, out] (the file's order) to ONNX's [out, in, kY, kX], scaling each output channel. */
function convWeightsOIHW(conv: ParsedConv2d, scale?: Float32Array): Float32Array {
  const { kernelY: kh, kernelX: kw, inChannels: ci, outChannels: co, weights } = conv;
  const out = new Float32Array(weights.length);
  for (let y = 0; y < kh; y++) {
    for (let x = 0; x < kw; x++) {
      for (let i = 0; i < ci; i++) {
        const src = ((y * kw + x) * ci + i) * co;
        for (let o = 0; o < co; o++) {
          out[((o * ci + i) * kh + y) * kw + x] = weights[src + o]! * (scale ? scale[o]! : 1);
        }
      }
    }
  }
  return out;
}

function matrixScaled(mm: ParsedMatMul, scale?: Float32Array): Float32Array {
  if (!scale) return mm.weights;
  const out = new Float32Array(mm.weights.length);
  for (let i = 0; i < mm.inChannels; i++) {
    for (let o = 0; o < mm.outChannels; o++) out[i * mm.outChannels + o] = mm.weights[i * mm.outChannels + o]! * scale[o]!;
  }
  return out;
}

class KataGoOnnxGraph {
  private readonly g = new GraphBuilder();
  /** Board-size factors of KataGo's pooling: (size - 14) * 0.1 and (size - 14)^2 * 0.01 - 0.1. */
  private factor1 = '';
  private factor2 = '';
  private flatShape = '';

  private readonly model: ParsedKataGoModelV8;
  private readonly options: OnnxExportOptions;

  constructor(model: ParsedKataGoModelV8, options: OnnxExportOptions) {
    this.model = model;
    this.options = options;
  }

  private conv(x: string, conv: ParsedConv2d, fold?: Fold): string {
    if (conv.kernelY % 2 === 0 || conv.kernelX % 2 === 0) throw new Error(`Even convolution kernels are not exported (${conv.name})`);
    const w = this.g.floats('w', convWeightsOIHW(conv, fold?.scale), [conv.outChannels, conv.inChannels, conv.kernelY, conv.kernelX]);
    const inputs = fold ? [x, w, this.g.floats('b', fold.bias, [conv.outChannels])] : [x, w];
    const padY = (conv.dilationY * (conv.kernelY - 1)) / 2;
    const padX = (conv.dilationX * (conv.kernelX - 1)) / 2;
    return this.g.node('Conv', inputs, [
      { name: 'kernel_shape', ints: [conv.kernelY, conv.kernelX] },
      { name: 'pads', ints: [padY, padX, padY, padX] },
      { name: 'dilations', ints: [conv.dilationY, conv.dilationX] },
      { name: 'strides', ints: [1, 1] },
    ]);
  }

  private act(x: string, kind: ActivationKind): string {
    const g = this.g;
    if (kind === 'identity') return x;
    if (kind === 'relu') return g.node('Relu', [x]);
    if (kind === 'silu') return g.node('Mul', [x, g.node('Sigmoid', [x])]);
    if (this.options.mish !== 'softplus') {
      // tanh(softplus(x)) = n / (n + 2) with n = e^x (e^x + 2). Past x = 20 the
      // ratio is 1 in float32; clamping there keeps e^x finite.
      const e = g.node('Exp', [g.node('Min', [x, g.scalar(20)])]);
      const n = g.node('Mul', [e, g.node('Add', [e, g.scalar(2)])]);
      return g.node('Mul', [x, g.node('Div', [n, g.node('Add', [n, g.scalar(2)])])]);
    }
    return g.node('Mul', [x, g.node('Tanh', [g.node('Softplus', [x])])]);
  }

  /** A batch norm that cannot be folded: x * scale + bias per channel, then the activation. */
  private bnAct(x: string, bn: ParsedBatchNorm, kind: ActivationKind): string {
    const g = this.g;
    const c = [bn.channels];
    const y = g.node(
      'BatchNormalization',
      [
        x,
        g.floats('bn_scale', bn.mergedScale, c),
        g.floats('bn_bias', bn.mergedBias, c),
        g.floats('bn_mean', new Float32Array(bn.channels), c),
        g.floats('bn_var', new Float32Array(bn.channels).fill(1), c),
      ],
      [{ name: 'epsilon', float: 0 }],
    );
    return this.act(y, kind);
  }

  private matmul(x: string, mm: ParsedMatMul, scale?: Float32Array): string {
    return this.g.node('MatMul', [x, this.g.floats('m', matrixScaled(mm, scale), [mm.inChannels, mm.outChannels])]);
  }

  private addBias(x: string, bias: ParsedMatBias): string {
    return this.g.node('Add', [x, this.g.floats('bias', bias.weights, [1, bias.channels])]);
  }

  /** Adds an [N, C] vector to every point of an [N, C, H, W] tensor. */
  private addChannelBias(x: string, v: string): string {
    return this.g.node('Add', [x, this.g.node('Reshape', [v, this.flatShape])]);
  }

  /** KataGo's global pooling: concat(mean, mean * factor1, max) -> [N, 3C]. */
  private gpool(x: string): string {
    const g = this.g;
    const mean = g.node('GlobalAveragePool', [x]);
    const max = g.node('GlobalMaxPool', [x]);
    const pooled = g.node('Concat', [mean, g.node('Mul', [mean, this.factor1]), max], [{ name: 'axis', int: 1 }]);
    return g.node('Flatten', [pooled], [{ name: 'axis', int: 1 }]);
  }

  /** The value head's pooling: concat(mean, mean * factor1, mean * factor2) -> [N, 3C]. */
  private valuePool(x: string): string {
    const g = this.g;
    const mean = g.node('GlobalAveragePool', [x]);
    const pooled = g.node(
      'Concat',
      [mean, g.node('Mul', [mean, this.factor1]), g.node('Mul', [mean, this.factor2])],
      [{ name: 'axis', int: 1 }],
    );
    return g.node('Flatten', [pooled], [{ name: 'axis', int: 1 }]);
  }

  private block(x: string, block: ParsedKataGoModelV8['trunk']['blocks'][number]): string {
    const g = this.g;
    if (block.kind === 'ordinary') {
      const a = this.bnAct(x, block.preBN, block.preActivation);
      const b = this.act(this.conv(a, block.w1, foldOf(block.midBN)), block.midActivation);
      return g.node('Add', [x, this.conv(b, block.w2)]);
    }
    if (block.kind === 'gpool') {
      const a = this.bnAct(x, block.preBN, block.preActivation);
      const mid = foldOf(block.midBN);
      const regular = this.conv(a, block.w1a, mid);
      const pooled = this.gpool(this.act(this.conv(a, block.w1b, foldOf(block.gpoolBN)), block.gpoolActivation));
      const joined = this.addChannelBias(regular, this.matmul(pooled, block.w1r, mid.scale));
      return g.node('Add', [x, this.conv(this.act(joined, block.midActivation), block.w2)]);
    }
    if (block.kind === 'nested_bottleneck') {
      let mid = this.conv(this.bnAct(x, block.preBN, block.preActivation), block.preConv);
      for (const inner of block.blocks) mid = this.block(mid, inner);
      return g.node('Add', [x, this.conv(this.bnAct(mid, block.postBN, block.postActivation), block.postConv)]);
    }
    throw new Error('Transformer blocks are not exported to ONNX');
  }

  build(): Uint8Array {
    const { model, options } = this;
    const g = this.g;
    if (model.trunk.tipRmsNorm || !model.trunk.tipBN) throw new Error('Transformer trunks are not exported to ONNX');

    const batch: Dim = options.batchSize ?? 'batch';
    const height: Dim = options.boardSize ?? 'height';
    const width: Dim = options.boardSize ?? 'width';
    const inputs = [
      valueInfo('spatial', [batch, height, width, model.numInputChannels]),
      valueInfo('global', [batch, model.numInputGlobalChannels]),
    ];
    if (model.metaEncoder) inputs.push(valueInfo('meta', [batch, model.metaEncoder.numInputMetaChannels]));

    this.flatShape = g.int64s('bias_shape', [0, -1, 1, 1]);
    let base: string;
    if (options.boardSize) {
      base = g.scalar(options.boardSize - 14);
    } else {
      const size = g.node('Gather', [g.node('Shape', ['spatial']), g.int64s('h_index', [1], [])], [{ name: 'axis', int: 0 }]);
      base = g.node('Sub', [g.node('Cast', [size], [{ name: 'to', int: DATA_FLOAT }]), g.scalar(14)]);
    }
    this.factor1 = g.node('Mul', [base, g.scalar(0.1)]);
    this.factor2 = g.node('Sub', [g.node('Mul', [g.node('Mul', [base, base]), g.scalar(0.01)]), g.scalar(0.1)]);

    // Trunk.
    const x = g.node('Transpose', ['spatial'], [{ name: 'perm', ints: [0, 3, 1, 2] }]);
    let trunk = this.addChannelBias(this.conv(x, model.trunk.conv1), this.matmul('global', model.trunk.ginput));
    const meta = model.metaEncoder;
    if (meta) {
      let m = this.act(this.addBias(this.matmul('meta', meta.mul1), meta.bias1), meta.act1);
      m = this.act(this.addBias(this.matmul(m, meta.mul2), meta.bias2), meta.act2);
      trunk = this.addChannelBias(trunk, this.matmul(m, meta.mul3));
    }
    for (const block of model.trunk.blocks) trunk = this.block(trunk, block);
    trunk = this.bnAct(trunk, model.trunk.tipBN, model.trunk.tipActivation);

    // Policy head.
    const policy = model.policy;
    const g1 = this.gpool(this.act(this.conv(trunk, policy.g1, foldOf(policy.g1BN)), policy.g1Activation));
    const p1Fold = foldOf(policy.p1BN);
    const p1 = this.addChannelBias(this.conv(trunk, policy.p1, p1Fold), this.matmul(g1, policy.gpoolToBias, p1Fold.scale));
    const p2 = this.conv(this.act(p1, policy.p1Activation), policy.p2);
    g.node('Transpose', [p2], [{ name: 'perm', ints: [0, 2, 3, 1] }], 'policy');
    let pass = this.matmul(g1, policy.passMul);
    if (policy.passBias && policy.passActivation && policy.passMul2) {
      pass = this.matmul(this.act(this.addBias(pass, policy.passBias), policy.passActivation), policy.passMul2);
    }
    g.node('Identity', [pass], [], 'policyPass');

    // Value head.
    const value = model.value;
    const v1 = this.act(this.conv(trunk, value.v1, foldOf(value.v1BN)), value.v1Activation);
    const v2 = this.act(this.addBias(this.matmul(this.valuePool(v1), value.v2), value.v2Bias), value.v2Activation);
    g.node('Add', [this.matmul(v2, value.v3), g.floats('bias', value.v3Bias.weights, [1, value.v3Bias.channels])], [], 'value');
    g.node('Add', [this.matmul(v2, value.sv3), g.floats('bias', value.sv3Bias.weights, [1, value.sv3Bias.channels])], [], 'scoreValue');
    g.node('Transpose', [this.conv(v1, value.ownership)], [{ name: 'perm', ints: [0, 2, 3, 1] }], 'ownership');

    const outputs = [
      valueInfo('policy', [batch, height, width, model.policyOutChannels]),
      valueInfo('policyPass', [batch, model.policyOutChannels]),
      valueInfo('value', [batch, 3]),
      valueInfo('scoreValue', [batch, model.scoreValueChannels]),
      valueInfo('ownership', [batch, height, width, 1]),
    ];

    const graph = new ProtoWriter();
    for (const n of g.nodes) graph.message(1, n);
    graph.string(2, model.modelName || 'katago');
    for (const t of g.initializers) graph.message(5, t);
    for (const i of inputs) graph.message(11, i);
    for (const o of outputs) graph.message(12, o);

    return new ProtoWriter()
      .int(1, ONNX_IR_VERSION)
      .string(2, 'web-katrain')
      .message(7, graph)
      .message(8, new ProtoWriter().string(1, '').int(2, ONNX_OPSET))
      .finish();
  }
}

/** The network as a serialized ONNX ModelProto. */
export function exportKataGoOnnx(model: ParsedKataGoModelV8, options: OnnxExportOptions = {}): Uint8Array {
  return new KataGoOnnxGraph(model, options).build();
}
