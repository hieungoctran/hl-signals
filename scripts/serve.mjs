// Production entry (npm start, used by Railway): runs the web server and the data worker side by
// side in one container, because both use the same SQLite files under data/. The worker is
// restarted if it ever exits; if the web server exits, the container stops so the host restarts it.
import { spawn } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const nextBin = require.resolve("next/dist/bin/next");
const port = process.env.PORT ?? "3000";
const children = new Set();

function run(name, args) {
  const child = spawn(process.execPath, args, { stdio: ["ignore", "inherit", "inherit"], env: process.env });
  children.add(child);
  child.on("exit", (code, signal) => {
    children.delete(child);
    console.log(`[serve] ${name} exited (${signal ?? code})`);
    if (stopping) return;
    if (name === "web") shutdown(1);
    else setTimeout(() => run(name, args), 10_000);
  });
  return child;
}

let stopping = false;
function shutdown(code = 0) {
  stopping = true;
  for (const c of children) c.kill("SIGTERM");
  setTimeout(() => process.exit(code), 3000).unref();
}
process.on("SIGTERM", () => shutdown(0));
process.on("SIGINT", () => shutdown(0));

run("web", [nextBin, "start", "-p", port]);
run("worker", ["worker/index.ts"]);
