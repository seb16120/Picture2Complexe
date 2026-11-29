import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";

const assets = new Map([
  ["/", ["index.html", "text/html"]],
  ["/src/style.css", ["src/style.css", "text/css"]],
  ["/src/app.js", ["src/app.js", "text/javascript"]],
  ["/src/export/png.js", ["src/export/png.js", "text/javascript"]],
  ["/src/view/geometry.js", ["src/view/geometry.js", "text/javascript"]],
  ["/src/view/navigation.js", ["src/view/navigation.js", "text/javascript"]],
  ["/src/view/comparison.js", ["src/view/comparison.js", "text/javascript"]],
  ["/src/render/direct.ts", ["src/render/direct.ts", "text/javascript"]],
  ["/src/render/inverse.ts", ["src/render/inverse.ts", "text/javascript"]],
  ["/src/render/interpolation.ts", ["src/render/interpolation.ts", "text/javascript"]],
  ["/src/expression/index.ts", ["src/expression/index.ts", "text/javascript"]],
  ["/src/expression/composition.ts", ["src/expression/composition.ts", "text/javascript"]],
  ["/src/expression/composition-ui.js", ["src/expression/composition-ui.js", "text/javascript"]],
  ["/src/expression/composition-order.js", ["src/expression/composition-order.js", "text/javascript"]],
  ["/src/expression/history.js", ["src/expression/history.js", "text/javascript"]],
  ["/src/expression/lexer.ts", ["src/expression/lexer.ts", "text/javascript"]],
  ["/src/math/complex.ts", ["src/math/complex.ts", "text/javascript"]],
]);

const server = createServer(async (request, response) => {
  if (request.method !== "GET") {
    response.writeHead(405, { Allow: "GET" }).end();
    return;
  }

  const asset = assets.get(request.url?.split("?", 1)[0]);
  if (!asset) {
    response.writeHead(404).end();
    return;
  }

  try {
    const [path, mime] = asset;
    const source = await readFile(new URL("../" + path, import.meta.url), "utf8");
    const body = path.endsWith(".ts") ? stripTypeScriptTypes(source) : source;
    response.writeHead(200, {
      "Content-Type": mime + "; charset=utf-8",
      "Content-Security-Policy": "default-src 'self'; connect-src 'none'; object-src 'none'; form-action 'none'",
      "X-Content-Type-Options": "nosniff",
    }).end(body);
  } catch (error) {
    console.error(error);
    response.writeHead(500).end();
  }
});

server.listen(Number(process.env.PORT ?? "4173"), "127.0.0.1", () => {
  console.log("Picture2Complexe · http://127.0.0.1:" + server.address().port);
});
