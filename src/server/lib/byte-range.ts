export interface ByteRange {
  start: number;
  end: number;
}

export type ByteRangeRequest = ByteRange | 'unsatisfiable' | 'whole';

const singleRange = /^bytes=(\d*)-(\d*)$/;

export const parseByteRange = (header: string | null, size: number): ByteRangeRequest => {
  const match = header ? singleRange.exec(header.trim()) : null;
  if (!match) return 'whole';
  const [, first = '', last = ''] = match;
  if (first === '' && last === '') return 'whole';

  if (first === '') {
    const suffix = Number(last);
    if (suffix === 0) return 'unsatisfiable';
    return { start: Math.max(0, size - suffix), end: size - 1 };
  }

  const start = Number(first);
  const end = last === '' ? size - 1 : Math.min(Number(last), size - 1);
  if (last !== '' && Number(last) < start) return 'whole';
  if (start >= size) return 'unsatisfiable';
  return { start, end };
};

export const sliceBytes = ({ start, end }: ByteRange): TransformStream<Uint8Array, Uint8Array> => {
  let offset = 0;
  return new TransformStream({
    transform(chunk, controller) {
      const chunkStart = offset;
      offset += chunk.byteLength;
      if (offset <= start) return;
      controller.enqueue(chunk.subarray(Math.max(0, start - chunkStart), Math.min(chunk.byteLength, end + 1 - chunkStart)));
      if (offset > end) controller.terminate();
    },
  });
};
