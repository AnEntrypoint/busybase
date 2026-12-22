type TableSchema = { name: string; columns: { name: string; type: string }[] };

const tsType = (declared: string): string => {
  const t = declared.toUpperCase();
  if (t === "JSON") return "Json";
  if (t.startsWith("BOOL")) return "boolean";
  if (/INT|REAL|FLOA|DOUB|NUM|DEC/.test(t)) return "number";
  if (t.includes("BLOB")) return "unknown";
  return "string";
};

const key = (name: string) => /^[A-Za-z_$][\w$]*$/.test(name) ? name : JSON.stringify(name);

const fields = (t: TableSchema, optional: boolean) => t.columns.map(c => {
  const base = tsType(c.type);
  const type = c.name === "id" ? base : `${base} | null`;
  return `          ${key(c.name)}${optional ? "?" : ""}: ${type}`;
}).join("\n");

const tableBlock = (t: TableSchema) => `      ${key(t.name)}: {
        Row: {
${fields(t, false)}
        }
        Insert: {
${fields(t, true)}
        }
        Update: {
${fields(t, true)}
        }
        Relationships: []
      }`;

export const generateTypes = (tables: TableSchema[]): string => `export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  public: {
    Tables: {
${tables.length ? tables.map(tableBlock).join("\n") : "      [_ in never]: never"}
    }
    Views: { [_ in never]: never }
    Functions: { [_ in never]: never }
    Enums: { [_ in never]: never }
    CompositeTypes: { [_ in never]: never }
  }
}

export type Tables<T extends keyof Database["public"]["Tables"]> = Database["public"]["Tables"][T]["Row"]
export type TablesInsert<T extends keyof Database["public"]["Tables"]> = Database["public"]["Tables"][T]["Insert"]
export type TablesUpdate<T extends keyof Database["public"]["Tables"]> = Database["public"]["Tables"][T]["Update"]
`;
