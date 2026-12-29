/** Text starting with = + - @ would run as a formula in Excel, so it gets a leading apostrophe. */
function cell(value: unknown): string {
  let text = value == null ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = "'" + text;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** The byte order mark makes Excel read names like Peña correctly. */
export const toCsv = (rows: unknown[][]) =>
  '\uFEFF' + rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
