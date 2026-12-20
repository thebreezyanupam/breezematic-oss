/**
 * A model file an older ONNX Runtime will open.
 *
 * Newer exports write a four-bit table for GatherBlockQuantized as bytes, two
 * numbers to each, with `bits: 4` beside it. The runtime this app is pinned to
 * wants the same table called what it is: a four-bit tensor, twice as wide,
 * with no setting. The numbers are laid out identically, so only the labels
 * change. Anything but four bits is left alone, and the runtime's own refusal
 * stands.
 *
 * An ONNX file is a protobuf: numbered fields, each with its length in front,
 * so taking one out means writing the lengths round it again.
 */

type Field = { number: number; wire: number; start: number; from: number; to: number };

function varint(bytes: Buffer, at: number): [number, number] {
  let value = 0;
  let scale = 1;
  for (;;) {
    const byte = bytes[at++]!;
    value += (byte & 0x7f) * scale;
    if (byte < 0x80) return [value, at];
    scale *= 128;
  }
}

function writeVarint(value: number): Buffer {
  const out: number[] = [];
  while (value > 127) {
    out.push((value % 128) | 0x80);
    value = Math.floor(value / 128);
  }
  return Buffer.from([...out, value]);
}

function* fields(bytes: Buffer): Generator<Field> {
  let at = 0;
  while (at < bytes.length) {
    const start = at;
    let key: number;
    [key, at] = varint(bytes, at);
    const wire = key & 7;
    let from = at;
    if (wire === 0) [, at] = varint(bytes, at);
    else if (wire === 1) at += 8;
    else if (wire === 5) at += 4;
    else if (wire === 2) {
      let length: number;
      [length, from] = varint(bytes, at);
      at = from + length;
    } else throw new Error('that is not a model file');
    yield { number: key >>> 3, wire, start, from, to: at };
  }
}

/** Rebuilds a message, with `change` giving the new body of a field, null to drop it, or undefined to keep it. */
function rebuild(bytes: Buffer, change: (field: Field, body: Buffer) => Buffer | null | undefined): Buffer {
  const out: Buffer[] = [];
  for (const field of fields(bytes)) {
    const body = field.wire === 2 ? change(field, bytes.subarray(field.from, field.to)) : undefined;
    if (body === undefined) out.push(bytes.subarray(field.start, field.to));
    else if (body !== null) out.push(writeVarint((field.number << 3) | 2), writeVarint(body.length), body);
  }
  return Buffer.concat(out);
}

const GRAPH = 7;
const NODE = 1;
const INPUT = 1;
const OP_TYPE = 4;
const ATTRIBUTE = 5;

function isFourBits(attribute: Buffer): boolean {
  let name = '';
  let value = -1;
  for (const field of fields(attribute)) {
    if (field.number === 1) name = attribute.toString('utf8', field.from, field.to);
    if (field.number === 3) [value] = varint(attribute, field.from);
  }
  return name === 'bits' && value === 4;
}

/** Every number in a repeated integer field, however it was written. */
function numbers(bytes: Buffer, wanted: number): number[] {
  const out: number[] = [];
  for (const field of fields(bytes)) {
    if (field.number !== wanted) continue;
    let at = field.from;
    while (at < field.to) {
      let value: number;
      [value, at] = varint(bytes, at);
      out.push(value);
    }
  }
  return out;
}

const INITIALIZER = 5;
const TENSOR = { dims: 1, type: 2, name: 8, uint8: 2, uint4: 21 } as const;

function asFourBit(tensor: Buffer): Buffer {
  const dims = numbers(tensor, TENSOR.dims);
  if (numbers(tensor, TENSOR.type)[0] !== TENSOR.uint8 || dims.length === 0) return tensor;
  dims[dims.length - 1]! *= 2;
  const rest = [...fields(tensor)].filter((field) => field.number !== TENSOR.dims && field.number !== TENSOR.type);
  return Buffer.concat([
    ...dims.flatMap((size) => [writeVarint(TENSOR.dims << 3), writeVarint(size)]),
    writeVarint(TENSOR.type << 3), writeVarint(TENSOR.uint4),
    ...rest.map((field) => tensor.subarray(field.start, field.to)),
  ]);
}

const textOf = (bytes: Buffer, wanted: number): string[] =>
  [...fields(bytes)].filter((field) => field.number === wanted).map((field) => bytes.toString('utf8', field.from, field.to));

export function fitForRuntime(model: Buffer): Buffer {
  return rebuild(model, (part, graph) => {
    if (part.number !== GRAPH) return undefined;
    // The table and its zero points: inputs 0 and 3 of each lookup.
    const tables = new Set<string>();
    const nodes = rebuild(graph, (inner, node) => {
      if (inner.number !== NODE || textOf(node, OP_TYPE)[0] !== 'GatherBlockQuantized') return undefined;
      const fourBit = [...fields(node)].some((field) => field.number === ATTRIBUTE && isFourBits(node.subarray(field.from, field.to)));
      if (!fourBit) return undefined;
      const inputs = textOf(node, INPUT);
      for (const name of [inputs[0], inputs[3]]) if (name) tables.add(name);
      return rebuild(node, (field, body) => (field.number === ATTRIBUTE && isFourBits(body) ? null : undefined));
    });
    return rebuild(nodes, (inner, tensor) =>
      inner.number === INITIALIZER && tables.has(textOf(tensor, TENSOR.name)[0] ?? '') ? asFourBit(tensor) : undefined);
  });
}
