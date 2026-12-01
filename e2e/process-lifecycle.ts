import type { ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";

/** A zombie has exited and closed its descriptors, even if Node has not reaped it yet. */
function kernelConfirmsRootExit(child: ChildProcess): boolean {
  if (process.platform !== "linux" || !child.pid) return false;
  try {
    const status = readFileSync(`/proc/${child.pid}/status`, "utf8");
    return /^State:\s+Z\b/m.test(status) &&
      Number(status.match(/^PPid:\s+(\d+)/m)?.[1]) === process.pid;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") return false;
    // Only absence in an available procfs proves that the PID is gone.
    try { readFileSync("/proc/self/status", "utf8"); return true; } catch { return false; }
  }
}

/** A signal alone is not proof that the old process released its profile/port. */
async function waitForRootExit(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  await new Promise<void>((resolve, reject) => {
    const onExit = () => {
      clearTimeout(timeout);
      resolve();
    };
    const timeout = setTimeout(() => {
      child.off("exit", onExit);
      if (kernelConfirmsRootExit(child)) {
        child.unref?.();
        resolve();
        return;
      }
      if (process.env.TASKNOTES_E2E_TRACE_SHUTDOWN === "1") {
        let state = "unavailable";
        try { state = readFileSync(`/proc/${child.pid}/status`, "utf8").split("\n").slice(0, 7).join("\n"); } catch { /* Process may already have disappeared. */ }
        console.error("Owned Obsidian exit diagnostics", { pid: child.pid, exitCode: child.exitCode, signalCode: child.signalCode, state });
      }
      reject(new Error("Timed out waiting for owned Obsidian process to exit"));
    }, 5000);
    child.once("exit", onExit);
  });
}

export async function stopOwnedProcess(child?: ChildProcess): Promise<void> {
  if (!child?.pid) return;
  for (const signal of ["SIGTERM", "SIGKILL"] as const) {
    try {
      process.kill(-child.pid, signal);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ESRCH") {
        await waitForRootExit(child);
        return;
      }
      throw error;
    }
    if (signal === "SIGTERM") await new Promise(resolve => setTimeout(resolve, 1000));
  }
  await waitForRootExit(child);
}
