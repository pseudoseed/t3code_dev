// oxlint-disable effecttsgo/node-builtin-import -- runs once at test setup, outside any Effect runtime.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";

// Windows short names and macOS /var aliases must match canonical filesystem paths.
// oxlint-disable-next-line t3code/no-global-process-runtime -- test bootstrap needs the real host before Effect is loaded.
if (process.platform === "win32" || process.platform === "darwin") {
  try {
    const longForm = NodeFS.realpathSync.native(NodeOS.tmpdir());
    // oxlint-disable-next-line t3code/no-global-process-runtime -- same bootstrap host check as above.
    if (process.platform === "darwin") {
      process.env.TMPDIR = longForm;
    } else {
      process.env.TEMP = longForm;
      process.env.TMP = longForm;
    }
  } catch {}
}
