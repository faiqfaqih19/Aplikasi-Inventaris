import { phaseOne, type PhaseOneEnv } from "./phase-one";

export default {
  fetch(request: Request, env: PhaseOneEnv): Response | Promise<Response> {
    const { pathname } = new URL(request.url);

    if (request.method === "GET" && pathname === "/api/health") {
      return Response.json({ status: "ok" }, { headers: { "Cache-Control": "no-store" } });
    }

    if (pathname.startsWith("/api/")) return phaseOne(request, pathname, env);
    return Response.json({ error: "Rute tidak ditemukan" }, { status: 404, headers: { "Cache-Control": "no-store" } });
  },
};
