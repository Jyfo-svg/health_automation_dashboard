// Parse CSV quoting before interpreting empty cells or converting numbers.
export function parseCsv(input: string) {
  const rows: string[][] = [];
  let row: string[] = [], field = "", quoted = false, closed = false;
  const text = input.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') { field += c; i++; }
      else { quoted = false; closed = true; }
    } else if (c === "," || c === "\n") {
      row.push(field.trim());
      field = ""; closed = false;
      if (c === "\n") { if (row.length > 1 || row[0]) rows.push(row); row = []; }
    } else if (c === '"' && !field && !closed) quoted = true;
    else if (closed || c === '"') throw Error("CSV 引号格式错误");
    else field += c;
  }
  if (quoted) throw Error("CSV 引号未闭合");
  if (row.length || field || closed) rows.push([...row, field.trim()]);
  return rows;
}
