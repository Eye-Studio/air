// Shared strict CSV framing; limits count UTF-8 bytes and logical CSV records.
export function parseBoundedCSV(text, { maxBytes, maxRows }) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || !Number.isSafeInteger(maxRows) || maxRows < 1) {
    throw new Error('Positive safe CSV limits required');
  }
  if (typeof text !== 'string' || Buffer.byteLength(text, 'utf8') > maxBytes) {
    throw new Error(`CSV must be UTF-8 text of at most ${maxBytes} bytes`);
  }
  text = text.replace(/^\uFEFF/, '');
  const rows = [];
  let row = [], field = '', state = 'start', pending = false;
  const finishField = () => { row.push(field); field = ''; state = 'start'; };
  const finishRow = () => {
    finishField();
    if (rows.length >= maxRows) throw new Error(`CSV exceeds ${maxRows} rows (including header)`);
    rows.push(row); row = []; pending = false;
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (state === 'quoted') {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else state = 'closed';
      } else field += c;
      continue;
    }
    if (c === ',') { finishField(); pending = true; }
    else if (c === '\r' || c === '\n') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      finishRow();
    } else if (state === 'closed') throw new Error('Unexpected character after closing CSV quote');
    else if (c === '"') {
      if (state !== 'start') throw new Error('Quote inside unquoted CSV field');
      state = 'quoted'; pending = true;
    } else { field += c; state = 'plain'; pending = true; }
  }
  if (state === 'quoted') throw new Error('Unclosed CSV quote');
  if (pending || row.length) finishRow();
  return rows;
}
