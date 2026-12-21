import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";

const built = readFileSync("built.txt", "utf8");

// A drill app mounts /data; the plain project-build app does not. Write the
// marker best-effort so the old test keeps its exact response.
try {
  mkdirSync("/data", { recursive: true });
  writeFileSync("/data/proof", "drill proof");
} catch {
  // /data is not mounted or writable for the plain app; ignore it.
}

createServer((request, response) => {
  if (request.url === "/proof") {
    try {
      response.end(readFileSync("/data/proof", "utf8"));
      return;
    } catch {
      response.statusCode = 404;
      response.end("no proof");
      return;
    }
  }
  response.end(built);
}).listen(process.env.PORT);
