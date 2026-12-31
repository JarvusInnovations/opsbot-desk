// The little of TOON (toonformat.dev) these scripts print: scalars, nested objects, lists of
// scalars, and tables of flat rows.

const PLAIN = /^[^\s"\\:,[\]{}#-](?:[^"\\:,[\]{}\n\r\t]*[^\s"\\:,[\]{}])?$/;
const LOOKS_TYPED = /^(?:true|false|null|-?\d+(?:\.\d+)?(?:e[+-]?\d+)?|0\d+)$/i;

export function scalar(value) {
  if (value === null || value === undefined) return "null";
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  const text = String(value);
  if (PLAIN.test(text) && !LOOKS_TYPED.test(text)) return text;
  const escaped = text
    .replaceAll("\\", "\\\\")
    .replaceAll('"', '\\"')
    .replaceAll("\n", "\\n")
    .replaceAll("\r", "\\r")
    .replaceAll("\t", "\\t");
  return `"${escaped}"`;
}

function list(key, items, pad) {
  if (items.length === 0) return [`${pad}${key}[0]:`];
  if (typeof items[0] !== "object") {
    return [`${pad}${key}[${items.length}]: ${items.map(scalar).join(",")}`];
  }
  const fields = Object.keys(items[0]);
  return [
    `${pad}${key}[${items.length}]{${fields.join(",")}}:`,
    ...items.map((row) => `${pad}  ${fields.map((field) => scalar(row[field])).join(",")}`),
  ];
}

/** An object as TOON. Fields that are undefined are left out. */
export function toon(object, pad = "") {
  return Object.entries(object)
    .filter(([, value]) => value !== undefined)
    .flatMap(([key, value]) => {
      if (Array.isArray(value)) return list(key, value, pad);
      if (value && typeof value === "object") return [`${pad}${key}:`, toon(value, `${pad}  `)];
      return [`${pad}${key}: ${scalar(value)}`];
    })
    .join("\n");
}
