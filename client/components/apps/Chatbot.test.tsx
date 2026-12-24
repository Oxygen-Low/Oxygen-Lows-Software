/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { ThemeProvider } from "@/contexts/ThemeContext";
import { MemoryRouter } from "react-router-dom";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  cleanup,
} from "@testing-library/react";
import { ChatbotApp } from "./Chatbot";
import { setLocalSession } from "@/lib/localSession";
import { toast } from "sonner";

const renderChatbot = () =>
  render(
    <MemoryRouter>
      <ThemeProvider>
        <ChatbotApp />
      </ThemeProvider>
    </MemoryRouter>,
  );

// Mock i18next

// Mock ResizeObserver
global.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

// Mock scrollIntoView
window.HTMLElement.prototype.scrollIntoView = function () {};

// Mock clipboard
Object.assign(navigator, {
  clipboard: {
    writeText: vi.fn().mockResolvedValue(undefined),
  },
});

// Mock chats list
let mockChats: any[] = [];
let mockCharacters: any[] = [];
let insertedMessages: any[] = [];
let msgIdCounter = 0;
let mockUserModels: any[] = [{ provider: "openai", model_id: "gpt-4" }];
let mockUserPreferences: any = {
  theme: "default",
  use_gradient: true,
  language: "English",
  sub_language: "GB",
};

// Mock supabase
const mockSupabaseChain = (data: any) => {
  const builder: any = {
    select: vi.fn(() => builder),
    insert: vi.fn(() => builder),
    update: vi.fn(() => builder),
    delete: vi.fn(() => builder),
    eq: vi.fn(() => builder),
    order: vi.fn(() => builder),
    maybeSingle: vi.fn(() => Promise.resolve({ data: {}, error: null })),
    single: vi.fn(() =>
      Promise.resolve({
        data: Array.isArray(data) ? data[0] : data,
        error: null,
      }),
    ),
    then: vi.fn((onFulfilled) => {
      const res = { data, error: null };
      return onFulfilled
        ? Promise.resolve(res).then(onFulfilled)
        : Promise.resolve(res);
    }),
  };
  return builder;
};

const createChatsChain = () => {
  let currentResult: any = mockChats;
  const builder: any = {
    select: vi.fn(() => builder),
    insert: vi.fn((payload: any) => {
      const items = Array.isArray(payload) ? payload : [payload];
      const inserted = items.map((item) => ({
        id: "chat-" + Math.random().toString(36).substr(2, 9),
        updated_at: new Date().toISOString(),
        llm_character_id: null,
        user_character_id: null,
        ...item,
      }));
      mockChats.push(...inserted);
      currentResult = inserted;
      return builder;
    }),
    update: vi.fn((updates: any) => {
      builder._updates = updates;
      return builder;
    }),
    delete: vi.fn(() => {
      builder._isDelete = true;
      return builder;
    }),
    eq: vi.fn((field: string, value: any) => {
      if (builder._updates) {
        mockChats = mockChats.map((c) => {
          if (c[field] === value) {
            return { ...c, ...builder._updates };
          }
          return c;
        });
        currentResult = mockChats.filter((c) => c[field] === value);
      } else if (builder._isDelete) {
        mockChats = mockChats.filter((c) => c[field] !== value);
        currentResult = [];
      } else {
        currentResult = mockChats.filter((c) => c[field] === value);
      }
      return builder;
    }),
    order: vi.fn(() => {
      currentResult = [...mockChats].sort((a, b) =>
        b.updated_at.localeCompare(a.updated_at),
      );
      return builder;
    }),
    maybeSingle: vi.fn(() => {
      const item = Array.isArray(currentResult)
        ? currentResult[0]
        : currentResult;
      return Promise.resolve({ data: item || null, error: null });
    }),
    single: vi.fn(() => {
      const item = Array.isArray(currentResult)
        ? currentResult[0]
        : currentResult;
      return Promise.resolve({ data: item || null, error: null });
    }),
    then: vi.fn((onFulfilled) => {
      const res = { data: currentResult, error: null };
      return onFulfilled
        ? Promise.resolve(res).then(onFulfilled)
        : Promise.resolve(res);
    }),
  };
  return builder;
};

vi.mock("@/lib/db", () => {
  const mockClient = {
    auth: {
      getUser: vi.fn().mockResolvedValue({
        data: { user: { id: "test-user" } },
        error: null,
      }),
      getSession: vi.fn().mockResolvedValue({
        data: {
          session: { user: { id: "test-user" }, access_token: "test-token" },
        },
        error: null,
      }),
      onAuthStateChange: vi.fn(() => ({
        data: { subscription: { unsubscribe: vi.fn() } },
      })),
    },
    from: vi.fn((table) => {
      if (table === "chats") return createChatsChain();
      if (table === "user_models") return mockSupabaseChain(mockUserModels);
      if (table === "chatbot_messages") {
        const builder: any = {
          insert: vi.fn((payload: any) => {
            insertedMessages.push(payload);
            return builder;
          }),
          update: vi.fn(() => builder),
          delete: vi.fn(() => builder),
          select: vi.fn(() => builder),
          eq: vi.fn(() => builder),
          order: vi.fn(() => builder),
          maybeSingle: vi.fn(() =>
            Promise.resolve({
              data: { id: "mock-msg-id-" + ++msgIdCounter },
              error: null,
            }),
          ),
          single: vi.fn(() =>
            Promise.resolve({
              data: { id: "mock-msg-id-" + ++msgIdCounter },
              error: null,
            }),
          ),
          then: vi.fn((onFulfilled) => {
            return Promise.resolve({ data: [], error: null }).then(onFulfilled);
          }),
        };
        return builder;
      }
      if (table === "characters") return mockSupabaseChain(mockCharacters);
      if (table === "user_preferences")
        return mockSupabaseChain(mockUserPreferences);
      return mockSupabaseChain(null);
    }),
    rpc: vi.fn((name) => {
      if (name === "upsert_user_preferences")
        return Promise.resolve({ data: null, error: null });
      return Promise.resolve({ data: null, error: null });
    }),
    storage: {
      from: vi.fn(() => ({
        list: vi.fn().mockResolvedValue({ data: [], error: null }),
        download: vi.fn().mockResolvedValue({ data: null, error: null }),
      })),
    },
  };

  return {
    getAuthenticatedClient: vi.fn(() => mockClient),
    db: mockClient,
    supabase: mockClient,
    getLocalSession: vi.fn(() => ({
      access_token: "test-token",
      token_type: "bearer",
      user: { id: "test-user" },
    })),
    setLocalSession: vi.fn(),
    notifyAuthListeners: vi.fn(),
  };
});

let mockKeys: any[] = [{ provider: "pollinations", prefix: "pk_test_12345" }];

const defaultFreeUsageResponse = {
  userId: "test-user",
  ip: "127.0.0.1",
  date: "2026-12-23",
  userCountOnIp: 1,
  models: {
    "anthropic/claude-opus-5.6": {
      id: "anthropic/claude-opus-5.6",
      name: "Frontier",
      tierName: "Frontier",
      provider: "pollinations",
      rateDisplay: "~0.93 pts / 1k",
    },
    "openai/gpt-6.3-astra": {
      id: "openai/gpt-6.3-astra",
      name: "Alt Frontier",
      tierName: "Alt Frontier",
      provider: "pollinations",
      rateDisplay: "~1.4 pts / 1k",
    },
    "moonshotai/kimi-k3.1-pro": {
      id: "moonshotai/kimi-k3.1-pro",
      name: "Sub-Frontier",
      tierName: "Sub-Frontier",
      provider: "pollinations",
      rateDisplay: "~0.40 pts / 1k",
    },
    "deepseek/deepseek-v4.1-flash-1214": {
      id: "deepseek/deepseek-v4.1-flash-1214",
      name: "Best",
      tierName: "Best",
      provider: "pollinations",
      rateDisplay: "~0.04 pts / 1k",
    },
    "anthropic/claude-haiku-5.5": {
      id: "anthropic/claude-haiku-5.5",
      name: "Standard",
      tierName: "Standard",
      provider: "pollinations",
      rateDisplay: "~0.018 pts / 1k",
    },
    "openai/gpt-6-luna": {
      id: "openai/gpt-6-luna",
      name: "Cheap",
      tierName: "Cheap",
      provider: "pollinations",
      rateDisplay: "~0.03 pts / 1k",
    },
    "community/YoannDev90/vercel-nemotron-3.5-lightning:free": {
      id: "community/YoannDev90/vercel-nemotron-3.5-lightning:free",
      name: "Free",
      tierName: "Free",
      provider: "pollinations",
      rateDisplay: "0 pts",
    },
  },
};

const defaultFetchHandler = (url: any, options: any) => {
  const urlStr = String(url || "");
  if (urlStr.includes("/api/ai/free-usage")) {
    return Promise.resolve({
      ok: true,
      json: () => Promise.resolve(defaultFreeUsageResponse),
    });
  }
  if (urlStr.includes("/api/ai/horde-status")) {
    return Promise.resolve({
      ok: true,
      json: () => Promise.resolve({}),
    });
  }
  if (urlStr.includes("pollen") || urlStr.includes("balance")) {
    return Promise.resolve({
      ok: true,
      json: () => Promise.resolve({ pollen: 10 }),
    });
  }
  if (urlStr.startsWith("/api/ai/keys") || urlStr === "/api/ai/keys") {
    if (options?.method === "POST") {
      const body = options.body ? JSON.parse(options.body) : {};
      mockKeys = [{ provider: "pollinations", prefix: body.apiKey || "pk_saved" }];
      return Promise.resolve({
        ok: true,
        json: () =>
          Promise.resolve({
            success: true,
            provider: "pollinations",
            prefix: body.apiKey || "pk_saved",
          }),
      });
    }
    if (options?.method === "DELETE") {
      mockKeys = [];
      return Promise.resolve({
        ok: true,
        json: () => Promise.resolve({ success: true }),
      });
    }
    return Promise.resolve({
      ok: true,
      json: () => Promise.resolve({ keys: mockKeys }),
    });
  }
  return Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
};

// Mock fetch for streaming
global.fetch = vi.fn((url, options: any) => {
  const urlStr = String(url || "");
  if (
    urlStr.includes("/api/ai/free-usage") ||
    urlStr.includes("/api/ai/horde-status")
  ) {
    return defaultFetchHandler(url, options);
  }
  if (urlStr.includes("pollen") || urlStr.includes("balance") || urlStr.startsWith("/api/ai/keys") || urlStr === "/api/ai/keys") {
    return defaultFetchHandler(url, options);
  }
  if (urlStr === "/api/ai/proxy" || urlStr.includes("pollinations.ai")) {
    if (options?.body && options.body.includes('"stream":false')) {
      return Promise.resolve({
        ok: true,
        json: () =>
          Promise.resolve({
            choices: [{ message: { content: "Mock Title" } }],
          }),
      });
    }
    const stream = new ReadableStream({
      async start(controller) {
        controller.enqueue(
          new TextEncoder().encode(
            'data: {"choices":[{"delta":{"content":"Hello from AI"}}]}\n',
          ),
        );
        controller.enqueue(new TextEncoder().encode("data: [DONE]\n"));
        controller.close();
      },
    });
    return Promise.resolve({
      ok: true,
      body: stream,
      headers: { get: () => null },
    });
  }

  if (url === "/api/ai/agent-search") {
    const stream = new ReadableStream({
      async start(controller) {
        controller.enqueue(
          new TextEncoder().encode(
            'data: {"type":"delta","content":"Web search response content"}\n',
          ),
        );
        controller.enqueue(new TextEncoder().encode("data: [DONE]\n"));
        controller.close();
      },
    });
    return Promise.resolve({
      ok: true,
      body: stream,
      headers: { get: () => null },
    });
  }

  return Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
}) as any;

describe("ChatbotApp", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mockKeys = [{ provider: "pollinations", prefix: "pk_test_12345" }];
    setLocalSession({
      access_token: "test-token",
      token_type: "bearer",
      user: { id: "test-user", email: "test@test.com", username: "testuser" },
    });
    msgIdCounter = 0;
    insertedMessages = [];
    mockChats = [
      {
        id: "chat-1",
        title: "Existing Chat",
        updated_at: new Date().toISOString(),
      },
    ];
    mockUserModels = [{ provider: "openai", model_id: "gpt-4" }];
    mockUserPreferences = {
      theme: "default",
      use_gradient: true,
      language: "English",
      sub_language: "GB",
    };
  });

  afterEach(() => {
    cleanup();
  });

  it("renders the chatbot app", async () => {
    renderChatbot();
    await screen.findByText("Existing Chat");
    expect(screen.queryByText("How can I help you?")).not.toBeNull();
  });

  it("renders delete chat button and deletes chat from sidebar", async () => {
    renderChatbot();
    await screen.findByText("Existing Chat");
    const deleteButton = screen.getByRole("button", { name: "Delete chat" });
    expect(deleteButton).toBeDefined();
    fireEvent.click(deleteButton);
    await waitFor(() => {
      expect(screen.queryByText("Existing Chat")).toBeNull();
    });
  });

  it("creates a new chat and sends a message", async () => {
    renderChatbot();

    // Create a new chat instead of relying on the mocked initial list
    const newChatButton = await screen.findByRole("button", {
      name: "New Chat",
    });
    fireEvent.click(newChatButton);

    // Verify input is now visible
    const input = await screen.findByPlaceholderText(
      "Type a message...",
      {},
      { timeout: 5000 },
    );
    fireEvent.change(input, { target: { value: "Hi" } });

    // Use click on Send button
    const sendButton = screen.getByLabelText("Send message");
    fireEvent.click(sendButton);

    // Verify message sent and received
    await screen.findByText("Hi", {}, { timeout: 10000 });
    await screen.findByText("Hello from AI", {}, { timeout: 20000 });
  }, 30000);

  it("displays queue status when receiving queue_info on horde default model", async () => {
    mockUserPreferences = {
      ...mockUserPreferences,
      last_provider: "horde",
      last_model_id: "Smart",
    };
    mockUserModels = [{ provider: "horde", model_id: "Smart" }];
    const originalFetch = global.fetch;
    try {
      global.fetch = vi.fn((url, options: any) => {
        const urlStr = String(url || "");
        if (urlStr === "/api/ai/proxy" || urlStr.includes("pollinations.ai")) {
          if (options?.body && options.body.includes('"stream":false')) {
            return Promise.resolve({
              ok: true,
              json: () =>
                Promise.resolve({
                  choices: [{ message: { content: "Mock Title" } }],
                }),
            });
          }
          const stream = new ReadableStream({
            async start(controller) {
              controller.enqueue(
                new TextEncoder().encode(
                  'data: {"choices":[{"delta":{}}],"queue_info":{"position":2,"eta":75,"workers":5,"totalInQueue":12}}\n',
                ),
              );
              await new Promise((resolve) => setTimeout(resolve, 50));
              controller.enqueue(
                new TextEncoder().encode(
                  'data: {"choices":[{"delta":{"content":"Hi from queue"}}]}\n',
                ),
              );
              controller.enqueue(new TextEncoder().encode("data: [DONE]\n"));
              controller.close();
            },
          });
          return Promise.resolve({
            ok: true,
            body: stream,
            headers: { get: () => null },
          });
        }
        return defaultFetchHandler(url, options);
      }) as any;

      renderChatbot();

      const newChatButton = await screen.findByRole("button", {
        name: "New Chat",
      });
      fireEvent.click(newChatButton);

      const input = await screen.findByPlaceholderText("Type a message...");
      fireEvent.change(input, { target: { value: "Hello Queue" } });

      const sendButton = screen.getByLabelText("Send message");
      fireEvent.click(sendButton);

      await screen.findByText(
        /Queue Position: 2 \| ETA: 1m 15s \| Workers: 5 \| People in Queue: 12/,
        {},
        { timeout: 10000 },
      );

      await screen.findByText("Hi from queue", {}, { timeout: 10000 });
    } finally {
      global.fetch = originalFetch;
    }
  }, 30000);

  it("handles Anthropic streaming tool call correctly", async () => {
    mockUserPreferences = {
      theme: "default",
      use_gradient: true,
      language: "English",
      sub_language: "GB",
      last_model_id: "claude-3-5-sonnet-20241022",
      last_provider: "anthropic",
    };
    mockUserModels = [
      { provider: "anthropic", model_id: "claude-3-5-sonnet-20241022" },
    ];

    const originalFetch = global.fetch;
    try {
      global.fetch = vi.fn((url, options: any) => {
        const urlStr = String(url || "");
        if (urlStr === "/api/ai/proxy" || urlStr.includes("pollinations.ai")) {
          if (options?.body && options.body.includes('"stream":false')) {
            return Promise.resolve({
              ok: true,
              json: () =>
                Promise.resolve({
                  content: [{ type: "text", text: "Weather Chat" }],
                }),
            });
          }
          const stream = new ReadableStream({
            async start(controller) {
              const events = [
                'data: {"type":"message_start","message":{"id":"msg_1","type":"message","role":"assistant","content":[],"model":"claude-3-5-sonnet-20241022"}}\n',
                'data: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"toolu_1","name":"get_weather","input":{}}}\n',
                'data: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\\"location\\":"}}\n',
                'data: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":" \\"San Francisco\\"}"}}\n',
                'data: {"type":"content_block_stop","index":0}\n',
                'data: {"type":"message_delta","delta":{"stop_reason":"tool_use"}}\n',
                'data: {"type":"message_stop"}\n',
                "data: [DONE]\n",
              ];
              for (const ev of events) {
                controller.enqueue(new TextEncoder().encode(ev));
              }
              controller.close();
            },
          });
          return Promise.resolve({
            ok: true,
            body: stream,
            headers: { get: () => null },
          });
        }
        return defaultFetchHandler(url, options);
      }) as any;

      renderChatbot();

      const newChatButton = await screen.findByRole("button", {
        name: "New Chat",
      });
      fireEvent.click(newChatButton);

      const input = await screen.findByPlaceholderText("Type a message...");
      fireEvent.change(input, { target: { value: "What is the weather?" } });

      const sendButton = screen.getByLabelText("Send message");
      fireEvent.click(sendButton);

      await screen.findByText(
        /Using Tool: get_weather/,
        {},
        { timeout: 10000 },
      );
      await screen.findByText(/San Francisco/, {}, { timeout: 10000 });
    } finally {
      global.fetch = originalFetch;
    }
  }, 30000);

  it("handles multiple Anthropic tool calls in a single response", async () => {
    mockUserPreferences = {
      theme: "default",
      use_gradient: true,
      language: "English",
      sub_language: "GB",
      last_model_id: "claude-3-5-sonnet-20241022",
      last_provider: "anthropic",
    };
    mockUserModels = [
      { provider: "anthropic", model_id: "claude-3-5-sonnet-20241022" },
    ];

    const originalFetch = global.fetch;
    try {
      global.fetch = vi.fn((url, options: any) => {
        const urlStr = String(url || "");
        if (urlStr === "/api/ai/proxy" || urlStr.includes("pollinations.ai")) {
          if (options?.body && options.body.includes('"stream":false')) {
            return Promise.resolve({
              ok: true,
              json: () =>
                Promise.resolve({
                  content: [{ type: "text", text: "Multi Tool Chat" }],
                }),
            });
          }
          const stream = new ReadableStream({
            async start(controller) {
              const events = [
                'data: {"type":"message_start","message":{"id":"msg_1","type":"message","role":"assistant","content":[],"model":"claude-3-5-sonnet-20241022"}}\n',
                'data: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"toolu_1","name":"tool_first","input":{}}}\n',
                'data: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\\"step\\": 1}"}}\n',
                'data: {"type":"content_block_stop","index":0}\n',
                'data: {"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"toolu_2","name":"tool_second","input":{}}}\n',
                'data: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\\"step\\": 2}"}}\n',
                'data: {"type":"content_block_stop","index":1}\n',
                'data: {"type":"message_delta","delta":{"stop_reason":"tool_use"}}\n',
                'data: {"type":"message_stop"}\n',
                "data: [DONE]\n",
              ];
              for (const ev of events) {
                controller.enqueue(new TextEncoder().encode(ev));
              }
              controller.close();
            },
          });
          return Promise.resolve({
            ok: true,
            body: stream,
            headers: { get: () => null },
          });
        }
        return defaultFetchHandler(url, options);
      }) as any;

      renderChatbot();

      const newChatButton = await screen.findByRole("button", {
        name: "New Chat",
      });
      fireEvent.click(newChatButton);

      const input = await screen.findByPlaceholderText("Type a message...");
      fireEvent.change(input, { target: { value: "Execute both tools" } });

      const sendButton = screen.getByLabelText("Send message");
      fireEvent.click(sendButton);

      await screen.findByText(/Using Tool: tool_first/, {}, { timeout: 10000 });
      await screen.findByText(
        /Using Tool: tool_second/,
        {},
        { timeout: 10000 },
      );
    } finally {
      global.fetch = originalFetch;
    }
  }, 30000);

  it("handles Anthropic tool calls with empty arguments", async () => {
    mockUserPreferences = {
      theme: "default",
      use_gradient: true,
      language: "English",
      sub_language: "GB",
      last_model_id: "claude-3-5-sonnet-20241022",
      last_provider: "anthropic",
    };
    mockUserModels = [
      { provider: "anthropic", model_id: "claude-3-5-sonnet-20241022" },
    ];

    const originalFetch = global.fetch;
    try {
      global.fetch = vi.fn((url, options: any) => {
        const urlStr = String(url || "");
        if (urlStr === "/api/ai/proxy" || urlStr.includes("pollinations.ai")) {
          if (options?.body && options.body.includes('"stream":false')) {
            return Promise.resolve({
              ok: true,
              json: () =>
                Promise.resolve({
                  content: [{ type: "text", text: "Empty Args Chat" }],
                }),
            });
          }
          const stream = new ReadableStream({
            async start(controller) {
              const events = [
                'data: {"type":"message_start","message":{"id":"msg_1","type":"message","role":"assistant","content":[],"model":"claude-3-5-sonnet-20241022"}}\n',
                'data: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"toolu_1","name":"get_time","input":{}}}\n',
                'data: {"type":"content_block_stop","index":0}\n',
                'data: {"type":"message_delta","delta":{"stop_reason":"tool_use"}}\n',
                'data: {"type":"message_stop"}\n',
                "data: [DONE]\n",
              ];
              for (const ev of events) {
                controller.enqueue(new TextEncoder().encode(ev));
              }
              controller.close();
            },
          });
          return Promise.resolve({
            ok: true,
            body: stream,
            headers: { get: () => null },
          });
        }
        return defaultFetchHandler(url, options);
      }) as any;

      renderChatbot();

      const newChatButton = await screen.findByRole("button", {
        name: "New Chat",
      });
      fireEvent.click(newChatButton);

      const input = await screen.findByPlaceholderText("Type a message...");
      fireEvent.change(input, { target: { value: "Get the current time" } });

      const sendButton = screen.getByLabelText("Send message");
      fireEvent.click(sendButton);

      await screen.findByText(/Using Tool: get_time/, {}, { timeout: 10000 });
    } finally {
      global.fetch = originalFetch;
    }
  }, 30000);

  it("renders reasoning toggle in options dropdown and reasoning process in chat message", async () => {
    renderChatbot();

    const newChatButton = await screen.findByRole("button", {
      name: "New Chat",
    });
    fireEvent.click(newChatButton);

    const toggleOptionsButton = await screen.findByTitle("Toggle Options");
    fireEvent.click(toggleOptionsButton);

    const reasoningToggle = await screen.findByText("Reasoning Process");
    expect(reasoningToggle).toBeDefined();
    expect(
      screen.getByText("Uses the model's built-in reasoning"),
    ).toBeDefined();
  });

  it("displays Searched The Web and does not count as reasoning when only web search is enabled", async () => {
    renderChatbot();

    const newChatButton = await screen.findByRole("button", {
      name: "New Chat",
    });
    fireEvent.click(newChatButton);

    // Open options and enable web search
    const toggleOptionsButton = await screen.findByTitle("Toggle Options");
    fireEvent.click(toggleOptionsButton);

    const webSearchToggle = await screen.findByText("Web Search");
    fireEvent.click(webSearchToggle);

    // Send a message with web search enabled
    const input = await screen.findByPlaceholderText("Type a message...");
    fireEvent.change(input, { target: { value: "Search for latest news" } });

    const sendButton = screen.getByLabelText("Send message");
    fireEvent.click(sendButton);

    // Check that 'Searched The Web' is rendered with no reasoning block, and the selected model output is rendered
    await screen.findByText("Searched The Web", {}, { timeout: 15000 });
    await screen.findByText("Hello from AI", {}, { timeout: 15000 });
    expect(document.querySelector(".reasoning-block")).toBeNull();
  }, 30000);

  it("uses native reasoning on the final synthesis after web search when both are enabled", async () => {
    const callOrder: string[] = [];
    const originalFetch = global.fetch;

    try {
      global.fetch = vi.fn((url: string, options: any) => {
        const urlStr = String(url || "");
        if (urlStr === "/api/ai/proxy" || urlStr.includes("pollinations.ai")) {
          const bodyStr = options?.body || "";
          if (bodyStr.includes('"stream":false')) {
            return Promise.resolve({
              ok: true,
              json: () =>
                Promise.resolve({
                  choices: [{ message: { content: "Mock Title" } }],
                }),
            });
          }

          const bodyJson = JSON.parse(bodyStr || "{}");
          if (bodyStr.includes("Formulate a targeted web search query")) {
            callOrder.push("plan_search");
            expect(bodyJson.reasoning).toBe("off");
            const stream = new ReadableStream({
              start(controller) {
                controller.enqueue(
                  new TextEncoder().encode(
                    'data: {"choices":[{"delta":{"content":"{\\"query\\":\\"latest updates\\",\\"responseFormat\\":\\"summary\\"}"}}]}\n',
                  ),
                );
                controller.enqueue(new TextEncoder().encode("data: [DONE]\n"));
                controller.close();
              },
            });
            return Promise.resolve({
              ok: true,
              body: stream,
              headers: { get: () => null },
            });
          }

          if (bodyStr.includes("Web Search Findings")) {
            callOrder.push("final_synthesis");
            expect(bodyJson.reasoning).toBe("on");
            expect(bodyStr).not.toContain("Output your internal reasoning");
            expect(bodyStr).not.toContain("output the final response yet");
            const stream = new ReadableStream({
              start(controller) {
                controller.enqueue(
                  new TextEncoder().encode(
                    'data: {"choices":[{"delta":{"reasoning_content":"Considered the search findings."}}]}\n',
                  ),
                );
                controller.enqueue(
                  new TextEncoder().encode(
                    'data: {"choices":[{"delta":{"content":"Final response synthesized from search."}}]}\n',
                  ),
                );
                controller.enqueue(new TextEncoder().encode("data: [DONE]\n"));
                controller.close();
              },
            });
            return Promise.resolve({
              ok: true,
              body: stream,
              headers: { get: () => null },
            });
          }

          const stream = new ReadableStream({
            start(controller) {
              controller.enqueue(
                new TextEncoder().encode(
                  'data: {"choices":[{"delta":{"content":"Generic AI message"}}]}\n',
                ),
              );
              controller.enqueue(new TextEncoder().encode("data: [DONE]\n"));
              controller.close();
            },
          });
          return Promise.resolve({
            ok: true,
            body: stream,
            headers: { get: () => null },
          });
        }

        if (url === "/api/ai/agent-search") {
          callOrder.push("agent_search");
          const bodyJson = JSON.parse((options?.body as string) || "{}");
          expect(bodyJson.researchModel).toBeDefined();
          expect(bodyJson.researchProvider).toBeDefined();
          const stream = new ReadableStream({
            start(controller) {
              controller.enqueue(
                new TextEncoder().encode(
                  'data: {"type":"delta","content":"Raw web search results about updates"}\n',
                ),
              );
              controller.enqueue(new TextEncoder().encode("data: [DONE]\n"));
              controller.close();
            },
          });
          return Promise.resolve({
            ok: true,
            body: stream,
            headers: { get: () => null },
          });
        }

        return defaultFetchHandler(url, options);
      }) as any;

      renderChatbot();

      const newChatButton = await screen.findByRole("button", {
        name: "New Chat",
      });
      fireEvent.click(newChatButton);

      // Open options dropdown
      const toggleOptionsButton = await screen.findByTitle("Toggle Options");
      fireEvent.click(toggleOptionsButton);

      // Enable Web Search
      const webSearchToggle = await screen.findByText("Web Search");
      fireEvent.click(webSearchToggle);

      // Enable Reasoning Process
      const reasoningToggle = await screen.findByText("Reasoning Process");
      fireEvent.click(reasoningToggle);

      // Send a message
      const input = await screen.findByPlaceholderText("Type a message...");
      fireEvent.change(input, { target: { value: "Tell me the news" } });

      const sendButton = screen.getByLabelText("Send message");
      fireEvent.click(sendButton);

      // Verify UI elements
      await screen.findByText("Searched The Web", {}, { timeout: 15000 });
      await waitFor(
        () => {
          expect(document.querySelector(".reasoning-block")).not.toBeNull();
        },
        { timeout: 15000 },
      );
      await screen.findByText(
        "Final response synthesized from search.",
        {},
        { timeout: 15000 },
      );

      // Verify execution call order: search planning -> agent search -> native final synthesis
      expect(callOrder).toEqual(["plan_search", "agent_search", "final_synthesis"]);
    } finally {
      global.fetch = originalFetch;
    }
  }, 30000);

  it("renders dedicated Copy Reasoning button and copies reasoning to clipboard", async () => {
    const originalFetch = global.fetch;
    try {
      global.fetch = vi.fn((url: string, options: any) => {
        const urlStr = String(url || "");
        if (urlStr === "/api/ai/proxy" || urlStr.includes("pollinations.ai")) {
          const bodyStr = options?.body || "";
          if (bodyStr.includes('"stream":false')) {
            return Promise.resolve({
              ok: true,
              json: () =>
                Promise.resolve({
                  choices: [{ message: { content: "Mock Title" } }],
                }),
            });
          }

          const bodyJson = JSON.parse(bodyStr || "{}");
          if (bodyJson.reasoning === "on") {
            expect(bodyStr).not.toContain("Output your internal reasoning");
            const stream = new ReadableStream({
              start(controller) {
                controller.enqueue(
                  new TextEncoder().encode(
                    'data: {"choices":[{"delta":{"reasoning_content":"Actual model reasoning."}}]}\n',
                  ),
                );
                controller.enqueue(
                  new TextEncoder().encode(
                    'data: {"choices":[{"delta":{"content":"Here is the final answer."}}]}\n',
                  ),
                );
                controller.enqueue(new TextEncoder().encode("data: [DONE]\n"));
                controller.close();
              },
            });
            return Promise.resolve({
              ok: true,
              body: stream,
              headers: { get: () => null },
            });
          }

          const stream = new ReadableStream({
            start(controller) {
              controller.enqueue(
                new TextEncoder().encode(
                  'data: {"choices":[{"delta":{"content":"Generic AI message"}}]}\n',
                ),
              );
              controller.enqueue(new TextEncoder().encode("data: [DONE]\n"));
              controller.close();
            },
          });
          return Promise.resolve({
            ok: true,
            body: stream,
            headers: { get: () => null },
          });
        }

        return defaultFetchHandler(url, options);
      }) as any;

      renderChatbot();

      const newChatButton = await screen.findByRole("button", {
        name: "New Chat",
      });
      fireEvent.click(newChatButton);

      // Open options dropdown
      const toggleOptionsButton = await screen.findByTitle("Toggle Options");
      fireEvent.click(toggleOptionsButton);

      // Enable Reasoning Process
      const reasoningToggle = await screen.findByText("Reasoning Process");
      fireEvent.click(reasoningToggle);

      // Send a message
      const input = await screen.findByPlaceholderText("Type a message...");
      fireEvent.change(input, { target: { value: "Solve this problem" } });

      const sendButton = screen.getByLabelText("Send message");
      fireEvent.click(sendButton);

      // Verify reasoning block appears
      await waitFor(
        () => {
          expect(document.querySelector(".reasoning-block")).not.toBeNull();
        },
        { timeout: 15000 },
      );

      const copyReasoningBtn = await screen.findByRole("button", {
        name: "Copy Reasoning",
      });
      expect(copyReasoningBtn).toBeDefined();

      // Click Copy Reasoning button
      fireEvent.click(copyReasoningBtn);

      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
        "Actual model reasoning.",
      );

      // Check button text updates to Copied
      await screen.findByText("Copied");
    } finally {
      global.fetch = originalFetch;
    }
  }, 30000);

  it("renders server-driven free models in the model dropdown and allows selecting them", async () => {
    renderChatbot();

    // Open model dropdown
    const modelDropdownButton = await screen.findByTestId(
      "chatbot-model-dropdown-btn",
    );
    fireEvent.click(modelDropdownButton);

    // Verify "Free Models" header is visible
    await screen.findByText("Free Models");
    expect((await screen.findAllByText("Best")).length).toBeGreaterThan(0);
    expect(
      (await screen.findAllByText(/deepseek\/deepseek-v4\.1-flash-1214/)).length,
    ).toBeGreaterThan(0);
    expect((await screen.findAllByText("Frontier")).length).toBeGreaterThan(0);
    expect((await screen.findAllByText("Alt Frontier")).length).toBeGreaterThan(0);
    expect((await screen.findAllByText("Sub-Frontier")).length).toBeGreaterThan(0);

    // Standard and Paid model sections are removed
    expect(screen.queryByText("Standard Models")).toBeNull();
    expect(screen.queryByText("Paid Models")).toBeNull();
    expect(screen.queryByText("Horde Model")).toBeNull();

    // Select Sub-Frontier model
    const subFrontierOptions = await screen.findAllByText("Sub-Frontier");
    fireEvent.click(subFrontierOptions[0]);

    // Verify the selected model is updated on the dropdown button
    await waitFor(() => {
      expect(
        screen.getByTestId("chatbot-model-dropdown-btn").textContent,
      ).toContain("Sub-Frontier");
    });
  });

  it("injects character stats into system instructions when character with stats is selected", async () => {
    const originalFetch = global.fetch;
    const sentApiRequests: any[] = [];

    const mockCharWithStats = {
      id: "char-with-stats-1",
      user_id: "test-user",
      name: "Eldrin",
      display_name: "Eldrin the Mage",
      short_description: "A scholar of the arcane",
      appearance: "Blue robes",
      personality: "Wise and patient",
      backstory: "Studied at the academy",
      stats_enabled: true,
      stats: {
        str: 8,
        dex: 14,
        con: 12,
        int: 20,
        wis: 16,
        cha: 10,
      },
    };

    global.fetch = vi.fn((url: any, options: any) => {
      const urlStr = typeof url === "string" ? url : url.toString();
      if (urlStr.includes("/api/ai/proxy") || urlStr.includes("pollinations.ai")) {
        if (options?.body && options.body.includes('"stream":false')) {
          return Promise.resolve({
            ok: true,
            json: () =>
              Promise.resolve({
                choices: [
                  {
                    message: {
                      content: "Title",
                    },
                  },
                ],
              }),
          });
        }
        const parsedBody = JSON.parse(options?.body || "{}");
        sentApiRequests.push(parsedBody);
        const stream = new ReadableStream({
          start(controller) {
            controller.enqueue(
              new TextEncoder().encode(
                'data: {"choices":[{"delta":{"content":"Greetings traveler."}}]}\n',
              ),
            );
            controller.enqueue(new TextEncoder().encode("data: [DONE]\n"));
            controller.close();
          },
        });
        return Promise.resolve({
          ok: true,
          body: stream,
          headers: { get: () => null },
        });
      }
      return defaultFetchHandler(url, options);
    }) as any;

    mockCharacters = [mockCharWithStats];

    try {
      renderChatbot();

      const newChatButton = await screen.findByRole("button", {
        name: "New Chat",
      });
      fireEvent.click(newChatButton);

      // Open options dropdown
      const toggleOptionsButton = await screen.findByTitle("Toggle Options");
      fireEvent.click(toggleOptionsButton);

      // Find LLM Character option (second character dropdown is LLM Character)
      const charOptions = await screen.findAllByRole("option", {
        name: "Eldrin the Mage",
      });
      expect(charOptions.length).toBeGreaterThan(0);
      const llmCharSelect = (charOptions[1] || charOptions[0])
        .parentElement as HTMLSelectElement;
      fireEvent.change(llmCharSelect, {
        target: { value: "char-with-stats-1" },
      });

      // Send a message
      const input = await screen.findByPlaceholderText("Type a message...");
      fireEvent.change(input, { target: { value: "Hello Eldrin!" } });

      const sendButton = screen.getByLabelText("Send message");
      fireEvent.click(sendButton);

      await waitFor(() => {
        expect(sentApiRequests.length).toBeGreaterThan(0);
        const requestWithSystem = sentApiRequests.find((req) =>
          req.messages?.some((m: any) => m.role === "system"),
        );
        expect(requestWithSystem).toBeDefined();
        const systemMessage = requestWithSystem.messages.find(
          (m: any) => m.role === "system",
        );
        expect(systemMessage).toBeDefined();
        expect(systemMessage.content).toContain("Attributes / Stats:");
        expect(systemMessage.content).toContain("- Strength (STR): 8");
        expect(systemMessage.content).toContain("- Dexterity (DEX): 14");
        expect(systemMessage.content).toContain("- Constitution (CON): 12");
        expect(systemMessage.content).toContain("- Intelligence (INT): 20");
        expect(systemMessage.content).toContain("- Wisdom (WIS): 16");
        expect(systemMessage.content).toContain("- Charisma (CHA): 10");
      });
    } finally {
      mockCharacters = [];
      global.fetch = originalFetch;
    }
  });

  it("does not inject the website knowledge default prompt and opts out of the server injection", async () => {
    const originalFetch = global.fetch;
    const sentApiRequests: any[] = [];

    global.fetch = vi.fn((url: any, options: any) => {
      const urlStr = typeof url === "string" ? url : url.toString();
      if (urlStr.includes("/api/ai/proxy") || urlStr.includes("pollinations.ai")) {
        if (options?.body && options.body.includes('"stream":false')) {
          return Promise.resolve({
            ok: true,
            json: () =>
              Promise.resolve({
                choices: [{ message: { content: "Website Info Chat" } }],
              }),
          });
        }
        const parsedBody = JSON.parse(options?.body || "{}");
        sentApiRequests.push(parsedBody);
        const stream = new ReadableStream({
          start(controller) {
            controller.enqueue(
              new TextEncoder().encode(
                'data: {"choices":[{"delta":{"content":"Oxygen Low\'s Software features..."}}]}\n',
              ),
            );
            controller.enqueue(new TextEncoder().encode("data: [DONE]\n"));
            controller.close();
          },
        });
        return Promise.resolve({
          ok: true,
          body: stream,
          headers: { get: () => null },
        });
      }
      return defaultFetchHandler(url, options);
    }) as any;

    try {
      renderChatbot();

      const newChatButton = await screen.findByRole("button", {
        name: "New Chat",
      });
      fireEvent.click(newChatButton);

      const input = await screen.findByPlaceholderText("Type a message...");
      fireEvent.change(input, {
        target: { value: "What can I do on OxygenLow.com?" },
      });

      const sendButton = screen.getByLabelText("Send message");
      fireEvent.click(sendButton);

      await waitFor(() => {
        expect(sentApiRequests.length).toBeGreaterThan(0);
        const reqWithSys = sentApiRequests.find((req) =>
          req.messages?.some((m: any) => m.role === "system"),
        );
        expect(reqWithSys).toBeDefined();
        // The chatbot opts out of the server-side default prompt injection.
        expect(reqWithSys.skipWebsiteKnowledge).toBe(true);
        const sysContents = reqWithSys.messages
          .filter((m: any) => m.role === "system")
          .map((m: any) => m.content)
          .join("\n");
        expect(sysContents).not.toContain("Oxygen Low's Software");
        expect(sysContents).not.toContain("/apps/chatbot");
        // The date + markdown guidance is still injected.
        expect(sysContents).toContain("Current Date:");
      });
    } finally {
      global.fetch = originalFetch;
    }
  });

  it("displays localized error when proxy returns Provider not configured", async () => {
    mockUserPreferences = {
      ...mockUserPreferences,
      last_provider: "openai",
      last_model_id: "gpt-4",
    };
    mockUserModels = [{ provider: "openai", model_id: "gpt-4" }];
    const originalFetch = global.fetch;
    const toastSpy = vi.spyOn(toast, "error");
    try {
      (global as any).fetch = vi.fn((url: any, options: any) => {
        const urlStr = typeof url === "string" ? url : url.toString();
        if (urlStr.includes("pollinations.ai") || urlStr.includes("/api/ai/proxy")) {
          return Promise.resolve({
            ok: false,
            status: 400,
            headers: {
              get: (header: string) =>
                header.toLowerCase() === "content-type"
                  ? "application/json"
                  : null,
            },
            json: () => Promise.resolve({ error: { message: "Provider not configured" } }),
          } as unknown as Response);
        }
        return defaultFetchHandler(url, options);
      });

      renderChatbot();

      const newChatButton = await screen.findByRole("button", {
        name: "New Chat",
      });
      fireEvent.click(newChatButton);

      const input = await screen.findByPlaceholderText("Type a message...");
      fireEvent.change(input, {
        target: { value: "Hello" },
      });

      const sendButton = screen.getByLabelText("Send message");
      fireEvent.click(sendButton);

      await waitFor(() => {
        expect(toastSpy).toHaveBeenCalledWith("Provider not configured");
      });

      // The failed turn is kept as an assistant message containing the exact
      // error, so it can be copied/retried without starting a new chat.
      await waitFor(() => {
        expect(
          insertedMessages.some(
            (m) =>
              m.role === "assistant" && m.content === "Provider not configured",
          ),
        ).toBe(true);
      });
      const assistantContent = document.querySelector(".ai-message-content");
      expect(assistantContent?.textContent).toContain("Provider not configured");
    } finally {
      global.fetch = originalFetch;
      toastSpy.mockRestore();
    }
  });

  it("handles Pollinations HTTP 429 by falling back to the free model and showing model name in notification & banner", async () => {
    mockUserPreferences = {
      theme: "default",
      use_gradient: true,
      language: "English",
      sub_language: "GB",
      last_provider: "pollinations",
      last_model_id: "openai/gpt-6-luna",
    };
    mockUserModels = [];
    mockChats = [];
    const originalFetch = global.fetch;
    const toastWarnSpy = vi.spyOn(toast, "warning");
    const freeFallbackModel =
      "community/YoannDev90/vercel-nemotron-3.5-lightning:free";
    let freeFallbackCalled = false;

    try {
      global.fetch = vi.fn((url: any, options: any) => {
        const urlStr = String(url || "");
        if (urlStr.includes("/api/ai/free-usage")) {
          return defaultFetchHandler(url, options);
        }
        if (urlStr.includes("/api/ai/horde-status")) {
          return defaultFetchHandler(url, options);
        }

        // Proxy call for the original model returns 429
        if (urlStr.includes("/api/ai/proxy")) {
          const bodyJson = JSON.parse(options?.body || "{}");
          if (
            bodyJson.provider === "pollinations" &&
            bodyJson.model !== freeFallbackModel
          ) {
            return Promise.resolve({
              ok: false,
              status: 429,
              statusText: "Too Many Requests",
              headers: new Headers({ "content-type": "application/json" }),
              json: async () => ({ error: "Too many requests" }),
            });
          }
          if (
            bodyJson.provider === "pollinations" &&
            bodyJson.model === freeFallbackModel &&
            bodyJson.category === "free"
          ) {
            freeFallbackCalled = true;
          }
          if (bodyJson.stream === false) {
            return Promise.resolve({
              ok: true,
              json: () =>
                Promise.resolve({
                  choices: [{ message: { content: "Fallback Title" } }],
                }),
            });
          }

          const stream = new ReadableStream({
            start(controller) {
              controller.enqueue(
                new TextEncoder().encode(
                  'data: {"choices":[{"delta":{"content":"Response from free model fallback."}}]}\n',
                ),
              );
              controller.enqueue(new TextEncoder().encode("data: [DONE]\n"));
              controller.close();
            },
          });

          return Promise.resolve({
            ok: true,
            body: stream,
            headers: { get: () => null },
          });
        }

        return defaultFetchHandler(url, options);
      }) as any;

      renderChatbot();

      // Select a non-free-fallback model so the 429 triggers the free-model fallback.
      const modelDropdownBtn = await screen.findByTestId(
        "chatbot-model-dropdown-btn",
      );
      fireEvent.click(modelDropdownBtn);
      const frontierOption = await screen.findByText("Frontier");
      fireEvent.click(frontierOption);

      const newChatButton = await screen.findByRole("button", {
        name: "New Chat",
      });
      fireEvent.click(newChatButton);

      const input = await screen.findByPlaceholderText("Type a message...");
      fireEvent.change(input, {
        target: { value: "Testing fallback mechanism" },
      });

      const sendButton = screen.getByLabelText("Send message");
      fireEvent.click(sendButton);

      // Verify warning toast is shown with the free fallback model name
      await waitFor(() => {
        expect(toastWarnSpy).toHaveBeenCalledWith(
          expect.stringContaining(freeFallbackModel),
        );
      });

      // Verify free model fallback was called via Pollinations, not Horde
      expect(freeFallbackCalled).toBe(true);

      // Verify response and fallback notice banner in UI with actual model name
      await screen.findByText(
        "Response from free model fallback.",
        {},
        { timeout: 10000 },
      );
      await screen.findByText(
        /Generated via the free model/i,
        {},
        { timeout: 10000 },
      );
    } finally {
      global.fetch = originalFetch;
      toastWarnSpy.mockRestore();
    }
  });

  it("renders Speech to text button and toggles recording", async () => {
    renderChatbot();

    const micButtons = await screen.findAllByRole("button", {
      name: /Speech to text/i,
    });
    expect(micButtons.length).toBeGreaterThan(0);

    fireEvent.click(micButtons[0]);
  });

  it("allows using the chatbot without a Pollinations key and locks key-requiring models", async () => {
    mockKeys = [];
    localStorage.removeItem("oxygen_pollinations_api_key");
    localStorage.removeItem("pollinations_api_key");
    localStorage.removeItem("oxygen_api_keys");
    renderChatbot();

    // The Chatbot is reachable without configuring Pollinations.
    await screen.findByText("Existing Chat");
    expect(screen.queryByText("Pollinations AI Setup Required")).toBeNull();

    // Open the model dropdown: free models stay available while standard and
    // paid models are shown as locked until Pollinations is connected.
    const modelDropdownButton = await screen.findByTestId(
      "chatbot-model-dropdown-btn",
    );
    fireEvent.click(modelDropdownButton);

    await screen.findByText("Free Models");
    expect(screen.queryByText("Standard Models")).toBeNull();
    expect(screen.queryByText("Paid Models")).toBeNull();

    // Sending still works out of the box with the free/server models.
    const newChatButton = await screen.findByRole("button", {
      name: "New Chat",
    });
    fireEvent.click(newChatButton);

    const input = await screen.findByPlaceholderText("Type a message...");
    fireEvent.change(input, { target: { value: "Hi without a key" } });
    fireEvent.click(screen.getByLabelText("Send message"));

    await screen.findByText("Hello from AI", {}, { timeout: 10000 });
  });

  it("renders read aloud button next to regenerate on assistant message and triggers speech", async () => {
    renderChatbot();

    const newChatButton = await screen.findByRole("button", {
      name: "New Chat",
    });
    fireEvent.click(newChatButton);

    const input = await screen.findByPlaceholderText("Type a message...");
    fireEvent.change(input, { target: { value: "Hello assistant" } });

    const sendButton = screen.getByLabelText("Send message");
    fireEvent.click(sendButton);

    await screen.findByText("Hello from AI", {}, { timeout: 10000 });

    const readAloudButtons = await screen.findAllByRole("button", {
      name: /Read aloud/i,
    });
    expect(readAloudButtons.length).toBeGreaterThan(0);

    const regenerateButton = screen.getByTitle("Regenerate");
    expect(regenerateButton).toBeDefined();

    // The assistant read aloud button should be a sibling in the same action row
    const assistantReadAloud = readAloudButtons[readAloudButtons.length - 1];
    expect(assistantReadAloud.parentElement).toBe(regenerateButton.parentElement);

    fireEvent.click(assistantReadAloud);
  });

  it("handles mobile touch, resize, orientation and visibility events for interactive background", async () => {
    renderChatbot();

    // Verify touch events trigger without errors
    fireEvent.touchStart(document, {
      touches: [{ clientX: 180, clientY: 300 }],
    });
    fireEvent.touchMove(document, {
      touches: [{ clientX: 200, clientY: 350 }],
    });
    fireEvent.touchEnd(document);
    fireEvent.touchCancel(document);

    // Verify window resize and orientation
    fireEvent(window, new Event("resize"));
    fireEvent(
      window,
      new CustomEvent("deviceorientation", {
        detail: { gamma: 10, beta: 50 },
      } as any),
    );

    // Verify visibility change
    Object.defineProperty(document, "hidden", {
      configurable: true,
      get: () => true,
    });
    fireEvent(document, new Event("visibilitychange"));

    Object.defineProperty(document, "hidden", {
      configurable: true,
      get: () => false,
    });
    fireEvent(document, new Event("visibilitychange"));
  });

  it("allows selecting Frontier which routes via Pollinations", async () => {
    mockUserPreferences = {
      theme: "default",
      use_gradient: true,
      language: "English",
      sub_language: "GB",
      last_provider: "pollinations",
      last_model_id: "openai/gpt-6-luna",
    };
    mockUserModels = [];
    mockChats = [];

    let capturedProvider = "";
    let capturedModel = "";
    const originalFetch = global.fetch;

    try {
      global.fetch = vi.fn((url: any, options: any) => {
        const urlStr = String(url || "");
        if (
          urlStr.includes("/api/ai/free-usage") ||
          urlStr.includes("/api/ai/horde-status")
        ) {
          return defaultFetchHandler(url, options);
        }
        if (urlStr.includes("/api/ai/proxy")) {
          const bodyJson = JSON.parse(options?.body || "{}");
          capturedProvider = bodyJson.provider;
          capturedModel = bodyJson.model;
          return Promise.resolve({
            ok: true,
            status: 200,
            headers: new Headers({ "content-type": "text/event-stream" }),
            body: {
              getReader() {
                let sent = false;
                const encoder = new TextEncoder();
                return {
                  read() {
                    if (!sent) {
                      sent = true;
                      return Promise.resolve({
                        done: false,
                        value: encoder.encode('data: {"choices":[{"delta":{"content":"Response from Frontier."}}]}\n\ndata: [DONE]\n\n'),
                      });
                    }
                    return Promise.resolve({ done: true, value: undefined });
                  },
                };
              },
            },
          } as unknown as Response);
        }
        return defaultFetchHandler(url, options);
      }) as any;

      renderChatbot();

      // Open model dropdown
      const modelDropdownButton = await screen.findByTestId(
        "chatbot-model-dropdown-btn",
      );
      fireEvent.click(modelDropdownButton);

      // Verify "Frontier" button is visible and click it
      const frontierBtn = await screen.findByText("Frontier");
      fireEvent.click(frontierBtn);

      // Send a message
      const input = await screen.findByPlaceholderText("Type a message...");
      fireEvent.change(input, { target: { value: "Hello Frontier" } });

      const sendBtn = screen.getByLabelText("Send message");
      fireEvent.click(sendBtn);

      // Verify captured provider and model were Pollinations and claude-opus-5.6
      await waitFor(() => {
        expect(capturedProvider).toBe("pollinations");
        expect(capturedModel).toBe("anthropic/claude-opus-5.6");
      });

      await screen.findByText("Response from Frontier.");
    } finally {
      global.fetch = originalFetch;
    }
  });

  it("shows a friendly busy message for the Free model when Pollinations rate limits", async () => {
    const toastSpy = vi.spyOn(toast, "error");
    const originalFetch = global.fetch;
    try {
      global.fetch = vi.fn().mockImplementation((url, options) => {
        const urlStr = String(url);
        if (urlStr.includes("/api/ai/proxy")) {
          return Promise.resolve({
            ok: false,
            status: 429,
            headers: new Headers({ "content-type": "application/json" }),
            json: async () => ({
              error: { message: "Too many requests. 8 rpm limit exceeded." },
            }),
          } as unknown as Response);
        }
        return originalFetch(url, options);
      }) as any;

      renderChatbot();

      const modelDropdownButton = await screen.findByTestId("chatbot-model-dropdown-btn");
      fireEvent.click(modelDropdownButton);

      const freeModelOptions = await screen.findAllByText("Free");
      const freeModelText = freeModelOptions.find((el) =>
        el.closest('button'),
      );
      expect(freeModelText).toBeDefined();
      fireEvent.click(freeModelText!);

      const input = await screen.findByPlaceholderText("Type a message...");
      fireEvent.change(input, { target: { value: "Hello free model" } });

      fireEvent.click(screen.getByLabelText("Send message"));

      await waitFor(() => {
        expect(toastSpy).toHaveBeenCalledWith(
          "Too many users are using this model, please wait then try again.",
        );
      });
    } finally {
      global.fetch = originalFetch;
      toastSpy.mockRestore();
    }
  });

  it("supports Refine modes: locks the mode after the first message, forces reasoning, hides the options + button, and updates parsed ratings", async () => {
    const originalFetch = global.fetch;
    let finalPassCount = 0;
    try {
      global.fetch = vi.fn((url, options: any) => {
        const urlStr = String(url || "");
        if (urlStr === "/api/ai/proxy" || urlStr.includes("pollinations.ai")) {
          if (options?.body && options.body.includes('"stream":false')) {
            return Promise.resolve({
              ok: true,
              json: () =>
                Promise.resolve({
                  choices: [{ message: { content: "Mock Title" } }],
                }),
            });
          }
          const bodyJson = JSON.parse(String(options?.body || "{}"));
          expect(bodyJson.reasoning).toBe("on");
          expect(String(options?.body || "")).not.toContain(
            "My internal reasoning:",
          );
          finalPassCount++;
          const payload =
            finalPassCount === 1
              ? '{"performance":72,"security":40,"users":55,"profit":null}'
              : '{"performance":80,"security":45,"users":60,"profit":30}';
          const text = `Here is a refined idea.\n\n<!--RATINGS:${payload}-->`;
          const stream = new ReadableStream({
            start(controller) {
              controller.enqueue(
                new TextEncoder().encode(
                  'data: {"choices":[{"delta":{"reasoning_content":"Native refine reasoning."}}]}\n',
                ),
              );
              controller.enqueue(
                new TextEncoder().encode(
                  `data: {"choices":[{"delta":{"content":${JSON.stringify(
                    text,
                  )}}}]}\n`,
                ),
              );
              controller.enqueue(new TextEncoder().encode("data: [DONE]\n"));
              controller.close();
            },
          });
          return Promise.resolve({
            ok: true,
            body: stream,
            headers: { get: () => null },
          });
        }
        return defaultFetchHandler(url, options);
      }) as any;

      renderChatbot();

      fireEvent.click(
        await screen.findByRole("button", { name: "New Chat" }),
      );

      // Mode picker is shown before the chat starts.
      const refineAppButton = await screen.findByRole("button", {
        name: /Refine App/,
      });
      expect(
        screen.getByRole("button", { name: /Refine Game/ }),
      ).toBeDefined();

      fireEvent.click(refineAppButton);

      // Refine modes hide the round "+" options button.
      await waitFor(() => {
        expect(screen.queryByTitle("Toggle Options")).toBeNull();
      });

      const input = await screen.findByPlaceholderText("Type a message...");
      fireEvent.change(input, { target: { value: "Build a to-do app" } });
      fireEvent.click(screen.getByLabelText("Send message"));

      // The four app metrics render with the parsed values.
      await screen.findByText("Performance", {}, { timeout: 15000 });
      expect(screen.getByText("Security")).toBeDefined();
      expect(screen.getByText("Users")).toBeDefined();
      expect(screen.getByText("Profit")).toBeDefined();
      expect(screen.getByText("72")).toBeDefined();
      expect(screen.getAllByText("N/A").length).toBeGreaterThan(0);

      // The gauge is a ring (SVG) rather than a full-circle fill.
      expect(document.querySelector(".rating-gauge svg")).not.toBeNull();

      // The hidden ratings sentinel must never be rendered.
      expect(screen.queryByText(/RATINGS/)).toBeNull();

      // Second turn: the rings must update to the newest scores.
      fireEvent.change(input, { target: { value: "Add dark mode" } });
      fireEvent.click(screen.getByLabelText("Send message"));
      await screen.findByText("80", {}, { timeout: 15000 });
      expect(screen.getByText("45")).toBeDefined();
      expect(screen.getByText("60")).toBeDefined();
      expect(screen.getByText("30")).toBeDefined();
      expect(screen.queryByText("72")).toBeNull();

      // The mode picker is gone now the chat has started.
      await waitFor(() => {
        expect(
          screen.queryByRole("button", { name: /Refine Game/ }),
        ).toBeNull();
      });
    } finally {
      global.fetch = originalFetch;
    }
  }, 30000);

  it("uses native model reasoning when on without asking the model to reveal internal thoughts", async () => {
    const originalFetch = global.fetch;
    const answerBodies: any[] = [];

    try {
      global.fetch = vi.fn((url: any, options: any) => {
        const urlStr = String(url || "");
        if (urlStr === "/api/ai/proxy" || urlStr.includes("pollinations.ai")) {
          const bodyStr = String(options?.body || "");
          if (bodyStr.includes('"stream":false')) {
            return Promise.resolve({
              ok: true,
              json: () =>
                Promise.resolve({
                  choices: [{ message: { content: "Mock Title" } }],
                }),
            });
          }

          const parsed = JSON.parse(bodyStr || "{}");
          answerBodies.push(parsed);
          const stream = new ReadableStream({
            start(controller) {
              const encoder = new TextEncoder();
              controller.enqueue(
                encoder.encode(
                  'data: {"choices":[{"delta":{"reasoning_content":"Check the constraints first."}}]}\n\n',
                ),
              );
              controller.enqueue(
                encoder.encode(
                  'data: {"choices":[{"delta":{"content":"Final answer from native reasoning."}}]}\n\n',
                ),
              );
              controller.enqueue(encoder.encode("data: [DONE]\n\n"));
              controller.close();
            },
          });
          return Promise.resolve({
            ok: true,
            body: stream,
            headers: { get: () => null },
          });
        }
        return defaultFetchHandler(url, options);
      }) as any;

      renderChatbot();
      fireEvent.click(
        await screen.findByRole("button", { name: "New Chat" }),
      );

      // Select the "Best" free model (DeepSeek V4.1 Flash, native reasoning).
      const modelDropdownButton = await screen.findByTestId(
        "chatbot-model-dropdown-btn",
      );
      fireEvent.click(modelDropdownButton);
      const bestOptions = await screen.findAllByText("Best");
      fireEvent.click(bestOptions[0]);
      await waitFor(() => {
        expect(
          screen.getByTestId("chatbot-model-dropdown-btn").textContent,
        ).toContain("Best");
      });

      fireEvent.click(await screen.findByTitle("Toggle Options"));
      fireEvent.click(await screen.findByText("Reasoning Process"));

      const input = await screen.findByPlaceholderText("Type a message...");
      fireEvent.change(input, { target: { value: "Explain the tradeoffs" } });
      fireEvent.click(screen.getByLabelText("Send message"));

      await screen.findByText(
        "Final answer from native reasoning.",
        {},
        { timeout: 15000 },
      );
      await waitFor(() => {
        expect(document.querySelector(".reasoning-block")).not.toBeNull();
      });
      expect(answerBodies).toHaveLength(1);
      const body = answerBodies[0];
      expect(body.model).toBe("deepseek/deepseek-v4.1-flash-1214");
      expect(body.reasoning).toBe("on");
      const sentMessages = JSON.stringify(body.messages);
      expect(sentMessages).not.toContain("Output your internal reasoning");
      expect(sentMessages).not.toContain("think step-by-step");
      expect(sentMessages).not.toContain("My internal reasoning");

      const header = document.querySelector(
        ".reasoning-header",
      ) as HTMLElement | null;
      expect(header).not.toBeNull();
      fireEvent.click(header!);
      await screen.findByText("Check the constraints first.");
    } finally {
      global.fetch = originalFetch;
    }
  }, 30000);

  it("explicitly disables native reasoning when off and discards reasoning returned by the provider", async () => {
    const originalFetch = global.fetch;
    const answerBodies: any[] = [];

    try {
      global.fetch = vi.fn((url: any, options: any) => {
        const urlStr = String(url || "");
        if (urlStr === "/api/ai/proxy" || urlStr.includes("pollinations.ai")) {
          const bodyStr = String(options?.body || "");
          if (bodyStr.includes('"stream":false')) {
            return Promise.resolve({
              ok: true,
              json: () =>
                Promise.resolve({
                  choices: [{ message: { content: "Mock Title" } }],
                }),
            });
          }

          answerBodies.push(JSON.parse(bodyStr || "{}"));
          const stream = new ReadableStream({
            start(controller) {
              const encoder = new TextEncoder();
              // Simulate a provider that returns reasoning despite off; the
              // client must not display or store it.
              controller.enqueue(
                encoder.encode(
                  'data: {"choices":[{"delta":{"reasoning_content":"Should be hidden."}}]}\n\n',
                ),
              );
              controller.enqueue(
                encoder.encode(
                  'data: {"choices":[{"delta":{"content":"Answer without reasoning."}}]}\n\n',
                ),
              );
              controller.enqueue(encoder.encode("data: [DONE]\n\n"));
              controller.close();
            },
          });
          return Promise.resolve({
            ok: true,
            body: stream,
            headers: { get: () => null },
          });
        }
        return defaultFetchHandler(url, options);
      }) as any;

      renderChatbot();
      fireEvent.click(
        await screen.findByRole("button", { name: "New Chat" }),
      );

      const modelDropdownButton = await screen.findByTestId(
        "chatbot-model-dropdown-btn",
      );
      fireEvent.click(modelDropdownButton);
      const bestOptions = await screen.findAllByText("Best");
      fireEvent.click(bestOptions[0]);
      await waitFor(() => {
        expect(
          screen.getByTestId("chatbot-model-dropdown-btn").textContent,
        ).toContain("Best");
      });

      const input = await screen.findByPlaceholderText("Type a message...");
      fireEvent.change(input, { target: { value: "Answer briefly" } });
      fireEvent.click(screen.getByLabelText("Send message"));

      await screen.findByText(
        "Answer without reasoning.",
        {},
        { timeout: 15000 },
      );
      expect(answerBodies).toHaveLength(1);
      expect(answerBodies[0].reasoning).toBe("off");
      expect(document.querySelector(".reasoning-block")).toBeNull();
      expect(screen.queryByText("Should be hidden.")).toBeNull();
    } finally {
      global.fetch = originalFetch;
    }
  }, 30000);
});



