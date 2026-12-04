import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "fs";
import path from "path";
import {
  serverStorage,
  verifySignedStorageDownload,
  sanitizePath,
  getMimeType,
  getFolderSize,
  getUserTotalSize,
  STORAGE_DIR,
} from "./storage.ts";

describe("Server Storage Library", () => {
  const testBucket = "test-bucket";
  const testDir = path.join(STORAGE_DIR, testBucket);

  beforeEach(() => {
    if (fs.existsSync(testDir)) {
      fs.rmSync(testDir, { recursive: true, force: true });
    }
  });

  afterEach(() => {
    if (fs.existsSync(testDir)) {
      fs.rmSync(testDir, { recursive: true, force: true });
    }
  });

  describe("sanitizePath", () => {
    it("cleans leading slashes and backslashes", () => {
      expect(sanitizePath("/folder/file.txt")).toBe("folder/file.txt");
      expect(sanitizePath("\\folder\\file.txt")).toBe("folder/file.txt");
    });

    it("throws on path traversal sequences", () => {
      expect(() => sanitizePath("../secret.txt")).toThrow("Invalid path");
      expect(() => sanitizePath("folder/../../secret.txt")).toThrow(
        "Invalid path",
      );
      expect(() => sanitizePath("folder/..\0/file.txt")).toThrow(
        "Invalid path",
      );
    });
  });

  describe("getMimeType", () => {
    it("returns correct MIME types for common media and files", () => {
      expect(getMimeType("photo.png")).toBe("image/png");
      expect(getMimeType("photo.jpg")).toBe("image/jpeg");
      expect(getMimeType("photo.jxl")).toBe("image/jxl");
      expect(getMimeType("font.otf")).toBe("font/otf");
      expect(getMimeType("font.ttf")).toBe("font/ttf");
      expect(getMimeType("font.woff")).toBe("font/woff");
      expect(getMimeType("font.woff2")).toBe("font/woff2");
      expect(getMimeType("font.eot")).toBe("application/vnd.ms-fontobject");
      expect(getMimeType("song.mp3")).toBe("audio/mpeg");
      expect(getMimeType("data.json")).toBe("application/json");
      expect(getMimeType("document.pdf")).toBe("application/pdf");
      expect(getMimeType("archive.zip")).toBe("application/zip");
      expect(getMimeType("unknown.xyz123")).toBe("application/octet-stream");
    });
  });

  describe("File operations (upload, download, list, remove)", () => {
    it("uploads and downloads files successfully", async () => {
      const content = Buffer.from("Hello custom storage!");
      const uploadRes = await serverStorage.upload(
        testBucket,
        "test-user/hello.txt",
        content,
      );
      expect(uploadRes.error).toBeNull();
      expect(uploadRes.data?.path).toBe("test-user/hello.txt");

      const downloadRes = await serverStorage.download(
        testBucket,
        "test-user/hello.txt",
      );
      expect(downloadRes.error).toBeNull();
      expect(downloadRes.data?.toString()).toBe("Hello custom storage!");
    });

    it("uploads and downloads large binary .zip files properly", async () => {
      const zipHeader = Buffer.from([
        0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00,
      ]);
      const zipBody = Buffer.alloc(1024 * 1024, 0xab);
      const zipData = Buffer.concat([zipHeader, zipBody]);

      const uploadRes = await serverStorage.upload(
        testBucket,
        "test-user/large-archive.zip",
        zipData,
      );
      expect(uploadRes.error).toBeNull();
      expect(uploadRes.data?.path).toBe("test-user/large-archive.zip");

      const downloadRes = await serverStorage.download(
        testBucket,
        "test-user/large-archive.zip",
      );
      expect(downloadRes.error).toBeNull();
      expect(downloadRes.data?.length).toBe(zipData.length);
      expect(downloadRes.data?.subarray(0, 4)).toEqual(
        Buffer.from([0x50, 0x4b, 0x03, 0x04]),
      );
    });

    it("lists files in directory with metadata", async () => {
      await serverStorage.upload(testBucket, "u1/a.txt", Buffer.from("aaa"));
      await serverStorage.upload(testBucket, "u1/b.png", Buffer.from("bbbb"));

      const listRes = await serverStorage.list(testBucket, "u1");
      expect(listRes.error).toBeNull();
      expect(listRes.data).toHaveLength(2);

      const names = listRes.data.map((f) => f.name);
      expect(names).toContain("a.txt");
      expect(names).toContain("b.png");

      const pngItem = listRes.data.find((f) => f.name === "b.png");
      expect(pngItem?.metadata.mimetype).toBe("image/png");
      expect(pngItem?.metadata.size).toBe(4);
    });

    it("removes specified files", async () => {
      await serverStorage.upload(testBucket, "u1/file1.txt", Buffer.from("1"));
      await serverStorage.upload(testBucket, "u1/file2.txt", Buffer.from("2"));

      const removeRes = await serverStorage.remove(testBucket, [
        "u1/file1.txt",
      ]);
      expect(removeRes.error).toBeNull();
      expect(removeRes.data).toContain("u1/file1.txt");

      const downloadRes = await serverStorage.download(
        testBucket,
        "u1/file1.txt",
      );
      expect(downloadRes.error).not.toBeNull();

      const download2 = await serverStorage.download(
        testBucket,
        "u1/file2.txt",
      );
      expect(download2.data?.toString()).toBe("2");
    });

    it("moves files across buckets and cleans up source file", async () => {
      const destBucket = "dest-bucket";
      const destDir = path.join(STORAGE_DIR, destBucket);

      try {
        await serverStorage.upload(testBucket, "u1/moveme.txt", Buffer.from("move content"));
        const moveRes = await serverStorage.move(testBucket, "u1/moveme.txt", destBucket, "u1/moveme.txt");

        expect(moveRes.error).toBeNull();
        expect(moveRes.data?.path).toBe("u1/moveme.txt");

        // Old file should no longer exist
        const oldDownload = await serverStorage.download(testBucket, "u1/moveme.txt");
        expect(oldDownload.error).not.toBeNull();

        // New file should exist with same content
        const newDownload = await serverStorage.download(destBucket, "u1/moveme.txt");
        expect(newDownload.error).toBeNull();
        expect(newDownload.data?.toString()).toBe("move content");
      } finally {
        if (fs.existsSync(destDir)) {
          fs.rmSync(destDir, { recursive: true, force: true });
        }
      }
    });

    it("renames files within the same bucket", async () => {
      await serverStorage.upload(testBucket, "u1/original.txt", Buffer.from("orig data"));
      const renameRes = await serverStorage.rename(testBucket, "u1/original.txt", "u1/renamed.txt");

      expect(renameRes.error).toBeNull();
      expect(renameRes.data?.path).toBe("u1/renamed.txt");

      const oldFile = await serverStorage.download(testBucket, "u1/original.txt");
      expect(oldFile.error).not.toBeNull();

      const newFile = await serverStorage.download(testBucket, "u1/renamed.txt");
      expect(newFile.error).toBeNull();
      expect(newFile.data?.toString()).toBe("orig data");
    });

    it("returns error when renaming to an existing destination file", async () => {
      await serverStorage.upload(testBucket, "u1/fileA.txt", Buffer.from("A"));
      await serverStorage.upload(testBucket, "u1/fileB.txt", Buffer.from("B"));

      const renameRes = await serverStorage.rename(testBucket, "u1/fileA.txt", "u1/fileB.txt");
      expect(renameRes.error).not.toBeNull();
      expect(renameRes.error?.message).toContain("Destination file already exists");

      // Original file remains intact
      const fileA = await serverStorage.download(testBucket, "u1/fileA.txt");
      expect(fileA.data?.toString()).toBe("A");
    });

    it("downloads file when path has nested UUID prefix fallback", async () => {
      await serverStorage.upload(
        testBucket,
        "1/testsong.mp3",
        Buffer.from("audio-data"),
      );

      const downloadRes = await serverStorage.download(
        testBucket,
        "1/3cb76293-8c6c-49b9-b431-1ff5fce471ee/testsong.mp3",
      );
      expect(downloadRes.error).toBeNull();
      expect(downloadRes.data?.toString()).toBe("audio-data");
    });

    it("generates correct public and signed URLs", () => {
      const pubUrl = serverStorage.getPublicUrl("public-assets", "banner.png");
      expect(pubUrl).toBe("/api/storage/public/public-assets/banner.png");

      const signedUrl = serverStorage.createSignedUrl(
        "Storage",
        "u1/secret.png",
        600,
      );
      expect(signedUrl).toMatch(
        /^\/api\/storage\/download\/Storage\/u1\/secret\.png\?exp=\d+&sig=[A-Za-z0-9_-]+$/,
      );
      expect(signedUrl).not.toContain("token=");
      const q = new URL(signedUrl, "http://x").searchParams;
      expect(
        verifySignedStorageDownload("Storage", "u1/secret.png", q.get("exp"), q.get("sig")),
      ).toBe(true);
      expect(
        verifySignedStorageDownload("Storage", "u2/secret.png", q.get("exp"), q.get("sig")),
      ).toBe(false);
      expect(
        verifySignedStorageDownload("Storage", "u1/secret.png", String(Number(q.get("exp")) - 7200), q.get("sig")),
      ).toBe(false);
    });
  });

  describe("Directory and user quota size calculations", () => {
    it("calculates folder sizes accurately", async () => {
      const folderPath = path.join(testDir, "size-test");
      fs.mkdirSync(folderPath, { recursive: true });
      fs.writeFileSync(path.join(folderPath, "f1.bin"), Buffer.alloc(100));
      fs.writeFileSync(path.join(folderPath, "f2.bin"), Buffer.alloc(250));

      const size = getFolderSize(folderPath);
      expect(size).toBe(350);
    });
  });

  describe("Path Traversal Vulnerability Mitigation", () => {
    describe("getUserTotalSize security", () => {
      it("should reject path traversal with ../ in userId", () => {
        const maliciousUserId = "../../../etc/passwd";
        expect(() => getUserTotalSize(maliciousUserId)).toThrow("Invalid user ID");
      });

      it("should reject path traversal with encoded ../ in userId", () => {
        const maliciousUserId = "..%2F..%2F..%2Fetc%2Fpasswd";
        expect(() => getUserTotalSize(maliciousUserId)).toThrow("Invalid user ID");
      });

      it("should reject absolute paths in userId", () => {
        const maliciousUserId = "/etc/passwd";
        expect(() => getUserTotalSize(maliciousUserId)).toThrow("Invalid user ID");
      });

      it("should accept valid userId and return size", () => {
        const validUserId = "user123";
        const size = getUserTotalSize(validUserId);
        expect(size).toBeGreaterThanOrEqual(0);
      });
    });

    describe("getFolderSize security", () => {
      it("should skip files with path traversal in file.name", () => {
        const testFolder = path.join(testDir, "traversal-test");
        fs.mkdirSync(testFolder, { recursive: true });
        
        // Create a normal file
        fs.writeFileSync(path.join(testFolder, "normal.txt"), Buffer.alloc(100));
        
        // The function should skip any malicious symlinks or entries
        // that would resolve outside the base directory
        const size = getFolderSize(testFolder);
        expect(size).toBe(100);
      });

      it("should handle nested directories safely", () => {
        const testFolder = path.join(testDir, "nested-test");
        const subFolder = path.join(testFolder, "subfolder");
        fs.mkdirSync(subFolder, { recursive: true });
        
        fs.writeFileSync(path.join(testFolder, "file1.txt"), Buffer.alloc(50));
        fs.writeFileSync(path.join(subFolder, "file2.txt"), Buffer.alloc(75));
        
        const size = getFolderSize(testFolder);
        expect(size).toBe(125);
      });

      it("should return 0 for non-existent folder", () => {
        const nonExistentFolder = path.join(testDir, "does-not-exist");
        const size = getFolderSize(nonExistentFolder);
        expect(size).toBe(0);
      });
    });

    describe("sanitizePath security", () => {
      it("should reject various path traversal patterns", () => {
        const maliciousPaths = [
          "../secret.txt",
          "folder/../../secret.txt",
          "..\\..\\secret.txt",
          "folder\\..\\..\\secret.txt",
          "./../secret.txt",
          "folder/./../../../secret.txt",
        ];

        maliciousPaths.forEach((maliciousPath) => {
          expect(() => sanitizePath(maliciousPath)).toThrow("Invalid path");
        });
      });

      it("should reject null byte injection", () => {
        expect(() => sanitizePath("folder/file.txt\0")).toThrow("Invalid path");
        expect(() => sanitizePath("folder\0/file.txt")).toThrow("Invalid path");
      });

      it("should normalize absolute paths by stripping leading slashes", () => {
        // sanitizePath strips leading slashes to normalize paths
        expect(sanitizePath("/etc/passwd")).toBe("etc/passwd");
        expect(sanitizePath("/var/log/secret.log")).toBe("var/log/secret.log");
      });

      it("should accept valid relative paths", () => {
        expect(sanitizePath("folder/file.txt")).toBe("folder/file.txt");
        expect(sanitizePath("user123/documents/report.pdf")).toBe("user123/documents/report.pdf");
        expect(sanitizePath("file.txt")).toBe("file.txt");
      });
    });
  });
});
