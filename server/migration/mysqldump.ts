// Minimal reader for MySQL dump files: extracts the rows of every INSERT statement.
// Handles quoted strings with backslash escapes, NULL, numbers and multi-row VALUES lists.

export type DumpRow = Record<string, string | number | null>;

export function parseDump(sql: string): Map<string, DumpRow[]> {
  const out = new Map<string, DumpRow[]>();
  const re = /INSERT INTO `(\w+)`\s*(?:\(([^)]*)\))?\s*VALUES\s*/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(sql))) {
    const table = m[1]!;
    const cols = m[2] ? m[2].split(',').map((c) => c.trim().replace(/`/g, '')) : null;
    let i = re.lastIndex;
    const rows = out.get(table) ?? [];
    // read tuples until ';'
    while (i < sql.length) {
      while (/\s|,/.test(sql[i]!)) i++;
      if (sql[i] === ';') break;
      if (sql[i] !== '(') throw new Error(`Unexpected character in ${table} values at ${i}: ${sql.slice(i, i + 40)}`);
      i++;
      const values: (string | number | null)[] = [];
      for (;;) {
        while (sql[i] === ' ' || sql[i] === '\n' || sql[i] === '\r' || sql[i] === '\t') i++;
        if (sql[i] === "'") {
          i++;
          let s = '';
          for (;;) {
            const ch = sql[i]!;
            if (ch === '\\') {
              const nx = sql[i + 1]!;
              s += nx === 'n' ? '\n' : nx === 'r' ? '\r' : nx === 't' ? '\t' : nx === '0' ? '\0' : nx;
              i += 2;
            } else if (ch === "'" && sql[i + 1] === "'") {
              s += "'";
              i += 2;
            } else if (ch === "'") {
              i++;
              break;
            } else {
              s += ch;
              i++;
            }
          }
          values.push(s);
        } else {
          let j = i;
          while (sql[j] !== ',' && sql[j] !== ')') j++;
          const raw = sql.slice(i, j).trim();
          values.push(raw.toUpperCase() === 'NULL' ? null : Number(raw));
          i = j;
        }
        while (sql[i] === ' ') i++;
        if (sql[i] === ',') {
          i++;
          continue;
        }
        if (sql[i] === ')') {
          i++;
          break;
        }
        throw new Error(`Bad tuple in ${table} near ${sql.slice(i, i + 40)}`);
      }
      const row: DumpRow = {};
      values.forEach((v, k) => (row[cols ? cols[k]! : String(k)] = v));
      rows.push(row);
    }
    out.set(table, rows);
    re.lastIndex = i;
  }
  return out;
}
