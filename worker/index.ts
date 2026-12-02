export default {
  fetch(request: Request): Response {
    const { pathname } = new URL(request.url);

    if (request.method === "GET" && pathname === "/api/health") {
      return Response.json({ status: "ok" }, { headers: { "Cache-Control": "no-store" } });
    }

    return Response.json({ error: "Rute tidak ditemukan" }, { status: 404 });
  },
};
