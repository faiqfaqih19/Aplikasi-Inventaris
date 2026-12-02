import { createRoot } from "react-dom/client";
import "./styles.css";

const root = document.getElementById("root");

if (root) {
  createRoot(root).render(
    <main className="mx-auto max-w-xl px-6 py-12">
      <h1 className="text-2xl font-semibold">Inventaris Pakaian Santri</h1>
      <p className="mt-2">Lingkungan pengembangan.</p>
    </main>,
  );
}
