import { handleDriveQueue, phaseFive, type DriveQueueBatch } from "./phase-five";
import { phaseAttention } from "./attention";
import { phaseWali } from "./wali";
import { phaseWaliEdit } from "./wali-edit";
import { phaseClothingMatch } from "./clothing-match";
import { phaseFour } from "./phase-four";
import { phaseOne, type PhaseOneEnv } from "./phase-one";
import { phaseSeven } from "./phase-seven";
import { phaseThree } from "./phase-three";
import { phaseTwo } from "./phase-two";
import { handleWarnaQueue, warnaQueueName } from "./warna-queue";

export default {
  async fetch(request: Request, env: PhaseOneEnv): Promise<Response> {
    const { pathname } = new URL(request.url);

    if (request.method === "GET" && pathname === "/api/health") {
      return Response.json({ status: "ok" }, { headers: { "Cache-Control": "no-store" } });
    }

    if (pathname.startsWith("/api/")) {
      const attention = await phaseAttention(request, pathname, env);
      if (attention) return attention;
      const wali = await phaseWali(request, pathname, env);
      if (wali) return wali;
      const waliEdit = await phaseWaliEdit(request, pathname, env);
      if (waliEdit) return waliEdit;
      const match = await phaseClothingMatch(request, pathname, env);
      if (match) return match;
      const phaseSevenResponse = await phaseSeven(request, pathname, env);
      if (phaseSevenResponse) return phaseSevenResponse;
      const phaseFiveResponse = await phaseFive(request, pathname, env);
      if (phaseFiveResponse) return phaseFiveResponse;
      const phaseFourResponse = await phaseFour(request, pathname, env);
      if (phaseFourResponse) return phaseFourResponse;
      const phaseThreeResponse = await phaseThree(request, pathname, env);
      if (phaseThreeResponse) return phaseThreeResponse;
      const phaseTwoResponse = await phaseTwo(request, pathname, env);
      if (phaseTwoResponse) return phaseTwoResponse;
      return phaseOne(request, pathname, env);
    }
    return Response.json({ error: "Rute tidak ditemukan" }, { status: 404, headers: { "Cache-Control": "no-store" } });
  },

  async queue(batch: DriveQueueBatch & { queue?: string }, env: PhaseOneEnv): Promise<void> {
    if (batch.queue === warnaQueueName) return handleWarnaQueue(batch, env);
    await handleDriveQueue(batch, env);
  },
};
