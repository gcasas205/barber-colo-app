// `npm run test:tz`: repite los tests de src/ con el reloj del proceso en UTC y en Asia/Tokyo (vitest.config.mts
// lee TEST_TZ). En Node y no con `TEST_TZ=… vitest` en package.json, que la consola de Windows no entiende.
import { spawnSync } from "node:child_process";

for (const zone of ["UTC", "Asia/Tokyo"]) {
  const run = spawnSync("npx", ["vitest", "run", "src"], { stdio: "inherit", shell: true, env: { ...process.env, TEST_TZ: zone } });
  if (run.status !== 0) process.exit(run.status ?? 1);
}
