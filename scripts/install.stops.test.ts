// oxlint-disable effecttsgo/node-builtin-import -- Drives the real shell installer against a local GitHub fixture.
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

// What a person reads where our installer stops. Nothing is asked of the network but the fixture.
describe.skipIf(HostProcess.Platform.defaultValue() !== "linux")("installer dead ends", () => {
  it.each([
    { system: "Darwin", machine: "arm64", says: "this computer is Darwin arm64" },
    { system: "Darwin", machine: "x86_64", says: "this computer is Darwin x86_64" },
    { system: "Linux", machine: "aarch64", says: "this computer is Linux aarch64" },
    {
      system: "Linux",
      machine: "x86_64",
      channel: "stable",
      status: 404,
      says: "no stable release",
    },
    { system: "Linux", machine: "x86_64", status: 403, says: "try again in an hour" },
    { system: "Linux", machine: "x86_64", status: 429, says: "try again in an hour" },
  ])("says '$says' and what to do", async ({ system, machine, channel, status, says }) => {
    const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-install-stop-"));
    const server = NodeHttp.createServer((_request, response) =>
      response.writeHead(status ?? 200).end("[]"),
    );
    try {
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("Expected a TCP listener");
      const origin = `http://127.0.0.1:${address.port}`;
      const tools = NodePath.join(root, "tools");
      await NodeFSP.mkdir(tools);
      for (const [name, text] of [
        ["uname", `[ "$1" = -m ] && echo ${machine} || echo ${system}`],
        ["sleep", ":"],
      ] as const) {
        await NodeFSP.writeFile(NodePath.join(tools, name), `#!/bin/sh\n${text}\n`, {
          mode: 0o755,
        });
      }
      const source = await NodeFSP.readFile(
        NodePath.resolve(import.meta.dirname, "install.sh"),
        "utf8",
      );
      const installer = NodePath.join(root, "install.sh");
      await NodeFSP.writeFile(installer, source.replace(/https:\/\/(api\.)?github\.com/g, origin));
      const child = NodeChildProcess.spawn("sh", [installer], {
        env: {
          ...process.env,
          PATH: `${tools}:${process.env.PATH}`,
          T3CODE_VERSION: "",
          T3CODE_CHANNEL: channel ?? "",
          T3CODE_HOME: NodePath.join(root, "home"),
          T3CODE_INSTALL_BIN_DIR: NodePath.join(root, "bin"),
          T3CODE_RELEASE_BASE_URL: origin,
        },
        stdio: ["ignore", "ignore", "pipe"],
      });
      let output = "";
      child.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));
      const code = await new Promise((resolve) => child.on("close", resolve));
      expect(code, output).toBe(1);
      expect(output).toContain(says);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await NodeFSP.rm(root, { recursive: true, force: true });
    }
  });
});
