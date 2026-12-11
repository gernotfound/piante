// Compare SQLite DDL as tokens rather than raw layout. D1 stores some
// statements with newlines flattened. Keep token boundaries and the exact
// spelling of literals, quoted identifiers and operators; do not infer
// semantic equivalence, reorder clauses, or silently ignore extra objects.
export function sqlTokens(sql) {
  if (typeof sql !== "string") throw new Error("Missing DDL");
  const token = /[ \t\r\n\f]+|--[^\r\n]*|\/\*[\s\S]*?\*\/|[xX]'(?:''|[^'])*'|'(?:''|[^'])*'|"(?:\"\"|[^"])*"|`(?:``|[^`])*`|\[[^\]]*\]|(?:0[xX][0-9a-fA-F]+|(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?)|[A-Za-z_\u0080-\uFFFF][A-Za-z0-9_$\u0080-\uFFFF]*|->>|->|\|\||<<|>>|<=|>=|==|!=|<>|[(),.;+\-*/%~&|<>=!?]/gy;
  const tokens = [];
  let pos = 0;
  while (pos < sql.length) {
    token.lastIndex = pos;
    const match = token.exec(sql);
    if (!match) throw new Error("Unrecognized DDL token");
    const value = match[0];
    pos = token.lastIndex;
    if (/^[ \t\r\n\f]/.test(value) || value.startsWith("--") || value.startsWith("/*")) continue;
    tokens.push(value);
  }
  return tokens;
}

export function normalizedSchema(objects) {
  return objects.map(({type,name,tbl_name,sql})=>({type,name,tbl_name,sql:sqlTokens(sql)}));
}
