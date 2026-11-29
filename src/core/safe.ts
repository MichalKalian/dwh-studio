/**
 * Guards for texts of the model on their way into generated code and documents. A model is data
 * that may come from someone else (a repository, a pull request, an Excel workbook), so nothing
 * of it is trusted to stay inside the SQL comment, attribute or cell the application puts it in.
 */

/** A code that can stand in SQL as an identifier without quoting, in every supported database. */
export function isIdentifier(code: string | undefined): boolean {
  return !!code && code.length <= 128 && /^[A-Za-z_][A-Za-z0-9_$#]*$/.test(code);
}

/** A data type as written in DDL: a name of words with an optional length or precision, nothing else. */
export function isSafeType(type: string | undefined): boolean {
  return !!type && type.length <= 80 && /^[A-Za-z][A-Za-z0-9_ ]*(\(\s*(\d+|max)\s*(,\s*-?\d+\s*)?\))?$/i.test(type.trim());
}

/** An id that names a file of the model (a mapping, an area): letters, digits, dot, dash, underscore. */
export function isFileId(id: string | undefined): boolean {
  return !!id && id.length <= 128 && /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(id) && !id.includes('..');
}

/** Every character a database or an interpreter may take for the end of a line. */
const LINE_BREAKS = new RegExp(`[${[0x0d, 0x0a, 0x0b, 0x0c, 0x85, 0x2028, 0x2029].map((c) => String.fromCharCode(c)).join('')}]+`, 'g');

/** The text on one line: what follows `--` or `#` must not be able to start a new line of code. */
export function oneLine(text: string | undefined): string {
  return (text ?? '').replace(LINE_BREAKS, ' ');
}

/** The lines of a text, split at every kind of line break. */
export function lines(text: string | undefined): string[] {
  return (text ?? '').split(LINE_BREAKS).filter((l) => l.trim());
}

/** A colour that is safe in a style or an SVG attribute: a hex value, rgb()/hsl() of numbers, or a plain name. */
export function safeColor(color: string | undefined, fallback: string): string {
  const value = (color ?? '').trim();
  return /^#[0-9a-f]{3,8}$/i.test(value) || /^(rgb|hsl)a?\([\d\s.,%/]+\)$/i.test(value) || /^[a-z]{3,30}$/i.test(value) ? value : fallback;
}

/**
 * A cell of a CSV file opened in a spreadsheet: a text that starts like a formula is given a
 * leading apostrophe, so that the spreadsheet shows it instead of running it.
 */
export function csvText(value: string): string {
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}
