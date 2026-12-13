import { readFileSync } from "node:fs";
import { createServer } from "node:http";

const built = readFileSync("built.txt", "utf8");
createServer((_request, response) => response.end(built)).listen(process.env.PORT);
