import { createEmbedded } from "../src/embedded.ts";

const DIR = `/tmp/bb_vector_${Date.now()}`;
let pass = 0, fail = 0;
const assert = (ok: boolean, name: string, detail?: string) => {
  if (ok) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${detail ? " -- " + detail : ""}`); }
};

const bb = await createEmbedded({ dir: DIR });

const { error: insErr } = await bb.from("vecs").insert([
  { id: "a", text: "east", vector: [1, 0, 0] },
  { id: "b", text: "north", vector: [0, 1, 0] },
  { id: "c", text: "mostly-east", vector: [0.9, 0.1, 0] },
  { id: "d", text: "no-vector" },
  { id: "e", text: "wrong-length", vector: [1, 2] },
  { id: "f", text: "bit-south", vector: [-1, 0.1, 0] },
]);
assert(!insErr, "insert rows with vectors", JSON.stringify(insErr));

const { data: near, error: nearErr } = await bb.from("vecs").select().vec([1, 0, 0], 3);
assert(!nearErr, "vec search returns no error", JSON.stringify(nearErr));
assert(near?.length === 3, "vec search honours the limit", String(near?.length));
assert(near?.[0]?.id === "a", "closest row ranks first", near?.[0]?.id);
assert(near?.every((r: any) => typeof r._distance === "number"), "each result carries a numeric _distance");
assert(!near?.some((r: any) => r.id === "d" || r.id === "e"), "rows without a comparable vector are excluded");
const dists = near?.map((r: any) => r._distance) ?? [];
assert(dists.every((d: number, i: number) => i === 0 || dists[i - 1] <= d), "results are ordered by ascending distance", JSON.stringify(dists));

const { data: filtered } = await bb.from("vecs").select().eq("text", "north").vec([1, 0, 0], 5);
assert(filtered?.length === 1 && filtered[0].id === "b", "vec honours other filters", JSON.stringify(filtered));

const { data: mismatch } = await bb.from("vecs").select().vec([1, 0, 0, 0], 5);
assert(mismatch?.length === 0, "query of a different length matches no rows", JSON.stringify(mismatch));

const { error: badErr } = await bb.from("vecs").select().vec("not-an-array" as any, 1);
assert(!!badErr, "vec rejects a non-numeric embedding", JSON.stringify(badErr));

const { data: reordered } = await bb.from("vecs").select().vec([1, 0, 0], 3).order("_distance", { ascending: false });
assert(reordered?.[0]?.id !== "a", "order=_distance re-sorts vec results", JSON.stringify(reordered?.map((r: any) => r.id)));

await bb.close();
console.log(`\n${"=".repeat(40)}`);
console.log(`${pass} passed, ${fail} failed`);
console.log("=".repeat(40));
process.exit(fail > 0 ? 1 : 0);
