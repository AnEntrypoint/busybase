import BB, { createClient, type BBClient, type Session, type ChangePayload, type BBResponse } from "busybase";
import { createEmbedded, type EmbeddedClient } from "busybase/embedded";
import type { Hooks, HookContext } from "busybase/hooks";

interface Todo { id: string; title: string; done: boolean; n: number }

const client: BBClient = BB("http://localhost:54321", "local", { auth: { persistSession: false, autoRefreshToken: true } });
const alias: BBClient = createClient("http://localhost:54321", "local");

export async function usage(): Promise<void> {
  const many: BBResponse<Todo[]> = await client.from<Todo>("todos").select("*").eq("done", false).order("n", { ascending: false, nullsFirst: true }).range(0, 9);
  const one: BBResponse<Todo> = await client.from<Todo>("todos").select().eq("id", "x").single();
  const maybe: BBResponse<Todo | null> = await client.from<Todo>("todos").select().match({ title: "a" }).maybeSingle();
  const inserted: BBResponse<Todo> = await client.from<Todo>("todos").insert({ title: "a", done: false }).select("id,title").single();
  const upserted = await client.from<Todo>("todos").upsert([{ id: "1", title: "b" }], { onConflict: "id", ignoreDuplicates: true });
  const head = await client.from("todos").select("*", { count: "exact", head: true });
  const n: number | undefined = head.count;
  await client.from("todos").update({ done: true }).in("id", ["1", "2"]).select();
  await client.from("todos").delete().not("title", "is", null).or("n.gt.5,n.lt.1").throwOnError();
  await client.from("docs").select().vec([0.1, 0.2], 5);
  const { data } = await client.auth.signInWithPassword({ email: "a@b.c", password: "secret1" });
  const s: Session | null | undefined = data?.session;
  await client.auth.signOut({ scope: "global" });
  client.auth.onAuthStateChange((event, session) => { void event; void session?.access_token; });
  const ch = client.channel("c").on<Todo>("postgres_changes", { event: "UPDATE", schema: "public", table: "todos", filter: "id=eq.1" }, (p: ChangePayload<Todo>) => { void p.new?.title; }).subscribe();
  await client.removeChannel(ch);
  const emb: EmbeddedClient = await createEmbedded({ dir: "/tmp/x" });
  await emb.from("t").select();
  await emb.close();
  void many; void one; void maybe; void inserted; void upserted; void n; void s; void alias;
}

type Database = {
  public: {
    Tables: {
      todos: { Row: { id: string; title: string | null }; Insert: { id?: string; title?: string | null }; Update: { id?: string; title?: string | null }; Relationships: [] }
    }
    Views: { [_ in never]: never }
  }
};

export async function typedUsage(): Promise<void> {
  const typed = createClient<Database>("http://localhost:54321", "local");
  const { data } = await typed.from("todos").select().eq("id", "1").single();
  const title: string | null = data.title;
  await typed.from("todos").insert({ title: "a" });
  // @ts-expect-error unknown table
  typed.from("todoz");
  // @ts-expect-error unknown column
  typed.from("todos").insert({ titel: "a" });
  const embedded = await createEmbedded<Database>();
  await embedded.from("todos").update({ title }).eq("id", "1");
}

export const hooks: Hooks = {
  beforeSelect: (params, table, ctx: HookContext) => ctx.user ? { ...params, "eq.owner": ctx.user.id } : params,
  canAccess: ({ user, method }) => !!user || method === "GET",
};
