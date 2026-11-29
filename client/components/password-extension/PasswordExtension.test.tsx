/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  fireEvent,
  cleanup,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { PasswordExtensionCard } from "./PasswordExtensionCard";
import { PasswordExtensionLauncher } from "./PasswordExtensionLauncher";
import {
  DEFAULT_PASSWORD_EXTENSION_SHORTCUT,
  getPasswordExtensionSettings,
  isPasswordExtensionEnabled,
  setPasswordExtensionEnabled,
} from "@/lib/passwordExtension";

const mockAuth = vi.hoisted(() => ({
  session: null as any,
  signIn: vi.fn(),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => mockAuth,
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

function setDesktopBridge(available: boolean) {
  if (available) {
    (window as any).chrome = {
      webview: {
        postMessage: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      },
    };
  } else {
    delete (window as any).chrome;
  }
  sessionStorage.clear();
}

function renderWithRouter(ui: React.ReactElement) {
  return render(<MemoryRouter>{ui}</MemoryRouter>);
}

function toggle() {
  return screen.getByTestId("password-extension-toggle");
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  mockAuth.session = null;
  setDesktopBridge(false);
});

afterEach(() => {
  cleanup();
  setDesktopBridge(false);
});

describe("PasswordExtensionCard", () => {
  it("starts disabled and shows the default shortcut", () => {
    setDesktopBridge(true);
    renderWithRouter(<PasswordExtensionCard />);

    expect(isPasswordExtensionEnabled()).toBe(false);
    expect(toggle().getAttribute("aria-checked")).toBe("false");
    expect(screen.getByText(/Ctrl \+ Shift \+ L/i)).toBeTruthy();
  });

  it("cannot be enabled outside the desktop app", async () => {
    renderWithRouter(<PasswordExtensionCard />);

    fireEvent.click(toggle());

    await waitFor(() => {
      expect(isPasswordExtensionEnabled()).toBe(false);
    });
    expect(screen.getByText(/available in the desktop app/i)).toBeTruthy();
  });

  it("enables and disables the overlay in the desktop app", async () => {
    setDesktopBridge(true);
    renderWithRouter(<PasswordExtensionCard />);

    fireEvent.click(toggle());
    await waitFor(() => {
      expect(isPasswordExtensionEnabled()).toBe(true);
    });
    expect(toggle().getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("button", { name: /^change$/i })).toBeTruthy();

    fireEvent.click(toggle());
    await waitFor(() => {
      expect(isPasswordExtensionEnabled()).toBe(false);
    });
  });

  it("records a custom shortcut", async () => {
    setDesktopBridge(true);
    setPasswordExtensionEnabled(true);
    renderWithRouter(<PasswordExtensionCard />);

    fireEvent.click(screen.getByRole("button", { name: /^change$/i }));
    fireEvent.keyDown(window, {
      key: "p",
      ctrlKey: true,
      shiftKey: true,
      altKey: true,
    });

    await waitFor(() => {
      expect(getPasswordExtensionSettings().shortcut).toBe("Ctrl+Alt+Shift+P");
    });
    expect(screen.getByText("Ctrl + Alt + Shift + P")).toBeTruthy();
  });

  it("rejects a shortcut without a modifier", async () => {
    setDesktopBridge(true);
    setPasswordExtensionEnabled(true);
    renderWithRouter(<PasswordExtensionCard />);

    fireEvent.click(screen.getByRole("button", { name: /^change$/i }));
    fireEvent.keyDown(window, { key: "p" });

    await waitFor(() => {
      expect(screen.getByText(/at least one modifier/i)).toBeTruthy();
    });
    expect(getPasswordExtensionSettings().shortcut).toBe(
      DEFAULT_PASSWORD_EXTENSION_SHORTCUT,
    );
  });
});

describe("PasswordExtensionLauncher", () => {
  it("stays hidden on the web app even when enabled", () => {
    setPasswordExtensionEnabled(true);
    renderWithRouter(<PasswordExtensionLauncher />);
    expect(screen.queryByTestId("password-extension-launcher")).toBeNull();
  });

  it("stays hidden until the overlay is enabled", () => {
    setDesktopBridge(true);
    renderWithRouter(<PasswordExtensionLauncher />);
    expect(screen.queryByTestId("password-extension-launcher")).toBeNull();
  });

  it("appears in the desktop app once enabled", () => {
    setDesktopBridge(true);
    setPasswordExtensionEnabled(true);
    renderWithRouter(<PasswordExtensionLauncher />);
    expect(screen.getByTestId("password-extension-launcher")).toBeTruthy();
  });

  it("opens the panel when enabled from another surface", async () => {
    setDesktopBridge(true);
    renderWithRouter(<PasswordExtensionLauncher />);
    expect(screen.queryByTestId("password-extension-launcher")).toBeNull();

    setPasswordExtensionEnabled(true);

    await waitFor(() => {
      expect(screen.getByTestId("password-extension-launcher")).toBeTruthy();
    });
  });

  it("opens the panel and asks signed-out users to sign in", async () => {
    setDesktopBridge(true);
    setPasswordExtensionEnabled(true);
    renderWithRouter(<PasswordExtensionLauncher />);

    fireEvent.click(screen.getByTestId("password-extension-launcher"));

    await waitFor(() => {
      expect(screen.getByTestId("password-extension-panel")).toBeTruthy();
    });
    expect(screen.getByRole("button", { name: /^sign in$/i })).toBeTruthy();
  });

  it("opens the panel with the configured shortcut", async () => {
    setDesktopBridge(true);
    setPasswordExtensionEnabled(true);
    renderWithRouter(<PasswordExtensionLauncher />);

    fireEvent.keyDown(window, {
      key: "l",
      ctrlKey: true,
      shiftKey: true,
    });

    await waitFor(() => {
      expect(screen.getByTestId("password-extension-panel")).toBeTruthy();
    });
  });

  it("ignores shortcuts that do not match", async () => {
    setDesktopBridge(true);
    setPasswordExtensionEnabled(true);
    renderWithRouter(<PasswordExtensionLauncher />);

    fireEvent.keyDown(window, {
      key: "l",
      ctrlKey: true,
      shiftKey: false,
    });
    fireEvent.keyDown(window, {
      key: "k",
      ctrlKey: true,
      shiftKey: true,
    });

    expect(screen.queryByTestId("password-extension-panel")).toBeNull();
  });

  it("closes the panel with Escape", async () => {
    setDesktopBridge(true);
    setPasswordExtensionEnabled(true);
    renderWithRouter(<PasswordExtensionLauncher />);

    fireEvent.click(screen.getByTestId("password-extension-launcher"));
    await waitFor(() => {
      expect(screen.getByTestId("password-extension-panel")).toBeTruthy();
    });

    fireEvent.keyDown(window, { key: "Escape" });

    await waitFor(() => {
      expect(screen.queryByTestId("password-extension-panel")).toBeNull();
    });
  });
});
