// Writes src/types/supabase.ts from a real database, so the type checker refuses a column or a
// table that is not there and an insert that leaves out what is required.
//
//   scripts/run-sql-tests.sh                 builds the database from the migrations
//   node scripts/gen-db-types.mjs            writes the file from it
//   node scripts/gen-db-types.mjs --check    fails when the file is out of date (CI does this)
//
// Uses psql and the usual libpq variables; PGDATABASE defaults to mtdrb_sql_tests.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const FILE = fileURLToPath(new URL("../src/types/supabase.ts", import.meta.url));
const db = process.env.PGDATABASE || "mtdrb_sql_tests";

const SQL = `
WITH cols AS (
  SELECT c.relname AS tbl, a.attname AS col, a.attnum AS pos, format_type(a.atttypid, NULL) AS type,
         NOT a.attnotnull AS nullable, a.atthasdef OR a.attidentity <> '' AS has_default, a.attgenerated <> '' AS generated
  FROM pg_attribute AS a JOIN pg_class AS c ON c.oid = a.attrelid
  WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p') AND a.attnum > 0 AND NOT a.attisdropped
), checks AS (
  -- CHECK (status = ANY (ARRAY['a'::text, 'b'::text])): the column takes only these words.
  SELECT c.relname AS tbl, a.attname AS col,
         (SELECT jsonb_agg(m[1]) FROM regexp_matches(pg_get_constraintdef(k.oid), '''([^'']*)''::text', 'g') AS m) AS words
  FROM pg_constraint AS k JOIN pg_class AS c ON c.oid = k.conrelid
  JOIN pg_attribute AS a ON a.attrelid = c.oid AND a.attnum = k.conkey[1]
  WHERE k.contype = 'c' AND c.relnamespace = 'public'::regnamespace AND cardinality(k.conkey) = 1
    AND pg_get_constraintdef(k.oid) ~ ('^CHECK \\(\\(' || quote_ident(a.attname) || ' = ANY \\(ARRAY\\[[^\\]]*\\]\\)\\)\\)$')
), fks AS (
  SELECT c.relname AS tbl, k.conname AS name, f.relname AS ref,
         (SELECT jsonb_agg(a.attname ORDER BY x.n) FROM unnest(k.conkey) WITH ORDINALITY AS x(att, n) JOIN pg_attribute AS a ON a.attrelid = k.conrelid AND a.attnum = x.att) AS cols,
         (SELECT jsonb_agg(a.attname ORDER BY x.n) FROM unnest(k.confkey) WITH ORDINALITY AS x(att, n) JOIN pg_attribute AS a ON a.attrelid = k.confrelid AND a.attnum = x.att) AS ref_cols,
         EXISTS (SELECT 1 FROM pg_index AS i WHERE i.indrelid = k.conrelid AND i.indisunique AND i.indpred IS NULL
                 AND (SELECT array_agg(v ORDER BY v) FROM unnest(i.indkey::int2[]) AS v) = (SELECT array_agg(v ORDER BY v) FROM unnest(k.conkey) AS v)) AS one
  FROM pg_constraint AS k JOIN pg_class AS c ON c.oid = k.conrelid JOIN pg_class AS f ON f.oid = k.confrelid
  WHERE k.contype = 'f' AND c.relnamespace = 'public'::regnamespace AND f.relnamespace = 'public'::regnamespace
)
SELECT jsonb_build_object(
  'cols', (SELECT jsonb_agg(to_jsonb(x) || jsonb_build_object('words', (SELECT k.words FROM checks AS k WHERE k.tbl = x.tbl AND k.col = x.col LIMIT 1))
                            ORDER BY x.tbl COLLATE "C", x.pos) FROM cols AS x),
  'fks', (SELECT jsonb_agg(to_jsonb(f) ORDER BY f.tbl COLLATE "C", f.name COLLATE "C") FROM fks AS f),
  -- Tables the browser may touch; the others are only reached through functions.
  'open', (SELECT jsonb_agg(c.relname) FROM pg_class AS c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
           AND (has_table_privilege('authenticated', c.oid, 'SELECT') OR has_any_column_privilege('authenticated', c.oid, 'SELECT, INSERT, UPDATE'))
           AND EXISTS (SELECT 1 FROM pg_policy AS p WHERE p.polrelid = c.oid)))`;

const facts = JSON.parse(execFileSync("psql", ["-X", "-At", "-d", db, "-c", SQL], { encoding: "utf8", maxBuffer: 1 << 26 }));

const NUMBER = new Set(["smallint", "integer", "bigint", "numeric", "real", "double precision"]);
function tsType(column) {
  // Every metadata column holds an object ('{}' by default), never a bare value or a list.
  if (column.col === "metadata") return "Record<string, unknown>";
  const array = column.type.endsWith("[]");
  const base = array ? column.type.slice(0, -2) : column.type;
  const one = column.words ? column.words.map((w) => JSON.stringify(w)).join(" | ")
    : NUMBER.has(base) ? "number" : base === "boolean" ? "boolean" : base === "json" || base === "jsonb" ? "Json" : "string";
  return array ? `${one}[]` : one;
}

const tables = [...new Set(facts.cols.map((c) => c.tbl))].filter((t) => facts.open.includes(t));
let out = `// Written by scripts/gen-db-types.mjs from the database the migrations build: do not edit by hand.
export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type Database = {
  public: {
    Tables: {
`;
for (const table of tables) {
  const columns = facts.cols.filter((c) => c.tbl === table);
  const type = (c) => tsType(c) + (c.nullable ? " | null" : "");
  const writable = columns.filter((c) => !c.generated);
  out += `      ${table}: {\n        Row: {\n${columns.map((c) => `          ${c.col}: ${type(c)};\n`).join("")}        };\n`;
  out += `        Insert: {\n${writable.map((c) => `          ${c.col}${c.nullable || c.has_default ? "?" : ""}: ${type(c)};\n`).join("")}        };\n`;
  out += `        Update: {\n${writable.map((c) => `          ${c.col}?: ${type(c)};\n`).join("")}        };\n`;
  const keys = facts.fks.filter((f) => f.tbl === table);
  out += `        Relationships: [${keys.length ? "\n" : ""}${keys.map((f) => `          {
            foreignKeyName: ${JSON.stringify(f.name)};
            columns: [${f.cols.map((c) => JSON.stringify(c)).join(", ")}];
            isOneToOne: ${f.one};
            referencedRelation: ${JSON.stringify(f.ref)};
            referencedColumns: [${f.ref_cols.map((c) => JSON.stringify(c)).join(", ")}];
          },\n`).join("")}${keys.length ? "        " : ""}];\n      };\n`;
}
out += `    };
    Views: Record<never, never>;
    // Functions are called through the typed wrappers in src/api, which check what comes back.
    Functions: Record<string, { Args: Record<string, unknown>; Returns: unknown }>;
    Enums: Record<never, never>;
    CompositeTypes: Record<never, never>;
  };
};
`;

if (process.argv.includes("--check")) {
  if (readFileSync(FILE, "utf8") !== out) {
    console.error("src/types/supabase.ts does not match the database: run node scripts/gen-db-types.mjs");
    process.exit(1);
  }
  console.log(`src/types/supabase.ts matches the database (${tables.length} tables)`);
} else {
  writeFileSync(FILE, out);
  console.log(`src/types/supabase.ts: ${tables.length} tables`);
}
