"use client";

import { doc, getDoc } from "firebase/firestore";
import { firebaseDb, hasFirebaseClientConfig } from "./firebase-client";
import { cteAssetId, type CteProvider } from "./quote-cte";

export async function readCteDocument(provider: CteProvider, file: string): Promise<Blob> {
  const local = process.env.NODE_ENV === "development" &&
    (process.env.NEXT_PUBLIC_USE_LOCAL_AUTH === "true" || !hasFirebaseClientConfig());
  if (local) {
    const path = file.split("/").map(encodeURIComponent).join("/");
    const response = await fetch(`/cte-pdfs-local/${provider}/${path}`);
    if (!response.ok || !response.headers.get("content-type")?.startsWith("application/pdf")) {
      throw new Error("Documento del catalogo non disponibile.");
    }
    return response.blob();
  }

  const ref = doc(firebaseDb(), "cteCatalogFiles", cteAssetId(provider, file));
  const manifest = (await getDoc(ref)).data();
  if (!manifest || !Number.isInteger(manifest.chunkCount) || manifest.chunkCount < 1 || manifest.chunkCount > 20) {
    throw new Error("Documento del catalogo non disponibile.");
  }
  const chunks = await Promise.all(Array.from({ length: manifest.chunkCount }, (_, index) => getDoc(doc(ref, "chunks", String(index)))));
  const parts = chunks.map((chunk) => {
    const data = chunk.data()?.data;
    if (typeof data !== "string") throw new Error("Documento del catalogo incompleto.");
    return Uint8Array.from(atob(data), (character) => character.charCodeAt(0));
  });
  const result = new Blob(parts, { type: "application/pdf" });
  if (result.size !== manifest.size) throw new Error("Documento del catalogo incompleto.");
  return result;
}
