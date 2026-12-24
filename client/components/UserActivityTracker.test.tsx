/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setLocalSession } from "@/lib/localSession";
import { UserActivityTracker } from "./UserActivityTracker";

function Nav() {
  const navigate = useNavigate();
  const location = useLocation();
  return (
    <div>
      <span data-testid="path">{location.pathname}</span>
      <button onClick={() => navigate("/apps/chatbot")}>chat</button>
      <button onClick={() => navigate("/auth")}>auth</button>
      <button onClick={() => navigate("/admin/users")}>admin</button>
      <button onClick={() => navigate("/users/alice?token=secret#frag")}>
        user
      </button>
    </div>
  );
}

function renderTracker(initialPath = "/auth") {
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <UserActivityTracker />
      <Nav />
    </MemoryRouter>,
  );
}

const session = {
  access_token: "user-token",
  token_type: "bearer",
  user: { id: "2", email: "alice@example.com", username: "Alice" },
};

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

it("does not report activity for signed-out visitors", async () => {
  const fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  const view = renderTracker("/");
  fireEvent.click(view.getByText("chat"));
  await waitFor(() =>
    expect(view.getByTestId("path").textContent).toBe("/apps/chatbot"),
  );
  expect(fetchMock).not.toHaveBeenCalled();
});

it("reports tracked SPA page views with the bearer token and skips auth/admin routes", async () => {
  setLocalSession(session);
  const fetchMock = vi.fn().mockResolvedValue(Response.json({ recorded: true }));
  vi.stubGlobal("fetch", fetchMock);
  const view = renderTracker("/auth");

  fireEvent.click(view.getByText("chat"));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe("/api/activity/page-view");
  expect(init).toMatchObject({
    method: "POST",
    keepalive: true,
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer user-token",
    },
  });
  const body = JSON.parse(init.body);
  expect(body.path).toBe("/apps/chatbot");
  expect(body.eventId).toEqual(expect.any(String));

  fireEvent.click(view.getByText("auth"));
  fireEvent.click(view.getByText("admin"));
  await waitFor(() =>
    expect(view.getByTestId("path").textContent).toBe("/admin/users"),
  );
  expect(fetchMock).toHaveBeenCalledTimes(1);

  fireEvent.click(view.getByText("user"));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  expect(JSON.parse(fetchMock.mock.calls[1][1].body).path).toBe(
    "/users/:username",
  );
});

it("reports the initial tracked page once a session exists", async () => {
  setLocalSession(session);
  const fetchMock = vi.fn().mockResolvedValue(Response.json({ recorded: true }));
  vi.stubGlobal("fetch", fetchMock);
  renderTracker("/");
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  const body = JSON.parse(fetchMock.mock.calls[0][1].body);
  expect(body.path).toBe("/");
});
