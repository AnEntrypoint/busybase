import { readFile } from "node:fs/promises";

const NATIVE: Record<string, string> = {
  "bun-linux-x64": "linux-x64-gnu",
  "bun-linux-arm64": "linux-arm64-gnu",
  "bun-darwin-x64": "darwin-x64",
  "bun-darwin-arm64": "darwin-arm64",
  "bun-windows-x64": "win32-x64-msvc",
};

const host = `bun-${process.platform === "win32" ? "windows" : process.platform}-${process.arch}`;
const [target = host, outfile = process.platform === "win32" ? "busybase.exe" : "busybase"] = process.argv.slice(2);
const native = NATIVE[target];
if (!native) {
  console.error(`Unknown target ${target}. Use one of: ${Object.keys(NATIVE).join(", ")}`);
  process.exit(1);
}

const DYNAMIC = "require(`@libsql/${target}`)";
let embedded = 0;

const result = await Bun.build({
  entrypoints: [new URL("../src/cli.ts", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")],
  external: ["libsql-plugkit-client"],
  compile: { target: target as any, outfile },
  plugins: [{
    name: "embed-libsql-native",
    setup(build) {
      build.onLoad({ filter: /[\\/]node_modules[\\/]libsql[\\/]index\.js$/ }, async ({ path }) => {
        const source = await readFile(path, "utf8");
        if (!source.includes(DYNAMIC)) throw new Error(`${path} no longer loads its native library the expected way; update scripts/compile.ts`);
        embedded++;
        return { contents: source.replace(DYNAMIC, `require("@libsql/${native}")`), loader: "js" };
      });
    },
  }],
});
if (!result.success || !embedded) {
  console.error(...result.logs, embedded ? "" : "The native SQLite library was not embedded");
  process.exit(1);
}
console.log(`Built ${outfile} for ${target}`);
