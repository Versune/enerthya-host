import { writeFileSync } from "node:fs";

writeFileSync("built.txt", `built with ${process.env.BUILD_NOTE}`);
