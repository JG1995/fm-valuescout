import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TauriCommandError } from "@/lib/tauri-client";
import { renderWithProviders as renderApp } from "@/testing/render-with-providers";
import { setLoadDataIpcMockMode } from "@/testing/snapshot-ipc-mock";
import { setBridgeInstallIpcMockMode } from "../api/bridge-install-ipc-mock";
import {
  resolveBusyDumpRequest,
  setBridgeStatusIpcMockMode,
  setDumpRequestIpcMockMode,
} from "../api/bridge-status-ipc-mock";
import { removeBridgePlugin } from "../api/remove-bridge-plugin";

vi.mock("../api/remove-bridge-plugin", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../api/remove-bridge-plugin")>();
  return { removeBridgePlugin: vi.fn(actual.removeBridgePlugin) };
});

function renderWithProviders() {
  return renderApp({ initialEntries: ["/settings"] });
}

describe("bridge status panel", () => {
  beforeEach(() => {
    setBridgeStatusIpcMockMode("ready");
    setDumpRequestIpcMockMode("success");
    setLoadDataIpcMockMode("success");
    setBridgeInstallIpcMockMode("absent");
  });

  afterEach(() => {
    resolveBusyDumpRequest();
  });

  it("renders ready state from mock IPC", async () => {
    renderWithProviders();

    expect(await screen.findByText(/^Bridge:/i)).toHaveTextContent("ready");
    expect(screen.getByText(/^Plugin version:/i)).toHaveTextContent("0.1.0");
    expect(screen.getByText(/^FM modules:/i)).toHaveTextContent("detected");
    expect(screen.queryByText(/bridge\/README\.md/)).toBeNull();
  });

  it("marks a failed scan with the error tone", async () => {
    setBridgeStatusIpcMockMode("failed");
    renderWithProviders();

    const chip = await screen.findByText(/^Bridge:/i);

    expect(chip).toHaveTextContent("failed");
    // Tone as well as wording: a failed bridge must not wear a green tick.
    expect(chip).toHaveClass("bg-error-container");
    expect(screen.getByText(/bridge\/README\.md/)).toBeInTheDocument();
  });

  it("shows missing bridge guidance when status file is absent", async () => {
    setBridgeStatusIpcMockMode("missing");
    renderWithProviders();

    expect(await screen.findByText(/Bridge not detected/i)).toBeInTheDocument();
    expect(screen.getAllByText(/BepInEx\/plugins/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/bridge\/README\.md/i)).toBeInTheDocument();
  });

  it("shows unsupported platform message on non-Windows hosts", async () => {
    setBridgeStatusIpcMockMode("unsupportedPlatform");
    renderWithProviders();

    expect(await screen.findByText(/Windows required/i)).toBeInTheDocument();
    expect(screen.getByText(/only supported on Windows/i)).toBeInTheDocument();
  });

  it("shows version mismatch message for unsupported protocol", async () => {
    setBridgeStatusIpcMockMode("unsupportedVersion");
    renderWithProviders();

    expect(
      await screen.findByText(/Bridge version mismatch/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/unsupported protocol version/i),
    ).toBeInTheDocument();
  });

  it("shows corrupt status error and retries to ready", async () => {
    setBridgeStatusIpcMockMode("corrupt");
    const user = userEvent.setup();
    renderWithProviders();

    expect(
      await screen.findByText(/Could not read bridge status/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/not valid JSON/i)).toBeInTheDocument();

    setBridgeStatusIpcMockMode("ready");
    await user.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByText(/^Bridge:/i)).toHaveTextContent("ready");
  });

  it("renders plugin install status from mock IPC", async () => {
    renderWithProviders();

    expect(
      await screen.findByText(/^Bridge plugin install/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/^Plugin DLL:/i)).toHaveTextContent(
      "not installed",
    );
    expect(screen.getByText(/^BepInEx:/i)).toHaveTextContent("found");
    expect(
      screen.getByRole("button", { name: "Install plugin" }),
    ).toBeEnabled();
    expect(
      screen.getByRole("button", { name: "Remove plugin" }),
    ).toBeDisabled();
  });

  it("install plugin action updates install status", async () => {
    const user = userEvent.setup();
    renderWithProviders();

    await screen.findByText(/^Bridge plugin install/i);
    await user.click(screen.getByRole("button", { name: "Install plugin" }));

    expect(
      await screen.findByText(/Plugin installed\. Restart Football Manager/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/^Plugin DLL:/i)).toHaveTextContent("installed");
    expect(screen.getByRole("button", { name: "Update plugin" })).toBeEnabled();
  });

  it("remove plugin action clears installed status", async () => {
    setBridgeInstallIpcMockMode("installed");
    const user = userEvent.setup();
    renderWithProviders();

    await screen.findByText(/^Plugin DLL:/i);
    expect(screen.getByText(/^Plugin DLL:/i)).toHaveTextContent("installed");

    await user.click(screen.getByRole("button", { name: "Remove plugin" }));

    expect(await screen.findByText(/Plugin removed from/i)).toBeInTheDocument();
    expect(screen.getByText(/^Plugin DLL:/i)).toHaveTextContent(
      "not installed",
    );
  });

  it("tells the user to close FM27 when the plugin DLL cannot be removed", async () => {
    setBridgeInstallIpcMockMode("installed");
    vi.mocked(removeBridgePlugin).mockRejectedValueOnce(
      new TauriCommandError(
        "could not remove plugin DLL: Access is denied. (os error 5)",
        { kind: "removeFailed" },
      ),
    );
    const user = userEvent.setup();
    renderWithProviders();

    await user.click(
      await screen.findByRole("button", { name: "Remove plugin" }),
    );

    expect(
      await screen.findByText(
        "Remove failed. Could not delete the plugin DLL. Close Football Manager 27, then try again.",
      ),
    ).toBeInTheDocument();
  });

  it("shows install failure when BepInEx is missing", async () => {
    setBridgeInstallIpcMockMode("bepinexMissing");
    renderWithProviders();

    await screen.findByText(/^Bridge plugin install/i);
    expect(
      screen.getByRole("button", { name: "Install plugin" }),
    ).toBeDisabled();
    expect(screen.getByText(/^BepInEx:/i)).toHaveTextContent("not found");
  });

  it("shows Windows-only install error without crashing the home page", async () => {
    setBridgeInstallIpcMockMode("unsupportedPlatform");
    renderWithProviders();

    expect(
      await screen.findByText(/Windows required for plugin install/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/only supported on Windows/i)).toBeInTheDocument();
    expect(await screen.findByText(/^Bridge:/i)).toHaveTextContent("ready");
  });

  it("shows only remove success after install then remove", async () => {
    const user = userEvent.setup();
    renderWithProviders();

    await screen.findByText(/^Bridge plugin install/i);
    await user.click(screen.getByRole("button", { name: "Install plugin" }));
    expect(
      await screen.findByText(/Plugin installed\. Restart Football Manager/i),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Remove plugin" }));

    expect(await screen.findByText(/Plugin removed from/i)).toBeInTheDocument();
    expect(
      screen.queryByText(/Plugin installed\. Restart Football Manager/i),
    ).not.toBeInTheDocument();
  });
});
