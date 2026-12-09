import type http from "node:http";

export const PORT = Number(process.env.PORT || 5177);
export const HOST = "127.0.0.1";
export const ORIGIN = `http://${HOST}:${PORT}`;

export type Ctx = { req: http.IncomingMessage; res: http.ServerResponse; url: URL };

export function json(res: http.ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

export async function readJson(req: http.IncomingMessage, limit = 40 * 1024 * 1024): Promise<any> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error("الطلب أكبر من الحد المسموح");
    chunks.push(chunk);
  }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};
}
