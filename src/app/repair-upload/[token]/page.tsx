import type { Metadata } from "next";
import RepairUploadClient from "./RepairUploadClient";

export const metadata: Metadata = { title: "Bliss Rooms — 上传 / Muat naik", robots: { index: false, follow: false } };

/** 师傅上传链接 (docs/RULES.md 第 31 条) — no login; the code in the link is the key. */
export default async function RepairUploadPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <RepairUploadClient token={token} />;
}
