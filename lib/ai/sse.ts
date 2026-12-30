/**
 * Reads a streamed answer line by line. One message often arrives in several pieces, and the last one, with the whole
 * app's code, nearly always does: the piece at the end is kept until the rest of it is there.
 */
export function lineReader(): (piece: Uint8Array) => string[] {
  const decoder = new TextDecoder();
  let rest = '';
  return (piece) => {
    const lines = (rest + decoder.decode(piece, { stream: true })).split('\n');
    rest = lines.pop() ?? '';
    return lines;
  };
}
