import { describe, expect, it } from "vitest";
import { TauriCommandError } from "@/lib/tauri-client";
import { loadDataErrorCopy } from "./load-data-error";

function scanError(kind: string, message: string) {
  return new TauriCommandError(message, { kind, phase: "scan" });
}

describe("loadDataErrorCopy", () => {
  it("tells the user what to do when Football Manager never answers", () => {
    const copy = loadDataErrorCopy(
      scanError("timeout", "timed out waiting for dump request 3f2a"),
    );

    expect(copy.title).toBe("Football Manager did not answer");
    expect(copy.body).toMatch(/Open your save in FM27/);
    expect(copy.body).toMatch(/Settings, Bridge/);
    // The request id means nothing to the user.
    expect(copy.body).not.toMatch(/dump request/);
  });

  it("sends an outdated plugin to its update", () => {
    const copy = loadDataErrorCopy(
      scanError(
        "unsupportedVersion",
        "unsupported bridge protocol version 1; expected 2",
      ),
    );

    expect(copy.title).toBe("Bridge plugin out of date");
    expect(copy.body).toMatch(/Update the plugin under Settings, Bridge/);
  });

  it("keeps the reason of a scan failure it has no better words for", () => {
    expect(
      loadDataErrorCopy(
        scanError("scanFailed", "bridge scan ended in state x"),
      ),
    ).toEqual({ title: "Scan failed", body: "bridge scan ended in state x" });
  });
});
