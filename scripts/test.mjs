import { build } from "esbuild";
import { mkdir, readdir } from "node:fs/promises";
import { spawnSync } from "node:child_process";

await mkdir(".scaffold/unit", { recursive: true });
const entries = (await readdir("test/unit")).filter((name) =>
  name.endsWith(".test.ts"),
);
for (const name of entries) {
  await build({
    entryPoints: ["test/unit/" + name],
    bundle: true,
    platform: "node",
    format: "cjs",
    outfile: ".scaffold/unit/" + name.replace(".ts", ".cjs"),
  });
}
const result = spawnSync(
  process.execPath,
  [
    "--test",
    "--test-isolation=none",
    ...entries.map((name) => ".scaffold/unit/" + name.replace(".ts", ".cjs")),
  ],
  { stdio: "inherit" },
);
process.exitCode = result.status ?? 1;
