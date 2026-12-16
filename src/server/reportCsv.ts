// CSV escaping and spreadsheet text protection are distinct. Apply the
// text protection before quoting so a field stays a single literal cell.
export function csvTextCell(input: string): string {
  const first = input.replace(/^[\s\p{Cf}]*/u, "")[0] ?? "";
  const formulaLike = first !== "" && "=+-@＝＋－＠".includes(first);
  const text = /^[\t\r\n]/.test(input) || formulaLike
    ? "'" + input
    : input;
  return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
}
