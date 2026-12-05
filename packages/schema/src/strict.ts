// Arguments a tool does not take are refused, never dropped: a key a caller remembers from an
// older tool list (a renamed field) would otherwise be ignored and the call would run on
// defaults. Checked against the JSON Schema the tool advertises, so what is refused is exactly
// what the client was not told it could send.

type Node = {
  $ref?: string;
  $defs?: Record<string, Node>;
  type?: string | string[];
  properties?: Record<string, Node>;
  additionalProperties?: boolean | Node;
  patternProperties?: Record<string, Node>;
  items?: Node | Node[];
  prefixItems?: Node[];
  anyOf?: Node[];
  oneOf?: Node[];
  allOf?: Node[];
};

/** An argument the schema has no place for: where it is, and the names that are allowed there. */
export interface UnknownKey {
  path: string;
  known: string[];
}

/** Every key in `value` that `schema` (a tool's input JSON Schema) does not name. */
export function unknownKeys(schema: unknown, value: unknown): UnknownKey[] {
  const root = schema as Node;
  const resolve = (n: Node): Node => {
    let node = n;
    for (let i = 0; node.$ref && i < 16; i++) {
      const name = /^#\/\$defs\/(.+)$/.exec(node.$ref)?.[1];
      const def = name !== undefined ? root.$defs?.[decodeURIComponent(name)] : undefined;
      if (!def) return {};
      node = def;
    }
    return node;
  };
  const walk = (n: Node, v: unknown, path: string): UnknownKey[] => {
    const node = resolve(n);
    const branches = node.anyOf ?? node.oneOf;
    if (branches) {
      const objectLike = v !== null && typeof v === 'object' && !Array.isArray(v);
      // The branch the value fits best: none unknown wins; otherwise the one sharing most keys.
      let best: UnknownKey[] | undefined;
      let bestShared = -1;
      for (const b of branches) {
        const r = resolve(b);
        if (objectLike && r.properties === undefined && !r.anyOf && !r.oneOf && !r.allOf) continue;
        const found = walk(r, v, path);
        if (!found.length) return [];
        const shared = objectLike
          ? Object.keys(v as object).filter((k) => r.properties && k in r.properties).length
          : 0;
        if (shared > bestShared) {
          best = found;
          bestShared = shared;
        }
      }
      return best ?? [];
    }
    if (node.allOf) return node.allOf.flatMap((b) => walk(b, v, path));
    if (Array.isArray(v)) {
      const out: UnknownKey[] = [];
      v.forEach((item, i) => {
        const itemSchema = Array.isArray(node.items)
          ? node.items[i]
          : (node.prefixItems?.[i] ?? node.items);
        if (itemSchema) out.push(...walk(itemSchema, item, `${path}[${i}]`));
      });
      return out;
    }
    if (v === null || typeof v !== 'object' || !node.properties) return [];
    const open =
      (node.additionalProperties !== undefined && node.additionalProperties !== false) ||
      node.patternProperties !== undefined;
    const out: UnknownKey[] = [];
    for (const [k, child] of Object.entries(v)) {
      const where = path ? `${path}.${k}` : k;
      const known = node.properties[k];
      if (known) out.push(...walk(known, child, where));
      else if (!open) out.push({ path: where, known: Object.keys(node.properties) });
    }
    return out;
  };
  return walk(root, value, '');
}
