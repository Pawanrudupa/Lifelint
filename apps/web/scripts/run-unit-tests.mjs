import { execFileSync } from "node:child_process";

const extraArgs = process.argv.slice(2);
const vitestEntry = "node_modules/vitest/vitest.mjs";

for (const tz of ["UTC", "Asia/Kolkata"]) {
  console.log(`\n==> Running web unit tests with TZ=${tz}`);
  execFileSync(process.execPath, [vitestEntry, "run", ...extraArgs], {
    stdio: "inherit",
    env: {
      ...process.env,
      TZ: tz,
    },
  });
}
