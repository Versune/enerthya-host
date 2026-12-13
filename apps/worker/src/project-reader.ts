import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import {
  connectRuntime,
  missingRuntimeMessage,
  readContainerOutput,
  stopAndRemove,
} from "@enerthya/core/runtime";
import tar from "tar-fs";

/**
 * Runs a tool that reads a repository, away from this worker.
 *
 * Nixpacks and Railpack follow links and version files, and Railpack downloads
 * and runs another tool to do it. The worker holds the key of every secret and
 * the Docker socket, so the repository is read in a container that has neither:
 * no mount, no privilege, no variable of the install. It is thrown away after.
 */

const PROJECT = "project";
const OUTPUT = "output";
const UNPRIVILEGED = 65534;
const TIMEOUT_MS = 3 * 60_000;
/** Far more than a plan needs, and nothing an answer can fill a disk with. */
const MAX_OUTPUT_BYTES = 5 * 1024 * 1024;

export type ProjectReading = {
  exitCode: number;
  /** The last lines the tool printed. */
  printed: string[];
  /** A local copy of what it wrote. */
  outputDir: string;
};

/** The release image, which is where both tools are. */
function toolsImage(): string {
  const version = process.env.ENERTHYA_VERSION;
  if (!version) {
    throw new Error(
      "Nixpacks and Railpack run from the release image, which a development worker does not have. Use a Dockerfile here.",
    );
  }
  return `enerthya-host:${version}`;
}

/** Names the container needs for itself; a project's own would break the tool. */
const RESERVED = new Set(["PATH", "HOME"]);

export async function readProject<T>(
  {
    id,
    checkoutDir,
    script,
    variables,
    internet = false,
  }: {
    id: string;
    checkoutDir: string;
    /**
     * A fixed shell script. It finds the repository in `project`, writes to
     * `output`, and gets `--env NAME` for each variable as its arguments: the
     * values are only ever in the container's environment.
     */
    script: string;
    variables: Record<string, string>;
    internet?: boolean;
  },
  use: (reading: ProjectReading) => Promise<T>,
): Promise<T> {
  const image = toolsImage();
  // Always this machine: the result can be built on another one.
  const runtime = await connectRuntime();
  if (!runtime) throw new Error(missingRuntimeMessage());
  const { client } = runtime;

  const given = Object.entries(variables).filter(([name]) => !RESERVED.has(name));
  const container = await client.createContainer({
    Image: image,
    User: `${UNPRIVILEGED}:${UNPRIVILEGED}`,
    WorkingDir: "/tmp",
    Entrypoint: ["sh", "-c", `mkdir -p ${OUTPUT}; ${script}`, "read-project"],
    Cmd: given.flatMap(([name]) => ["--env", name]),
    Env: [...given.map(([name, value]) => `${name}=${value}`), "HOME=/tmp"],
    Healthcheck: { Test: ["NONE"] },
    // The label the worker looks for when it starts, to remove what a crash left.
    Labels: { "enerthya.managed": "true", "enerthya.verification": `project-${id}` },
    HostConfig: {
      NetworkMode: internet ? "bridge" : "none",
      RestartPolicy: { Name: "no" },
      Memory: 1024 ** 3,
      MemorySwap: 1024 ** 3,
      NanoCpus: 2_000_000_000,
      PidsLimit: 256,
      CapDrop: ["ALL"],
      SecurityOpt: ["no-new-privileges"],
    },
  });

  const outputDir = await mkdtemp(join(tmpdir(), "enerthya-project-"));
  try {
    const archive = tar.pack(checkoutDir, {
      map: (header) => {
        header.name = `${PROJECT}/${header.name}`;
        header.uid = UNPRIVILEGED;
        header.gid = UNPRIVILEGED;
        return header;
      },
    });
    await container.putArchive(archive, { path: "/tmp" });
    await container.start();

    let timer: ReturnType<typeof setTimeout> | undefined;
    const result = (await Promise.race([
      container.wait(),
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("Reading the project took longer than three minutes.")),
          TIMEOUT_MS,
        );
      }),
    ]).finally(() => clearTimeout(timer))) as { StatusCode: number };

    // What comes back was written next to untrusted files: plain files only,
    // so no link can lead a later read or write out of the directory.
    let bytes = 0;
    const answer = await container.getArchive({ path: `/tmp/${OUTPUT}` });
    await pipeline(
      answer,
      tar.extract(outputDir, {
        strip: 1,
        ignore: (_name, header) => {
          if (header?.type === "directory") return false;
          if (header?.type !== "file") return true;
          bytes += header.size ?? 0;
          return bytes > MAX_OUTPUT_BYTES;
        },
      }),
    );
    if (bytes > MAX_OUTPUT_BYTES) throw new Error("The plan of this project is too large.");

    return await use({
      exitCode: result.StatusCode,
      printed: await readContainerOutput(client, container.id),
      outputDir,
    });
  } finally {
    await stopAndRemove(client, container.id).catch(() => undefined);
    await rm(outputDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** Every application these tools build is told its port the same way. */
export function withPort(environment: string[], port: number): string[] {
  return environment.some((entry) => entry.startsWith("PORT="))
    ? environment
    : [...environment, `PORT=${port}`];
}
