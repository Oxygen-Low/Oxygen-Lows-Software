/**
 * Security tests for RPC authorization bypass vulnerability
 * 
 * Pentest finding: Authenticated RPC arguments can override the effective user identity
 * 
 * This test suite verifies that:
 * 1. Primitive args (string/number) are rejected to prevent user ID substitution
 * 2. Authenticated user ID cannot be overridden via args parameter
 * 3. RPC handlers use the authenticated user ID, not caller-controlled values
 * 4. Cross-account access is prevented for sensitive operations
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { Context } from "hono";

// Mock auth to return predictable user IDs
vi.mock("../lib/auth.ts", async (original) => {
  const mod = await original<any>();
  return {
    ...mod,
    resolveUserFromToken: vi.fn(async (token: string) => {
      // Map tokens to specific user IDs for testing
      if (token === "user1-token") return { id: "1", role: "user" };
      if (token === "user2-token") return { id: "2", role: "user" };
      if (token === "user42-token") return { id: "42", role: "user" };
      return null;
    }),
  };
});

// Mock dataStore to track which user ID is used in RPC calls
let capturedRpcCalls: Array<{ name: string; param2: any; param3: any }> = [];
const mockRpcResults: Record<string, any> = {};

vi.mock("../lib/dataStore.ts", async (original) => {
  const mod = await original<any>();
  return {
    ...mod,
    callRpc: vi.fn((name: string, param2?: any, param3?: any) => {
      // Capture the call for inspection
      capturedRpcCalls.push({ name, param2, param3 });
      
      // Return mock result if configured
      if (mockRpcResults[name]) {
        return mockRpcResults[name];
      }
      
      // Default responses
      return { success: true, data: [] };
    }),
    queryTable: vi.fn(() => []),
    insertTable: vi.fn((table, data) => data),
  };
});

import { dataRouter } from "./data";
import { callRpc } from "../lib/dataStore.ts";

/**
 * Helper to make RPC requests
 */
const rpcRequest = (
  fn: string,
  args: any,
  token?: string,
) => {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }
  
  return dataRouter.request("/rpc", {
    method: "POST",
    headers,
    body: JSON.stringify({ fn, args }),
  });
};

beforeEach(() => {
  vi.clearAllMocks();
  capturedRpcCalls = [];
  Object.keys(mockRpcResults).forEach(key => delete mockRpcResults[key]);
});

describe("RPC Authorization Bypass Prevention", () => {
  describe("Primitive args rejection", () => {
    it("rejects string args to prevent user ID substitution", async () => {
      const response = await rpcRequest(
        "get_game_sync_configs",
        "2", // Attempting to pass victim user ID as string
        "user1-token",
      );
      
      expect(response.status).toBe(400);
      const json = await response.json();
      expect(json.error).toBe("Invalid RPC arguments");
      expect(callRpc).not.toHaveBeenCalled();
    });

    it("rejects number args to prevent user ID substitution", async () => {
      const response = await rpcRequest(
        "get_game_snapshots",
        42, // Attempting to pass victim user ID as number
        "user1-token",
      );
      
      expect(response.status).toBe(400);
      const json = await response.json();
      expect(json.error).toBe("Invalid RPC arguments");
      expect(callRpc).not.toHaveBeenCalled();
    });

    it("accepts null args (typeof null === 'object' in JavaScript)", async () => {
      // Note: In JavaScript, typeof null === "object", so null passes the object check
      // This is acceptable since null won't cause user ID substitution in callRpc
      const response = await rpcRequest(
        "get_my_follows",
        null,
        "user1-token",
      );
      
      expect(response.status).toBe(200);
      expect(callRpc).toHaveBeenCalledTimes(1);
      
      // Verify it uses the authenticated user ID
      const call = capturedRpcCalls[0];
      expect(call.param3).toBe("1");
    });

    it("rejects boolean args", async () => {
      const response = await rpcRequest(
        "set_game_presence",
        true,
        "user1-token",
      );
      
      expect(response.status).toBe(400);
      const json = await response.json();
      expect(json.error).toBe("Invalid RPC arguments");
      expect(callRpc).not.toHaveBeenCalled();
    });
  });

  describe("Authentication enforcement", () => {
    it("requires authentication for RPC calls", async () => {
      const response = await rpcRequest(
        "get_game_sync_configs",
        {},
        undefined, // No token
      );
      
      expect(response.status).toBe(401);
      const json = await response.json();
      expect(json.error).toBe("Unauthorized");
      expect(callRpc).not.toHaveBeenCalled();
    });

    it("rejects invalid tokens", async () => {
      const response = await rpcRequest(
        "get_game_snapshots",
        {},
        "invalid-token",
      );
      
      expect(response.status).toBe(401);
      const json = await response.json();
      expect(json.error).toBe("Unauthorized");
      expect(callRpc).not.toHaveBeenCalled();
    });
  });

  describe("User ID binding", () => {
    it("passes authenticated user ID to callRpc, not args", async () => {
      const response = await rpcRequest(
        "get_game_sync_configs",
        { game_id: "test-game" },
        "user42-token",
      );
      
      expect(response.status).toBe(200);
      expect(callRpc).toHaveBeenCalledTimes(1);
      
      // Verify callRpc was called with correct parameters
      const call = capturedRpcCalls[0];
      expect(call.name).toBe("get_game_sync_configs");
      expect(call.param2).toEqual({ game_id: "test-game" }); // args as object
      expect(call.param3).toBe("42"); // authenticated user ID
    });

    it("uses authenticated user ID even with empty args object", async () => {
      const response = await rpcRequest(
        "get_my_follows",
        {},
        "user1-token",
      );
      
      expect(response.status).toBe(200);
      expect(callRpc).toHaveBeenCalledTimes(1);
      
      const call = capturedRpcCalls[0];
      expect(call.name).toBe("get_my_follows");
      expect(call.param2).toEqual({});
      expect(call.param3).toBe("1"); // authenticated user ID
    });

    it("prevents cross-account access via nested user_id in args", async () => {
      // Even if args contains a user_id field, it should not override authentication
      const response = await rpcRequest(
        "get_game_snapshots",
        { user_id: "2", game_id: "test" }, // Attempting to access user 2's data
        "user1-token", // But authenticated as user 1
      );
      
      expect(response.status).toBe(200);
      expect(callRpc).toHaveBeenCalledTimes(1);
      
      const call = capturedRpcCalls[0];
      expect(call.param3).toBe("1"); // Should use authenticated user ID, not args.user_id
    });
  });

  describe("Exploit scenario prevention", () => {
    it("prevents reading another user's game sync configs", async () => {
      // Attacker (user 1) tries to read victim's (user 2) configs
      const response = await rpcRequest(
        "get_game_sync_configs",
        { game_id: "victim-game" },
        "user1-token",
      );
      
      expect(response.status).toBe(200);
      expect(callRpc).toHaveBeenCalledTimes(1);
      
      // Verify the RPC was called with attacker's ID, not victim's
      const call = capturedRpcCalls[0];
      expect(call.param3).toBe("1"); // Attacker's ID
      expect(call.param3).not.toBe("2"); // Not victim's ID
    });

    it("prevents reading another user's game snapshots", async () => {
      const response = await rpcRequest(
        "get_game_snapshots",
        { game_id: "victim-game" },
        "user1-token",
      );
      
      expect(response.status).toBe(200);
      expect(callRpc).toHaveBeenCalledTimes(1);
      
      const call = capturedRpcCalls[0];
      expect(call.param3).toBe("1");
      expect(call.param3).not.toBe("2");
    });

    it("prevents reading another user's follows", async () => {
      const response = await rpcRequest(
        "get_my_follows",
        {},
        "user1-token",
      );
      
      expect(response.status).toBe(200);
      expect(callRpc).toHaveBeenCalledTimes(1);
      
      const call = capturedRpcCalls[0];
      expect(call.param3).toBe("1");
    });

    it("prevents modifying another user's presence", async () => {
      const response = await rpcRequest(
        "set_game_presence",
        { game_id: "test-game", is_playing: true },
        "user1-token",
      );
      
      expect(response.status).toBe(200);
      expect(callRpc).toHaveBeenCalledTimes(1);
      
      const call = capturedRpcCalls[0];
      expect(call.param3).toBe("1"); // Should modify user 1's presence only
    });

    it("prevents adding games to another user's library", async () => {
      const response = await rpcRequest(
        "add_custom_game",
        { title: "Malicious Game", executable_path: "/path/to/game" },
        "user1-token",
      );
      
      expect(response.status).toBe(200);
      expect(callRpc).toHaveBeenCalledTimes(1);
      
      const call = capturedRpcCalls[0];
      expect(call.param3).toBe("1"); // Should add to user 1's library only
    });
  });

  describe("Sequential user ID enumeration resistance", () => {
    it("does not leak user existence through error messages", async () => {
      // Try to access data for sequential user IDs
      const userIds = ["1", "2", "3", "42", "100"];
      
      for (const targetId of userIds) {
        const response = await rpcRequest(
          "get_game_sync_configs",
          { target_user: targetId }, // Attacker tries to specify target
          "user1-token",
        );
        
        // All requests should succeed with same status
        expect(response.status).toBe(200);
        
        // All should use the authenticated user's ID
        const call = capturedRpcCalls[capturedRpcCalls.length - 1];
        expect(call.param3).toBe("1");
      }
    });
  });

  describe("Valid object args acceptance", () => {
    it("accepts empty object args", async () => {
      const response = await rpcRequest(
        "get_my_follows",
        {},
        "user1-token",
      );
      
      expect(response.status).toBe(200);
      expect(callRpc).toHaveBeenCalledTimes(1);
    });

    it("accepts object args with properties", async () => {
      const response = await rpcRequest(
        "get_game_sync_configs",
        { game_id: "test-game", include_disabled: true },
        "user1-token",
      );
      
      expect(response.status).toBe(200);
      expect(callRpc).toHaveBeenCalledTimes(1);
      
      const call = capturedRpcCalls[0];
      expect(call.param2).toEqual({ game_id: "test-game", include_disabled: true });
      expect(call.param3).toBe("1");
    });

    it("accepts array args (arrays are objects in JavaScript)", async () => {
      const response = await rpcRequest(
        "batch_operation",
        [{ id: 1 }, { id: 2 }],
        "user1-token",
      );
      
      expect(response.status).toBe(200);
      expect(callRpc).toHaveBeenCalledTimes(1);
    });
  });

  describe("Edge cases", () => {
    it("handles missing args field (defaults to empty object)", async () => {
      const response = await dataRouter.request("/rpc", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": "Bearer user1-token",
        },
        body: JSON.stringify({ fn: "get_my_follows" }), // No args field
      });
      
      expect(response.status).toBe(200);
      expect(callRpc).toHaveBeenCalledTimes(1);
      
      const call = capturedRpcCalls[0];
      expect(call.param2).toEqual({});
      expect(call.param3).toBe("1");
    });

    it("requires function name", async () => {
      const response = await dataRouter.request("/rpc", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": "Bearer user1-token",
        },
        body: JSON.stringify({ args: {} }), // No fn field
      });
      
      expect(response.status).toBe(400);
      const json = await response.json();
      expect(json.error).toBe("Function name is required");
      expect(callRpc).not.toHaveBeenCalled();
    });

    it("handles RPC errors gracefully", async () => {
      // Mock callRpc to throw an error
      vi.mocked(callRpc).mockImplementationOnce(() => {
        throw new Error("RPC handler error");
      });
      
      const response = await rpcRequest(
        "get_game_sync_configs",
        {},
        "user1-token",
      );
      
      expect(response.status).toBe(500);
      const json = await response.json();
      expect(json.error).toBe("RPC handler error");
    });
  });

  describe("Type coercion attacks", () => {
    it("rejects args that could be coerced to primitives", async () => {
      // String object wrapper
      const response1 = await rpcRequest(
        "get_game_sync_configs",
        new String("2") as any,
        "user1-token",
      );
      // Note: JSON.stringify converts String objects to primitives,
      // so this will be rejected as a string
      expect(response1.status).toBe(400);
    });

    it("rejects undefined args (treated as missing, defaults to {})", async () => {
      // undefined in JSON becomes null or is omitted
      const response = await dataRouter.request("/rpc", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": "Bearer user1-token",
        },
        body: JSON.stringify({ fn: "get_my_follows", args: undefined }),
      });
      
      // undefined in JSON.stringify is omitted, so args defaults to {}
      expect(response.status).toBe(200);
    });
  });

  describe("Authorization consistency", () => {
    it("maintains user identity across multiple RPC calls", async () => {
      const rpcs = [
        "get_game_sync_configs",
        "get_game_snapshots",
        "get_my_follows",
      ];
      
      for (const rpcName of rpcs) {
        await rpcRequest(rpcName, {}, "user42-token");
      }
      
      expect(callRpc).toHaveBeenCalledTimes(3);
      
      // All calls should use the same authenticated user ID
      for (const call of capturedRpcCalls) {
        expect(call.param3).toBe("42");
      }
    });

    it("isolates different authenticated users", async () => {
      await rpcRequest("get_my_follows", {}, "user1-token");
      await rpcRequest("get_my_follows", {}, "user2-token");
      
      expect(callRpc).toHaveBeenCalledTimes(2);
      expect(capturedRpcCalls[0].param3).toBe("1");
      expect(capturedRpcCalls[1].param3).toBe("2");
    });
  });
});
