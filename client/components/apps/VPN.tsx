import { useState, useEffect, useRef } from "react";
import { useAuth } from "@/hooks/useAuth";
import { useTranslation } from "@/contexts/LanguageContext";
import { useNavigate, Link } from "react-router-dom";
import { db, supabase } from "@/lib/db";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Trash2,
  Plus,
  Shield,
  Loader2,
  Server,
  Clock,
  Map as MapIcon,
  Activity,
  ExternalLink,
} from "lucide-react";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

// Leaflet
import { MapContainer, TileLayer, Marker, Popup, useMap } from "react-leaflet";
import "leaflet/dist/leaflet.css";
import L from "leaflet";

// Leaflet icon fix for Vite
import markerIcon2x from "leaflet/dist/images/marker-icon-2x.png";
import markerIcon from "leaflet/dist/images/marker-icon.png";
import markerShadow from "leaflet/dist/images/marker-shadow.png";

delete (L.Icon.Default.prototype as any)._getIconUrl;
L.Icon.Default.mergeOptions({
  iconUrl: markerIcon,
  iconRetinaUrl: markerIcon2x,
  shadowUrl: markerShadow,
});

const createPulsingIcon = (
  ping: number | "error" | "loading",
  isDirect = false,
) => {
  let colorClass = "slate";
  if (typeof ping === "number") {
    if (ping <= 50) colorClass = "green";
    else if (ping <= 80) colorClass = "yellow";
    else if (ping <= 120) colorClass = "orange";
    else colorClass = "red";
  } else if (ping === "error") {
    colorClass = "red";
  }

  const directBadge = isDirect
    ? `<div class="pulse-direct-indicator"></div>`
    : "";

  return L.divIcon({
    className: "custom-pulsing-icon",
    html: `<div class="pulse-icon"><div class="pulse-ring pulse-ring-${colorClass}"></div><div class="pulse-dot pulse-dot-${colorClass}"></div>${directBadge}</div>`,
    iconSize: [24, 24],
    iconAnchor: [12, 12],
  });
};

const agentIcon = L.divIcon({
  className: "agent-icon",
  html: `<div class="agent-wrapper"><svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg></div>`,
  iconSize: [32, 32],
  iconAnchor: [16, 16],
});

function MapController({
  center,
  locked,
}: {
  center: [number, number] | null;
  locked: boolean;
}) {
  const map = useMap();

  useEffect(() => {
    if (center) {
      map.flyTo(center, 5, { duration: 1.5 });
    }
  }, [center, map]);

  useEffect(() => {
    if (locked) {
      map.dragging.disable();
      map.touchZoom.disable();
      map.doubleClickZoom.disable();
      map.scrollWheelZoom.disable();
      map.keyboard.disable();
    } else {
      map.dragging.enable();
      map.touchZoom.enable();
      map.doubleClickZoom.enable();
      map.scrollWheelZoom.enable();
      map.keyboard.enable();
    }
  }, [locked, map]);

  return null;
}

interface ServerStat {
  ip: string;
  lat: number | null;
  lon: number | null;
  city: string;
  country: string;
  ping: number | "error" | "loading";
}

export function VPNApp() {
  const { session } = useAuth();
  const isAuthenticated = !!session?.user?.id;
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  // Active Tab: saved or direct
  const [activeTab, setActiveTab] = useState<string>(() =>
    isAuthenticated ? "saved" : "direct",
  );

  useEffect(() => {
    if (!isAuthenticated) {
      setActiveTab("direct");
    }
  }, [isAuthenticated]);

  // Saved Config Form State
  const [name, setName] = useState("");
  const [configContent, setConfigContent] = useState("");
  const [vpnType, setVpnType] = useState("WireGuard");
  const [expiration, setExpiration] = useState("never");
  const [customDate, setCustomDate] = useState("");
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [killswitch, setKillswitch] = useState(true);

  // Direct (Guest / Unsaved) Config State
  const [directName, setDirectName] = useState("");
  const [directType, setDirectType] = useState("WireGuard");
  const [directConfig, setDirectConfig] = useState("");
  const [directKillswitch, setDirectKillswitch] = useState(true);
  const [directStat, setDirectStat] = useState<ServerStat | null>(null);
  const directStatRef = useRef<ServerStat | null>(null);
  const directMarkerRef = useRef<any>(null);

  // Map & Stats State
  const [serverStats, setServerStats] = useState<Record<string, ServerStat>>(
    {},
  );
  const statsRef = useRef<Record<string, ServerStat>>({});
  const [selectedLocation, setSelectedLocation] = useState<
    [number, number] | null
  >(null);
  const markerRefs = useRef<Record<string, any>>({});

  // Connection State
  const [connectedConfigId, setConnectedConfigId] = useState<string | null>(
    null,
  );
  const [isConnecting, setIsConnecting] = useState(false);
  const [homeLocation, setHomeLocation] = useState<[number, number] | null>(
    null,
  );
  const [agentLocation, setAgentLocation] = useState<[number, number] | null>(
    null,
  );

  useEffect(() => {
    runIPCCommand("get_location")
      .then((data: any) => {
        if (data && data.lat && data.lon) {
          setHomeLocation([data.lat, data.lon]);
          setAgentLocation([data.lat, data.lon]);
        } else {
          setHomeLocation([20, 0]);
          setAgentLocation([20, 0]);
        }
      })
      .catch((err) => {
        console.error("Home geocode error via IPC", err);
        toast.error("Failed to determine home location. Defaulting to coordinates [20, 0].");
        setHomeLocation([20, 0]);
        setAgentLocation([20, 0]);
      });
  }, []);

  // IPC Helpers for VPN
  const runIPCCommand = async (commandLine: string) => {
    return new Promise<any>((resolve, reject) => {
      const webview = (window as any).chrome?.webview;
      if (!webview)
        return reject(new Error("Not running in desktop app context"));

      const id = Date.now().toString() + Math.random().toString();
      const listener = (event: any) => {
        try {
          const data =
            typeof event.data === "string"
              ? JSON.parse(event.data)
              : event.data;
          if (data.id === id) {
            webview.removeEventListener("message", listener);
            if (data.success) resolve(data.data);
            else reject(new Error(data.error));
          }
        } catch {}
      };
      webview.addEventListener("message", listener);
      webview.postMessage(
        JSON.stringify({
          command:
            commandLine === "get_location" ||
            commandLine === "require_admin" ||
            commandLine === "is_admin"
              ? commandLine
              : "run_command",
          commandLine,
          id,
        }),
      );
    });
  };

  const runAndroidVPNCommand = async (
    type: string,
    configContent: string,
    name: string,
  ) => {
    return new Promise<any>((resolve, reject) => {
      const webview = (window as any).chrome?.webview;
      if (!webview)
        return reject(new Error("Not running in desktop app context"));

      const id = Date.now().toString() + Math.random().toString();
      const listener = (event: any) => {
        try {
          const data =
            typeof event.data === "string"
              ? JSON.parse(event.data)
              : event.data;
          if (data.id === id) {
            webview.removeEventListener("message", listener);
            if (data.success) resolve(data.data);
            else reject(new Error(data.error));
          }
        } catch {}
      };
      webview.addEventListener("message", listener);
      webview.postMessage(
        JSON.stringify({
          command: "android_vpn_connect",
          type,
          config: configContent,
          name,
          id,
        }),
      );
    });
  };

  const writeIPCFile = async (path: string, content: string) => {
    return new Promise<void>((resolve, reject) => {
      const webview = (window as any).chrome?.webview;
      if (!webview)
        return reject(new Error("Not running in desktop app context"));

      const id = Date.now().toString() + Math.random().toString();
      const listener = (event: any) => {
        try {
          const data =
            typeof event.data === "string"
              ? JSON.parse(event.data)
              : event.data;
          if (data.id === id) {
            webview.removeEventListener("message", listener);
            if (data.success) resolve();
            else reject(new Error(data.error));
          }
        } catch {}
      };
      webview.addEventListener("message", listener);
      webview.postMessage(
        JSON.stringify({ command: "write_file", path, content, id }),
      );
    });
  };

  const { data: configs, isLoading } = useQuery({
    queryKey: ["vpnConfigs"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("vpn_configs")
        .select("*")
        .order("created_at", { ascending: false });

      if (error) throw error;

      const now = new Date();
      const expiredIds: string[] = [];
      const validConfigs = data.filter((config) => {
        if (config.expires_at && new Date(config.expires_at) < now) {
          expiredIds.push(config.id);
          return false;
        }
        return true;
      });

      if (expiredIds.length > 0) {
        supabase
          .from("vpn_configs")
          .delete()
          .in("id", expiredIds)
          .then(({ error }) => {
            if (error)
              console.error("Failed to delete expired configs:", error);
          });
      }

      return validConfigs;
    },
    enabled: isAuthenticated,
  });

  const extractIP = (content: string, type: string) => {
    if (!content) return null;
    if (type === "WireGuard") {
      const match = content.match(
        /Endpoint\s*=\s*(?:\[([a-fA-F0-9:]+)\]|([^:\s]+))/i,
      );
      return match ? (match[1] || match[2]).trim() : null;
    } else {
      const match = content.match(/remote\s+(?:\[([a-fA-F0-9:]+)\]|([^\s]+))/i);
      return match ? (match[1] || match[2]).trim() : null;
    }
  };

  const updatePingAndGeo = async () => {
    if (!configs || configs.length === 0) return;

    const newStats = { ...statsRef.current };
    let hasChanges = false;

    for (const config of configs) {
      const ip = extractIP(config.config_content, config.type);
      if (!ip) continue;

      if (!newStats[config.id]) {
        newStats[config.id] = {
          ip,
          lat: null,
          lon: null,
          city: "",
          country: "",
          ping: "loading",
        };
        hasChanges = true;
      }

      // Geocode if missing
      if (newStats[config.id].lat === null) {
        try {
          const geoRes = await fetch(
            `/api/vpn/geocode?ip=${encodeURIComponent(ip)}`,
          );
          if (geoRes.ok) {
            const geoData = await geoRes.json();
            if (
              geoData.status === "success" &&
              typeof geoData.lat === "number" &&
              typeof geoData.lon === "number"
            ) {
              newStats[config.id].lat = geoData.lat;
              newStats[config.id].lon = geoData.lon;
              newStats[config.id].city = geoData.city || "";
              newStats[config.id].country = geoData.country || "";
              hasChanges = true;
            }
          }
        } catch (e) {
          console.error("Geocoding error", e);
        }
      }

      // Ping
      try {
        const pingRes = await fetch(
          `/api/vpn/ping?host=${encodeURIComponent(ip)}`,
        );
        if (pingRes.ok) {
          const pingData = await pingRes.json();
          if (pingData.alive && pingData.time !== "unknown") {
            newStats[config.id].ping = Math.round(Number(pingData.time));
          } else {
            newStats[config.id].ping = "error";
          }
        } else {
          newStats[config.id].ping = "error";
        }
        hasChanges = true;
      } catch (e) {
        newStats[config.id].ping = "error";
        hasChanges = true;
      }
    }

    if (hasChanges) {
      statsRef.current = newStats;
      setServerStats(newStats);
    }
  };

  useEffect(() => {
    updatePingAndGeo();
    const interval = setInterval(updatePingAndGeo, 10000);
    return () => clearInterval(interval);
  }, [configs]);

  // Direct Config Real-Time Geocode & Ping Effect
  useEffect(() => {
    const ip = extractIP(directConfig, directType);
    if (!ip) {
      setDirectStat(null);
      directStatRef.current = null;
      return;
    }

    let isMounted = true;
    const currentDirect = directStatRef.current;

    // If IP changed or new, reset stat and fetch geocode
    if (!currentDirect || currentDirect.ip !== ip) {
      const initial: ServerStat = {
        ip,
        lat: null,
        lon: null,
        city: "",
        country: "",
        ping: "loading",
      };
      setDirectStat(initial);
      directStatRef.current = initial;

      fetch(`/api/vpn/geocode?ip=${encodeURIComponent(ip)}`)
        .then((res) => res.json())
        .then((geoData) => {
          if (!isMounted) return;
          if (
            geoData.status === "success" &&
            typeof geoData.lat === "number" &&
            typeof geoData.lon === "number"
          ) {
            setDirectStat((prev) => {
              if (!prev || prev.ip !== ip) return prev;
              const updated: ServerStat = {
                ...prev,
                lat: geoData.lat,
                lon: geoData.lon,
                city: geoData.city || "",
                country: geoData.country || "",
              };
              directStatRef.current = updated;
              return updated;
            });
            setSelectedLocation([geoData.lat, geoData.lon]);
          }
        })
        .catch((err) =>
          console.error("Geocoding error for direct config:", err),
        );
    }

    // Ping check
    const performPing = () => {
      fetch(`/api/vpn/ping?host=${encodeURIComponent(ip)}`)
        .then((res) => res.json())
        .then((pingData) => {
          if (!isMounted) return;
          setDirectStat((prev) => {
            if (!prev || prev.ip !== ip) return prev;
            const pingVal =
              pingData.alive && pingData.time !== "unknown"
                ? Math.round(Number(pingData.time))
                : "error";
            const updated: ServerStat = { ...prev, ping: pingVal };
            directStatRef.current = updated;
            return updated;
          });
        })
        .catch(() => {
          if (!isMounted) return;
          setDirectStat((prev) => {
            if (!prev || prev.ip !== ip) return prev;
            const updated: ServerStat = { ...prev, ping: "error" };
            directStatRef.current = updated;
            return updated;
          });
        });
    };

    performPing();
    const interval = setInterval(performPing, 10000);

    return () => {
      isMounted = false;
      clearInterval(interval);
    };
  }, [directConfig, directType]);

  const saveMutation = useMutation({
    mutationFn: async (newConfig: {
      name: string;
      config_content: string;
      type: string;
      expires_at: string | null;
      killswitch: boolean;
    }) => {
      const { data, error } = await supabase
        .from("vpn_configs")
        .insert([
          {
            user_id: session?.user?.id,
            name: newConfig.name,
            config_content: newConfig.config_content,
            type: newConfig.type,
            expires_at: newConfig.expires_at,
            killswitch: newConfig.killswitch,
          },
        ])
        .select();

      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["vpnConfigs"] });
      setName("");
      setConfigContent("");
      setVpnType("WireGuard");
      setExpiration("never");
      setCustomDate("");
      setKillswitch(true);
      setIsDialogOpen(false);
      toast.success("VPN config saved successfully");
    },
    onError: (error: any) => {
      toast.error(`Failed to save config: ${error.message}`);
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase
        .from("vpn_configs")
        .delete()
        .eq("id", id);

      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["vpnConfigs"] });
      toast.success("VPN config deleted");
    },
    onError: (error: any) => {
      toast.error(`Failed to delete config: ${error.message}`);
    },
  });

  const getExpirationDate = (value: string, custom?: string) => {
    if (value === "never") return null;
    if (value === "custom") {
      return custom ? new Date(custom).toISOString() : null;
    }

    const date = new Date();
    switch (value) {
      case "1 day":
        date.setDate(date.getDate() + 1);
        break;
      case "3 days":
        date.setDate(date.getDate() + 3);
        break;
      case "1 week":
        date.setDate(date.getDate() + 7);
        break;
      case "1 month":
        date.setMonth(date.getMonth() + 1);
        break;
      case "1 year":
        date.setFullYear(date.getFullYear() + 1);
        break;
    }
    return date.toISOString();
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !configContent.trim()) {
      toast.error("Please fill in both name and config content");
      return;
    }
    if (expiration === "custom" && !customDate) {
      toast.error("Please provide a custom expiration date");
      return;
    }

    const expires_at = getExpirationDate(expiration, customDate);

    saveMutation.mutate({
      name,
      config_content: configContent,
      type: vpnType,
      expires_at,
      killswitch,
    });
  };

  const handleDelete = (id: string) => {
    if (confirm("Are you sure you want to delete this config?")) {
      deleteMutation.mutate(id);
    }
  };

  const handleConfigClick = (configId: string) => {
    const stat = serverStats[configId];
    if (stat && stat.lat && stat.lon) {
      setSelectedLocation([stat.lat, stat.lon]);
      setTimeout(() => {
        if (markerRefs.current[configId]) {
          markerRefs.current[configId].openPopup();
        }
      }, 500);
    }
  };

  const handleDirectMarkerClick = () => {
    if (directStat && directStat.lat && directStat.lon) {
      setSelectedLocation([directStat.lat, directStat.lon]);
      setTimeout(() => {
        if (directMarkerRef.current) {
          directMarkerRef.current.openPopup();
        }
      }, 500);
    }
  };

  const animateAgentTo = async (
    start: [number, number],
    end: [number, number],
    durationMs: number,
  ) => {
    return new Promise<void>((resolve) => {
      const startTime = performance.now();
      const step = (currentTime: number) => {
        const elapsed = currentTime - startTime;
        const progress = Math.min(elapsed / durationMs, 1);
        const ease =
          progress < 0.5
            ? 2 * progress * progress
            : 1 - Math.pow(-2 * progress + 2, 2) / 2;

        const lat = start[0] + (end[0] - start[0]) * ease;
        const lon = start[1] + (end[1] - start[1]) * ease;

        setAgentLocation([lat, lon]);

        if (progress < 1) requestAnimationFrame(step);
        else resolve();
      };
      requestAnimationFrame(step);
    });
  };

  const setAgentDiving = (diving: boolean) => {
    const els = document.querySelectorAll(".agent-icon");
    els.forEach((el) => {
      if (diving) {
        el.classList.add("diving");
        el.classList.remove("emerging");
      } else {
        el.classList.remove("diving");
        el.classList.add("emerging");
      }
    });
  };

  const handleConnect = async (config: {
    id: string;
    name: string;
    type: string;
    config_content: string;
    killswitch?: boolean;
  }) => {
    setIsConnecting(true);
    try {
      try {
        const adminRes = await runIPCCommand("require_admin");
        if (!adminRes?.isAdmin) {
          setIsConnecting(false);
          return;
        }
      } catch (err) {
        throw new Error("Admin privileges are required to connect to VPN.");
      }

      const serverStat =
        config.id === "direct" ? directStat : serverStats[config.id];
      if (serverStat && serverStat.lat && serverStat.lon && agentLocation) {
        // Dive
        setAgentDiving(true);
        await new Promise((r) => setTimeout(r, 600));

        // Move across globe
        await animateAgentTo(
          agentLocation,
          [serverStat.lat, serverStat.lon],
          1500,
        );

        // Emerge
        setAgentDiving(false);
        await new Promise((r) => setTimeout(r, 600));
      }

      const isAndroid = sessionStorage.getItem("androidMode") === "1";

      if (isAndroid) {
        await runAndroidVPNCommand(
          config.type,
          config.config_content,
          config.name,
        );
      } else {
        if (config.type === "WireGuard") {
          // WireGuard for Windows runs PreUp/PostUp/PreDown/PostDown commands
          // as SYSTEM. The config is staged in the user-writable temp folder,
          // so an attacker able to replace it (or a malicious imported config)
          // could otherwise execute arbitrary elevated commands.
          let finalConfig = config.config_content
            .split(/\r?\n/)
            .filter(
              (line) =>
                !/^\s*(PreUp|PostUp|PreDown|PostDown)\s*=/i.test(line),
            )
            .join("\n");
          if (config.killswitch === false) {
            // Bypass strict Windows kill switch by replacing 0.0.0.0/0 with 0.0.0.0/1, 128.0.0.0/1
            finalConfig = finalConfig.replace(
              /0\.0\.0\.0\/0/g,
              "0.0.0.0/1, 128.0.0.0/1",
            );
            finalConfig = finalConfig.replace(/::\/0/g, "::/1, 8000::/1");
          }
          await writeIPCFile(`vpn_temp.conf`, finalConfig);
          // Invoke WireGuard directly instead of through a batch file in the
          // user-writable temp directory, which could be replaced between the
          // write and execution steps. The outer quotes preserve the inner
          // quoting under cmd.exe /c.
          const res = await runIPCCommand(
            `""C:\\Program Files\\WireGuard\\wireguard.exe" /installtunnelservice "%TEMP%\\vpn_temp.conf""`,
          );
          if (
            (res.stderr || res.stdout) &&
            (res.stderr.toLowerCase().includes("is not recognized") ||
              res.stdout.toLowerCase().includes("is not recognized"))
          ) {
            throw new Error(
              "WireGuard is not installed. Please install it to C:\\Program Files\\WireGuard",
            );
          }
        } else {
          let finalConfig = config.config_content;
          if (config.killswitch !== false) {
            if (!finalConfig.includes("block-outside-dns")) {
              finalConfig += "\nblock-outside-dns\n";
            }
          }
          await writeIPCFile(`vpn_temp.ovpn`, finalConfig);
          const checkRes = await runIPCCommand("openvpn --version");
          if (
            (checkRes.stderr || checkRes.stdout) &&
            (checkRes.stderr.toLowerCase().includes("is not recognized") ||
              checkRes.stdout.toLowerCase().includes("is not recognized"))
          ) {
            throw new Error(
              "OpenVPN is not installed. Please install it and ensure it's in your PATH.",
            );
          }
          await runIPCCommand(
            `start /b "" openvpn --config "%TEMP%\\vpn_temp.ovpn" > NUL 2>&1`,
          );
        }
      }
      setConnectedConfigId(config.id);
      toast.success(`Connected to ${config.name}`);
    } catch (e: any) {
      toast.error(`Connection failed: ${e.message}`);
    } finally {
      setIsConnecting(false);
    }
  };

  const handleDisconnect = async (config: {
    id: string;
    name: string;
    type: string;
  }) => {
    setIsConnecting(true);
    try {
      const isAndroid = sessionStorage.getItem("androidMode") === "1";

      if (isAndroid) {
        toast.info("Please disconnect directly in the VPN app on Android.");
      } else {
        if (config.type === "WireGuard") {
          await runIPCCommand(
            `""C:\\Program Files\\WireGuard\\wireguard.exe" /uninstalltunnelservice vpn_temp"`,
          );
        } else {
          await runIPCCommand(`taskkill /F /IM openvpn.exe`);
        }
      }
      setConnectedConfigId(null);

      // Reverse animation
      if (homeLocation && agentLocation) {
        setAgentDiving(true);
        await new Promise((r) => setTimeout(r, 600));

        await animateAgentTo(agentLocation, homeLocation, 1500);

        setAgentDiving(false);
        await new Promise((r) => setTimeout(r, 600));
      }

      toast.success(`Disconnected from ${config.name}`);
    } catch (e: any) {
      toast.error(`Disconnect failed: ${e.message}`);
    } finally {
      setIsConnecting(false);
    }
  };

  const directConfigObj = {
    id: "direct",
    name:
      directName.trim() ||
      t("apps.vpnDirectConnection", undefined, "Direct Connection"),
    type: directType,
    config_content: directConfig,
    killswitch: directKillswitch,
  };

  return (
    <div className="flex h-full w-full overflow-hidden">
      <style>{`
        .leaflet-control-attribution {
          background-color: rgba(15, 23, 42, 0.8) !important;
          color: #94a3b8 !important;
        }
        .leaflet-control-attribution a {
          color: #06b6d4 !important;
        }
        .pulse-icon {
          position: relative;
          display: flex;
          align-items: center;
          justify-content: center;
          width: 100%;
          height: 100%;
        }
        .pulse-dot {
          width: 10px;
          height: 10px;
          border-radius: 50%;
          position: absolute;
        }
        .pulse-ring {
          width: 100%;
          height: 100%;
          background-color: transparent;
          border-width: 2px;
          border-style: solid;
          border-radius: 50%;
          position: absolute;
          animation: pulse 1.5s cubic-bezier(0.215, 0.61, 0.355, 1) infinite;
        }
        .pulse-dot-green { background-color: #10b981; box-shadow: 0 0 10px rgba(16, 185, 129, 0.8); }
        .pulse-ring-green { border-color: rgba(16, 185, 129, 0.8); }
        .pulse-dot-yellow { background-color: #eab308; box-shadow: 0 0 10px rgba(234, 179, 8, 0.8); }
        .pulse-ring-yellow { border-color: rgba(234, 179, 8, 0.8); }
        .pulse-dot-orange { background-color: #f97316; box-shadow: 0 0 10px rgba(249, 115, 22, 0.8); }
        .pulse-ring-orange { border-color: rgba(249, 115, 22, 0.8); }
        .pulse-dot-red { background-color: #ef4444; box-shadow: 0 0 10px rgba(239, 68, 68, 0.8); }
        .pulse-ring-red { border-color: rgba(239, 68, 68, 0.8); }
        .pulse-dot-slate { background-color: #94a3b8; box-shadow: 0 0 10px rgba(148, 163, 184, 0.8); }
        .pulse-ring-slate { border-color: rgba(148, 163, 184, 0.8); }

        .pulse-direct-indicator {
          position: absolute;
          top: -2px;
          right: -2px;
          width: 6px;
          height: 6px;
          border-radius: 50%;
          background-color: #06b6d4;
          box-shadow: 0 0 6px #06b6d4;
        }

        @keyframes pulse {
          0% { transform: scale(0.5); opacity: 1; }
          100% { transform: scale(2.5); opacity: 0; }
        }

        .leaflet-popup-content-wrapper {
          background: transparent !important;
          box-shadow: none !important;
          padding: 0 !important;
        }
        .leaflet-popup-tip-container {
          display: none !important;
        }
        .leaflet-popup-content {
          margin: 0 !important;
          width: 320px !important;
        }
        .leaflet-popup-close-button {
          display: none !important;
        }
        .agent-icon {
          z-index: 1000 !important;
        }
        .agent-wrapper {
          display: flex;
          align-items: center;
          justify-content: center;
          width: 32px;
          height: 32px;
          background-color: #0f172a;
          border: 2px solid #06b6d4;
          border-radius: 50%;
          box-shadow: 0 0 15px rgba(6, 182, 212, 0.5);
          color: #06b6d4;
          transition: transform 0.5s cubic-bezier(0.4, 0, 0.2, 1), opacity 0.5s ease-in-out, filter 0.5s ease-in-out;
        }
        .agent-icon.diving .agent-wrapper {
          transform: scale(0.3) translateY(40px);
          opacity: 0;
          filter: brightness(0.2);
        }
      `}</style>

      {/* Map Section - Left/Center */}
      <div className="flex-1 relative bg-slate-950">
        <MapContainer
          center={[20, 0]}
          zoom={3}
          scrollWheelZoom={true}
          className="h-full w-full z-0"
        >
          <TileLayer
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>'
            url="https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png"
          />
          <MapController
            center={selectedLocation}
            locked={connectedConfigId !== null}
          />

          {/* Saved Config Markers (for authenticated users) */}
          {configs?.map((config) => {
            const stat = serverStats[config.id];
            if (stat && stat.lat && stat.lon) {
              return (
                <Marker
                  key={config.id}
                  position={[stat.lat, stat.lon]}
                  icon={createPulsingIcon(stat.ping, false)}
                  ref={(r) => {
                    if (r) markerRefs.current[config.id] = r;
                  }}
                >
                  <Popup
                    closeOnClick={connectedConfigId !== config.id}
                    autoClose={connectedConfigId !== config.id}
                    closeButton={false}
                  >
                    <div className="p-5 bg-slate-900 border border-slate-800 rounded-xl shadow-2xl flex flex-col gap-4">
                      <div className="flex justify-between items-start">
                        <div className="flex flex-col gap-1 overflow-hidden">
                          <h4 className="font-bold text-white flex items-center gap-2 truncate text-lg">
                            {config.name}
                          </h4>
                          <div className="flex items-center gap-2 flex-wrap">
                            <Badge
                              variant="secondary"
                              className="bg-slate-800 text-cyan-400 hover:bg-slate-700"
                            >
                              {config.type || "WireGuard"}
                            </Badge>
                            {stat.ping !== "error" &&
                              stat.ping !== "loading" && (
                                <Badge
                                  variant="secondary"
                                  className="bg-slate-800 text-emerald-400 hover:bg-slate-700"
                                >
                                  {stat.ping}ms
                                </Badge>
                              )}
                          </div>
                        </div>
                      </div>

                      {stat.city && (
                        <div className="text-sm text-slate-400 flex items-center gap-2">
                          <MapIcon className="w-4 h-4 opacity-50" />
                          {stat.city}, {stat.country}
                        </div>
                      )}

                      <div className="mt-2">
                        {connectedConfigId === config.id ? (
                          <Button
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDisconnect(config);
                            }}
                            disabled={isConnecting}
                            className="w-full bg-red-600 hover:bg-red-500 text-white font-bold shadow-lg shadow-red-500/20"
                          >
                            {isConnecting ? (
                              <Loader2 className="w-4 h-4 animate-spin mr-2" />
                            ) : (
                              t(
                                "apps.vpnDisconnect",
                                undefined,
                                "Disconnect VPN",
                              )
                            )}
                          </Button>
                        ) : (
                          <Button
                            onClick={(e) => {
                              e.stopPropagation();
                              handleConnect(config);
                            }}
                            disabled={
                              isConnecting || connectedConfigId !== null
                            }
                            className="w-full bg-emerald-600 hover:bg-emerald-500 text-white font-bold shadow-lg shadow-emerald-500/20"
                          >
                            {isConnecting ? (
                              <Loader2 className="w-4 h-4 animate-spin mr-2" />
                            ) : (
                              t("apps.vpnConnect", undefined, "Connect VPN")
                            )}
                          </Button>
                        )}
                      </div>
                    </div>
                  </Popup>
                </Marker>
              );
            }
            return null;
          })}

          {/* Direct Connect Marker (for unauthenticated / direct connection config) */}
          {directStat && directStat.lat && directStat.lon && (
            <Marker
              key="direct-marker"
              position={[directStat.lat, directStat.lon]}
              icon={createPulsingIcon(directStat.ping, true)}
              ref={(r) => {
                if (r) directMarkerRef.current = r;
              }}
            >
              <Popup
                closeOnClick={connectedConfigId !== "direct"}
                autoClose={connectedConfigId !== "direct"}
                closeButton={false}
              >
                <div className="p-5 bg-slate-900 border border-cyan-500/30 rounded-xl shadow-2xl flex flex-col gap-4">
                  <div className="flex justify-between items-start">
                    <div className="flex flex-col gap-1 overflow-hidden">
                      <h4 className="font-bold text-white flex items-center gap-2 truncate text-lg">
                        {directConfigObj.name}
                        <Badge className="bg-cyan-500/20 text-cyan-400 border border-cyan-500/40 text-[10px]">
                          {t("apps.vpnDirectConnect", undefined, "Direct")}
                        </Badge>
                      </h4>
                      <div className="flex items-center gap-2 flex-wrap">
                        <Badge
                          variant="secondary"
                          className="bg-slate-800 text-cyan-400 hover:bg-slate-700"
                        >
                          {directType}
                        </Badge>
                        {directStat.ping !== "error" &&
                          directStat.ping !== "loading" && (
                            <Badge
                              variant="secondary"
                              className="bg-slate-800 text-emerald-400 hover:bg-slate-700"
                            >
                              {directStat.ping}ms
                            </Badge>
                          )}
                      </div>
                    </div>
                  </div>

                  {directStat.city && (
                    <div className="text-sm text-slate-400 flex items-center gap-2">
                      <MapIcon className="w-4 h-4 opacity-50" />
                      {directStat.city}, {directStat.country}
                    </div>
                  )}

                  <div className="mt-2">
                    {connectedConfigId === "direct" ? (
                      <Button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDisconnect(directConfigObj);
                        }}
                        disabled={isConnecting}
                        className="w-full bg-red-600 hover:bg-red-500 text-white font-bold shadow-lg shadow-red-500/20"
                      >
                        {isConnecting ? (
                          <Loader2 className="w-4 h-4 animate-spin mr-2" />
                        ) : (
                          t("apps.vpnDisconnect", undefined, "Disconnect VPN")
                        )}
                      </Button>
                    ) : (
                      <Button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleConnect(directConfigObj);
                        }}
                        disabled={
                          isConnecting ||
                          connectedConfigId !== null ||
                          !directConfig.trim()
                        }
                        className="w-full bg-emerald-600 hover:bg-emerald-500 text-white font-bold shadow-lg shadow-emerald-500/20"
                      >
                        {isConnecting ? (
                          <Loader2 className="w-4 h-4 animate-spin mr-2" />
                        ) : (
                          t("apps.vpnConnect", undefined, "Connect VPN")
                        )}
                      </Button>
                    )}
                  </div>
                </div>
              </Popup>
            </Marker>
          )}

          {agentLocation && (
            <Marker position={agentLocation} icon={agentIcon} />
          )}
        </MapContainer>
      </div>

      {/* Configurations Sidebar - Right */}
      <div className="w-full max-w-[420px] border-l border-slate-800 bg-slate-900/95 backdrop-blur-sm flex flex-col z-10 shadow-2xl relative">
        {isAuthenticated ? (
          <Tabs
            value={activeTab}
            onValueChange={setActiveTab}
            className="flex flex-col h-full"
          >
            <div className="p-6 border-b border-slate-800 flex flex-col gap-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-xl font-bold text-white flex items-center gap-2">
                    <Shield className="w-5 h-5 text-cyan-500" />
                    {t("apps.vpnTitle", undefined, "VPN")}
                  </h3>
                  <p className="text-slate-400 text-xs mt-1">
                    {t(
                      "apps.vpnManageProfilesDesc",
                      undefined,
                      "Manage and monitor your VPN profiles.",
                    )}
                  </p>
                </div>
              </div>

              <TabsList className="grid grid-cols-2 bg-slate-950/80 border border-slate-800/80 p-1">
                <TabsTrigger
                  value="saved"
                  className="text-xs data-[state=active]:bg-cyan-500/20 data-[state=active]:text-cyan-400"
                >
                  {t("apps.vpnSavedConfigs", undefined, "Saved Configs")}
                </TabsTrigger>
                <TabsTrigger
                  value="direct"
                  className="text-xs data-[state=active]:bg-cyan-500/20 data-[state=active]:text-cyan-400"
                >
                  {t("apps.vpnDirectConnect", undefined, "Direct Connect")}
                </TabsTrigger>
              </TabsList>

              <TabsContent value="saved" className="m-0 pt-1">
                <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
                  <DialogTrigger asChild>
                    <Button className="w-full bg-cyan-600 hover:bg-cyan-500 text-white">
                      <Plus className="w-4 h-4 mr-2" />
                      {t(
                        "apps.vpnCreateNewConfig",
                        undefined,
                        "Create New Config",
                      )}
                    </Button>
                  </DialogTrigger>
                  <DialogContent className="bg-slate-900 border-slate-800 text-white sm:max-w-[600px]">
                    <DialogHeader>
                      <DialogTitle className="flex items-center gap-2">
                        <Shield className="w-5 h-5 text-cyan-500" />
                        {t(
                          "apps.vpnCreateNewConfig",
                          undefined,
                          "Add New VPN Config",
                        )}
                      </DialogTitle>
                      <DialogDescription className="text-slate-400">
                        <div className="flex flex-col gap-2 items-start mt-2">
                          <p>
                            {t(
                              "apps.vpnConfigPlaceholder",
                              undefined,
                              "Paste your VPN configuration file contents here.",
                            )}
                          </p>
                          <Button
                            variant="outline"
                            size="sm"
                            className="bg-slate-950 border-slate-700 text-slate-300 hover:text-white"
                            asChild
                          >
                            <a
                              href="https://www.vpnbook.com"
                              target="_blank"
                              rel="noreferrer"
                            >
                              <ExternalLink className="w-3.5 h-3.5 mr-1.5" />
                              {t(
                                "apps.vpnFreeConfigBtn",
                                undefined,
                                "Get Free Config from VPNBook",
                              )}
                            </a>
                          </Button>
                        </div>
                      </DialogDescription>
                    </DialogHeader>

                    <form onSubmit={handleSave} className="space-y-4 mt-4">
                      <div className="grid grid-cols-2 gap-4">
                        <div className="space-y-2">
                          <Label htmlFor="name" className="text-slate-300">
                            {t("apps.vpnConfigName", undefined, "Config Name")}
                          </Label>
                          <Input
                            id="name"
                            placeholder={t(
                              "apps.vpnConfigNamePlaceholder",
                              undefined,
                              "e.g. My Home VPN",
                            )}
                            value={name}
                            onChange={(e) => setName(e.target.value)}
                            className="bg-slate-950 border-slate-800 text-white"
                          />
                        </div>
                        <div className="space-y-2">
                          <Label htmlFor="vpnType" className="text-slate-300">
                            {t("apps.vpnType", undefined, "VPN Type")}
                          </Label>
                          <Select value={vpnType} onValueChange={setVpnType}>
                            <SelectTrigger className="bg-slate-950 border-slate-800 text-white text-left">
                              <SelectValue placeholder="Select VPN Type" />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="WireGuard">
                                WireGuard (Recommended)
                              </SelectItem>
                              <SelectItem value="OpenVPN">OpenVPN</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                      </div>

                      <div className="space-y-2">
                        <Label htmlFor="config" className="text-slate-300">
                          {t(
                            "apps.vpnConfigContent",
                            undefined,
                            "Configuration Content",
                          )}
                        </Label>
                        <Textarea
                          id="config"
                          placeholder={
                            vpnType === "WireGuard"
                              ? "[Interface]\nPrivateKey = ...\nAddress = ...\n\n[Peer]\nPublicKey = ...\nEndpoint = 198.51.100.1:51820\nAllowedIPs = 0.0.0.0/0"
                              : "client\ndev tun\nproto udp\nremote 198.51.100.1 1194\n..."
                          }
                          value={configContent}
                          onChange={(e) => setConfigContent(e.target.value)}
                          className="font-mono bg-slate-950 border-slate-800 text-white min-h-[180px] text-sm"
                        />
                      </div>

                      <div className="space-y-2">
                        <Label htmlFor="expiration" className="text-slate-300">
                          Auto Delete / Expiration
                        </Label>
                        <div className="flex gap-4">
                          <Select
                            value={expiration}
                            onValueChange={setExpiration}
                          >
                            <SelectTrigger className="bg-slate-950 border-slate-800 text-white flex-1 text-left">
                              <SelectValue placeholder="Select Expiration" />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="never">
                                Never (Keep Forever)
                              </SelectItem>
                              <SelectItem value="1 day">1 Day</SelectItem>
                              <SelectItem value="3 days">3 Days</SelectItem>
                              <SelectItem value="1 week">1 Week</SelectItem>
                              <SelectItem value="1 month">1 Month</SelectItem>
                              <SelectItem value="1 year">1 Year</SelectItem>
                              <SelectItem value="custom">
                                Custom Date
                              </SelectItem>
                            </SelectContent>
                          </Select>

                          {expiration === "custom" && (
                            <Input
                              type="datetime-local"
                              value={customDate}
                              onChange={(e) => setCustomDate(e.target.value)}
                              className="bg-slate-950 border-slate-800 text-white flex-1"
                            />
                          )}
                        </div>
                      </div>

                      <div className="space-y-2">
                        <div className="flex flex-col gap-1 mt-4 border border-slate-800 rounded-lg p-4 bg-slate-900/50">
                          <div className="flex items-center justify-between">
                            <Label
                              htmlFor="killswitch"
                              className="text-slate-300 font-medium"
                            >
                              {t(
                                "apps.vpnKillSwitch",
                                undefined,
                                "Kill Switch (Block untunneled traffic)",
                              )}
                            </Label>
                            <Switch
                              id="killswitch"
                              checked={killswitch}
                              onCheckedChange={setKillswitch}
                            />
                          </div>
                          {vpnType === "OpenVPN" && (
                            <p className="text-xs text-slate-500 mt-1">
                              {t(
                                "apps.vpnKillSwitchNote",
                                undefined,
                                "Note: On Windows, OpenVPN natively supports only DNS leak protection via the CLI.",
                              )}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="pt-2">
                        <Button
                          type="submit"
                          disabled={
                            saveMutation.isPending ||
                            !name.trim() ||
                            !configContent.trim()
                          }
                          className="w-full bg-cyan-600 hover:bg-cyan-500 text-white"
                        >
                          {saveMutation.isPending ? (
                            <>
                              <Loader2 className="w-4 h-4 animate-spin mr-2" />
                              Saving...
                            </>
                          ) : (
                            <>
                              <Shield className="w-4 h-4 mr-2" />
                              Save Configuration
                            </>
                          )}
                        </Button>
                      </div>
                    </form>
                  </DialogContent>
                </Dialog>
              </TabsContent>
            </div>

            <TabsContent
              value="saved"
              className="flex-1 overflow-hidden m-0 relative"
            >
              {isLoading ? (
                <div className="flex flex-col items-center justify-center h-full text-slate-500 absolute inset-0">
                  <Loader2 className="w-8 h-8 animate-spin mb-4 text-cyan-500" />
                  Loading configs...
                </div>
              ) : !configs || configs.length === 0 ? (
                <div className="flex flex-col items-center justify-center h-full text-slate-500 p-8 text-center absolute inset-0">
                  <Server className="w-12 h-12 opacity-20 mb-4" />
                  <p>
                    {t(
                      "apps.vpnNoConfigsFound",
                      undefined,
                      "No configurations found.",
                    )}
                  </p>
                  <p className="text-sm opacity-70 mt-2">
                    {t(
                      "apps.vpnNoConfigsFoundDesc",
                      undefined,
                      "Click 'Create New Config' above to get started, or switch to Direct Connect.",
                    )}
                  </p>
                </div>
              ) : (
                <ScrollArea className="h-full">
                  <div className="p-6 space-y-4">
                    {configs.map((config) => {
                      const stat = serverStats[config.id];
                      return (
                        <div
                          key={config.id}
                          onClick={() => handleConfigClick(config.id)}
                          className="p-4 bg-slate-950/80 rounded-xl border border-slate-800 hover:border-slate-700 hover:bg-slate-950 transition-colors group relative cursor-pointer"
                        >
                          <div className="flex justify-between items-start mb-2">
                            <div className="flex flex-col gap-1.5 overflow-hidden">
                              <h4 className="font-bold text-white flex items-center gap-2 truncate text-base">
                                {config.name}
                              </h4>
                              <div className="flex items-center gap-2 flex-wrap">
                                <Badge
                                  variant="secondary"
                                  className="bg-slate-800 text-cyan-400 hover:bg-slate-700 text-[10px] font-normal px-1.5 py-0"
                                >
                                  {config.type || "WireGuard"}
                                </Badge>

                                {stat && (
                                  <Badge
                                    variant="secondary"
                                    className={`bg-slate-800 hover:bg-slate-700 text-[10px] font-normal px-1.5 py-0 flex items-center gap-1 ${stat.ping === "error" ? "text-red-400" : stat.ping === "loading" ? "text-slate-400" : "text-emerald-400"}`}
                                  >
                                    <Activity className="w-2.5 h-2.5" />
                                    {stat.ping === "loading"
                                      ? t(
                                          "apps.vpnPinging",
                                          undefined,
                                          "Pinging...",
                                        )
                                      : stat.ping === "error"
                                        ? t(
                                            "apps.vpnOffline",
                                            undefined,
                                            "Offline",
                                          )
                                        : `${stat.ping}ms`}
                                  </Badge>
                                )}

                                {config.expires_at && (
                                  <Badge
                                    variant="secondary"
                                    className="bg-slate-800/80 text-orange-400/90 hover:bg-slate-700/80 text-[10px] font-normal px-1.5 py-0 flex items-center gap-1"
                                  >
                                    <Clock className="w-2.5 h-2.5" />
                                    Expires:{" "}
                                    {new Date(
                                      config.expires_at,
                                    ).toLocaleDateString()}
                                  </Badge>
                                )}
                              </div>
                            </div>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7 text-slate-500 hover:text-red-500 hover:bg-red-500/10 transition-colors opacity-0 group-hover:opacity-100 flex-shrink-0 -mt-1 -mr-1"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleDelete(config.id);
                              }}
                              disabled={deleteMutation.isPending}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </Button>
                          </div>

                          {stat && stat.city && (
                            <div className="text-xs text-slate-400 mt-1.5 flex items-center gap-1">
                              <MapIcon className="w-3 h-3 opacity-50" />
                              {stat.city}, {stat.country}
                            </div>
                          )}

                          <div className="bg-slate-900 rounded-md p-2.5 mt-3 border border-slate-800/50">
                            <pre className="text-[10px] text-slate-400 font-mono whitespace-pre-wrap break-all max-h-24 overflow-hidden overflow-y-auto">
                              {config.config_content}
                            </pre>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </ScrollArea>
              )}
            </TabsContent>

            <TabsContent
              value="direct"
              className="flex-1 overflow-hidden m-0 flex flex-col"
            >
              <ScrollArea className="h-full">
                <div className="p-6 space-y-4">
                  <div className="space-y-4">
                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1.5">
                        <Label
                          htmlFor="directName"
                          className="text-xs text-slate-300"
                        >
                          {t("apps.vpnConfigName", undefined, "Config Name")}
                        </Label>
                        <Input
                          id="directName"
                          placeholder={t(
                            "apps.vpnConfigNamePlaceholder",
                            undefined,
                            "e.g. Temporary Connection",
                          )}
                          value={directName}
                          onChange={(e) => setDirectName(e.target.value)}
                          className="bg-slate-950 border-slate-800 text-white text-xs h-9"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label
                          htmlFor="directType"
                          className="text-xs text-slate-300"
                        >
                          {t("apps.vpnType", undefined, "VPN Type")}
                        </Label>
                        <Select
                          value={directType}
                          onValueChange={setDirectType}
                        >
                          <SelectTrigger className="bg-slate-950 border-slate-800 text-white text-xs h-9 text-left">
                            <SelectValue placeholder="Select VPN Type" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="WireGuard">WireGuard</SelectItem>
                            <SelectItem value="OpenVPN">OpenVPN</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <Label
                          htmlFor="directConfig"
                          className="text-xs text-slate-300"
                        >
                          {t(
                            "apps.vpnConfigContent",
                            undefined,
                            "Configuration Content",
                          )}
                        </Label>
                        <a
                          href="https://www.vpnbook.com"
                          target="_blank"
                          rel="noreferrer"
                          className="text-[11px] text-cyan-400 hover:text-cyan-300 flex items-center gap-1 hover:underline"
                        >
                          <ExternalLink className="w-3 h-3" />
                          VPNBook
                        </a>
                      </div>
                      <Textarea
                        id="directConfig"
                        placeholder={
                          directType === "WireGuard"
                            ? "[Interface]\nPrivateKey = ...\nAddress = ...\n\n[Peer]\nPublicKey = ...\nEndpoint = 198.51.100.1:51820\nAllowedIPs = 0.0.0.0/0"
                            : "client\ndev tun\nproto udp\nremote 198.51.100.1 1194\n..."
                        }
                        value={directConfig}
                        onChange={(e) => setDirectConfig(e.target.value)}
                        className="font-mono bg-slate-950 border-slate-800 text-white min-h-[160px] text-xs"
                      />
                    </div>

                    <div className="flex items-center justify-between border border-slate-800 rounded-lg p-3 bg-slate-950/60">
                      <Label
                        htmlFor="directKillswitch"
                        className="text-xs text-slate-300 font-medium"
                      >
                        {t(
                          "apps.vpnKillSwitch",
                          undefined,
                          "Kill Switch (Block untunneled traffic)",
                        )}
                      </Label>
                      <Switch
                        id="directKillswitch"
                        checked={directKillswitch}
                        onCheckedChange={setDirectKillswitch}
                      />
                    </div>

                    {/* Detected Server Status Card */}
                    {directStat && directStat.ip ? (
                      <div
                        onClick={handleDirectMarkerClick}
                        className="p-3.5 bg-slate-950/90 rounded-xl border border-cyan-500/30 hover:border-cyan-500/60 cursor-pointer transition-colors space-y-2 shadow-lg"
                      >
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2 overflow-hidden">
                            <Server className="w-4 h-4 text-cyan-400 shrink-0" />
                            <span className="text-xs font-semibold text-white truncate">
                              {directStat.ip}
                            </span>
                          </div>
                          <Badge
                            variant="secondary"
                            className={`bg-slate-800 hover:bg-slate-700 text-[10px] font-normal px-2 py-0.5 flex items-center gap-1 ${directStat.ping === "error" ? "text-red-400" : directStat.ping === "loading" ? "text-slate-400" : "text-emerald-400"}`}
                          >
                            <Activity className="w-2.5 h-2.5" />
                            {directStat.ping === "loading"
                              ? t("apps.vpnPinging", undefined, "Pinging...")
                              : directStat.ping === "error"
                                ? t("apps.vpnOffline", undefined, "Offline")
                                : `${directStat.ping}ms`}
                          </Badge>
                        </div>
                        {directStat.city && (
                          <div className="text-xs text-slate-400 flex items-center gap-1.5">
                            <MapIcon className="w-3.5 h-3.5 opacity-60 text-cyan-400" />
                            {directStat.city}, {directStat.country}
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="p-3.5 bg-slate-950/40 rounded-xl border border-dashed border-slate-800 text-center text-xs text-slate-500">
                        {t(
                          "apps.vpnNoServerDetected",
                          undefined,
                          "Paste a configuration to detect server location and live ping.",
                        )}
                      </div>
                    )}

                    <div className="pt-2">
                      {connectedConfigId === "direct" ? (
                        <Button
                          onClick={() => handleDisconnect(directConfigObj)}
                          disabled={isConnecting}
                          className="w-full bg-red-600 hover:bg-red-500 text-white font-bold shadow-lg shadow-red-500/20 h-11"
                        >
                          {isConnecting ? (
                            <Loader2 className="w-4 h-4 animate-spin mr-2" />
                          ) : (
                            t("apps.vpnDisconnect", undefined, "Disconnect VPN")
                          )}
                        </Button>
                      ) : (
                        <Button
                          onClick={() => handleConnect(directConfigObj)}
                          disabled={
                            isConnecting ||
                            connectedConfigId !== null ||
                            !directConfig.trim()
                          }
                          className="w-full bg-emerald-600 hover:bg-emerald-500 text-white font-bold shadow-lg shadow-emerald-500/20 h-11"
                        >
                          {isConnecting ? (
                            <Loader2 className="w-4 h-4 animate-spin mr-2" />
                          ) : (
                            t("apps.vpnConnect", undefined, "Connect VPN")
                          )}
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              </ScrollArea>
            </TabsContent>
          </Tabs>
        ) : (
          /* Guest / Unauthenticated Direct Connection View */
          <div className="flex flex-col h-full">
            <div className="p-6 border-b border-slate-800 flex flex-col gap-4">
              <div>
                <h3 className="text-xl font-bold text-white flex items-center gap-2">
                  <Shield className="w-5 h-5 text-cyan-500" />
                  {t("apps.vpnDirectConnect", undefined, "Direct Connect")}
                </h3>
                <p className="text-slate-400 text-xs mt-1">
                  {t(
                    "apps.vpnDirectConnectDesc",
                    undefined,
                    "Enter a VPN config to connect directly without saving.",
                  )}
                </p>
              </div>

              {/* Guest Banner */}
              <div className="bg-slate-950/90 border border-slate-800 rounded-lg p-3 text-xs text-slate-400 flex items-start gap-2.5">
                <Shield className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
                <div className="flex-1">
                  <p>
                    {t(
                      "apps.vpnGuestNotice",
                      undefined,
                      "Connect directly without saving, or sign in to save profiles across devices.",
                    )}
                  </p>
                  <Button
                    variant="link"
                    size="sm"
                    asChild
                    className="text-cyan-400 hover:text-cyan-300 p-0 h-auto font-semibold mt-1 text-xs"
                  >
                    <Link to="/auth">
                      {t("apps.vpnSignInPrompt", undefined, "Sign In")} &rarr;
                    </Link>
                  </Button>
                </div>
              </div>
            </div>

            <ScrollArea className="flex-1">
              <div className="p-6 space-y-4">
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label
                      htmlFor="guestName"
                      className="text-xs text-slate-300"
                    >
                      {t("apps.vpnConfigName", undefined, "Config Name")}
                    </Label>
                    <Input
                      id="guestName"
                      placeholder={t(
                        "apps.vpnConfigNamePlaceholder",
                        undefined,
                        "e.g. Temporary Connection",
                      )}
                      value={directName}
                      onChange={(e) => setDirectName(e.target.value)}
                      className="bg-slate-950 border-slate-800 text-white text-xs h-9"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label
                      htmlFor="guestType"
                      className="text-xs text-slate-300"
                    >
                      {t("apps.vpnType", undefined, "VPN Type")}
                    </Label>
                    <Select value={directType} onValueChange={setDirectType}>
                      <SelectTrigger className="bg-slate-950 border-slate-800 text-white text-xs h-9 text-left">
                        <SelectValue placeholder="Select VPN Type" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="WireGuard">WireGuard</SelectItem>
                        <SelectItem value="OpenVPN">OpenVPN</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <Label
                      htmlFor="guestConfig"
                      className="text-xs text-slate-300"
                    >
                      {t(
                        "apps.vpnConfigContent",
                        undefined,
                        "Configuration Content",
                      )}
                    </Label>
                    <a
                      href="https://www.vpnbook.com"
                      target="_blank"
                      rel="noreferrer"
                      className="text-[11px] text-cyan-400 hover:text-cyan-300 flex items-center gap-1 hover:underline"
                    >
                      <ExternalLink className="w-3 h-3" />
                      VPNBook
                    </a>
                  </div>
                  <Textarea
                    id="guestConfig"
                    placeholder={
                      directType === "WireGuard"
                        ? "[Interface]\nPrivateKey = ...\nAddress = ...\n\n[Peer]\nPublicKey = ...\nEndpoint = 198.51.100.1:51820\nAllowedIPs = 0.0.0.0/0"
                        : "client\ndev tun\nproto udp\nremote 198.51.100.1 1194\n..."
                    }
                    value={directConfig}
                    onChange={(e) => setDirectConfig(e.target.value)}
                    className="font-mono bg-slate-950 border-slate-800 text-white min-h-[160px] text-xs"
                  />
                </div>

                <div className="flex items-center justify-between border border-slate-800 rounded-lg p-3 bg-slate-950/60">
                  <Label
                    htmlFor="guestKillswitch"
                    className="text-xs text-slate-300 font-medium"
                  >
                    {t(
                      "apps.vpnKillSwitch",
                      undefined,
                      "Kill Switch (Block untunneled traffic)",
                    )}
                  </Label>
                  <Switch
                    id="guestKillswitch"
                    checked={directKillswitch}
                    onCheckedChange={setDirectKillswitch}
                  />
                </div>

                {/* Detected Server Status Card */}
                {directStat && directStat.ip ? (
                  <div
                    onClick={handleDirectMarkerClick}
                    className="p-3.5 bg-slate-950/90 rounded-xl border border-cyan-500/30 hover:border-cyan-500/60 cursor-pointer transition-colors space-y-2 shadow-lg"
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2 overflow-hidden">
                        <Server className="w-4 h-4 text-cyan-400 shrink-0" />
                        <span className="text-xs font-semibold text-white truncate">
                          {directStat.ip}
                        </span>
                      </div>
                      <Badge
                        variant="secondary"
                        className={`bg-slate-800 hover:bg-slate-700 text-[10px] font-normal px-2 py-0.5 flex items-center gap-1 ${directStat.ping === "error" ? "text-red-400" : directStat.ping === "loading" ? "text-slate-400" : "text-emerald-400"}`}
                      >
                        <Activity className="w-2.5 h-2.5" />
                        {directStat.ping === "loading"
                          ? t("apps.vpnPinging", undefined, "Pinging...")
                          : directStat.ping === "error"
                            ? t("apps.vpnOffline", undefined, "Offline")
                            : `${directStat.ping}ms`}
                      </Badge>
                    </div>
                    {directStat.city && (
                      <div className="text-xs text-slate-400 flex items-center gap-1.5">
                        <MapIcon className="w-3.5 h-3.5 opacity-60 text-cyan-400" />
                        {directStat.city}, {directStat.country}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="p-3.5 bg-slate-950/40 rounded-xl border border-dashed border-slate-800 text-center text-xs text-slate-500">
                    {t(
                      "apps.vpnNoServerDetected",
                      undefined,
                      "Paste a configuration to detect server location and live ping.",
                    )}
                  </div>
                )}

                <div className="pt-2">
                  {connectedConfigId === "direct" ? (
                    <Button
                      onClick={() => handleDisconnect(directConfigObj)}
                      disabled={isConnecting}
                      className="w-full bg-red-600 hover:bg-red-500 text-white font-bold shadow-lg shadow-red-500/20 h-11"
                    >
                      {isConnecting ? (
                        <Loader2 className="w-4 h-4 animate-spin mr-2" />
                      ) : (
                        t("apps.vpnDisconnect", undefined, "Disconnect VPN")
                      )}
                    </Button>
                  ) : (
                    <Button
                      onClick={() => handleConnect(directConfigObj)}
                      disabled={
                        isConnecting ||
                        connectedConfigId !== null ||
                        !directConfig.trim()
                      }
                      className="w-full bg-emerald-600 hover:bg-emerald-500 text-white font-bold shadow-lg shadow-emerald-500/20 h-11"
                    >
                      {isConnecting ? (
                        <Loader2 className="w-4 h-4 animate-spin mr-2" />
                      ) : (
                        t("apps.vpnConnect", undefined, "Connect VPN")
                      )}
                    </Button>
                  )}
                </div>
              </div>
            </ScrollArea>
          </div>
        )}
      </div>
    </div>
  );
}
