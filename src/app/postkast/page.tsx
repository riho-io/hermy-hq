import type { Metadata } from "next";
import { Postkast } from "./postkast";

export const metadata: Metadata = { title: "Postkast · Hermy HQ" };

export default function PostkastPage() {
  return <Postkast />;
}
